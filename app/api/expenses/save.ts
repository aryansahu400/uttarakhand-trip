import { eq } from "drizzle-orm";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import type * as schema from "@/db/schema";
import { deletedClientIds, expenses, settlements } from "@/db/schema";
import { clientIdOf, expenseSchemaFor, firstError } from "@/lib/validate";
import { paiseToDecimal, toPaise } from "@/lib/balances";
import { resolveTrip } from "@/lib/trips";

// No "server-only" imports here, so scripts/test-offline.ts can run this against an in-memory database.

export type Db = NeonHttpDatabase<typeof schema>;
export type SaveResult = { status: number; body: Record<string, unknown> };

/** The `trip` field of a raw request body (undefined when the body has none). */
export const tripOf = (raw: unknown): unknown => (raw && typeof raw === "object" ? (raw as { trip?: unknown }).trip : undefined);
/** Answer for a save that names a trip this person is not on (or no trip, when they are on several). */
export const BAD_TRIP: SaveResult = { status: 400, body: { error: "Choose a trip first, then try again (reload the app if this keeps happening)", code: "bad_trip" } };
type Row = typeof expenses.$inferSelect;

/** The five fields that identify an expense, compared after the same normalisation the server applies. */
export function sameExpense(row: Row, raw: unknown): boolean {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return (
    typeof r.description === "string" &&
    r.description.trim() === row.description &&
    typeof r.amount === "number" &&
    Math.round(r.amount * 100) === toPaise(row.amount) &&
    r.paidBy === row.paidBy &&
    (r.type ?? "trip") === row.type &&
    typeof r.dateTime === "string" &&
    Date.parse(r.dateTime) === new Date(row.dateTime).getTime()
  );
}

/**
 * A retry of a save that already went through: answer 200 with the stored row, never insert again. If the body
 * differs from what is stored (a client bug), the stored row still wins and `conflict` tells the app to say so;
 * the app never turns this into a second row.
 */
function replay(row: Row, raw: unknown): SaveResult {
  return { status: 200, body: { ...row, replay: true, ...(sameExpense(row, raw) ? {} : { conflict: true }) } };
}

const byClientId = async (db: Db, cid: string) => (await db.select().from(expenses).where(eq(expenses.clientId, cid)).limit(1))[0];

/**
 * Saves one expense. Safe to call any number of times with the same client id: it is stored once, and every
 * retry gets 200 with that row. The order matters:
 *   1. the client id is looked up BEFORE validation, so a stored entry is always acknowledged;
 *   2. an id deleted after it was saved answers 410, so a late retry can't bring it back; an id that belongs
 *      to a settlement (now or before it was deleted) is refused, so one id is one entry;
 *   3. the trip: the one named in the body, or the person's only trip (400 bad_trip if they are not on it), then
 *      validation against that trip's members (400 invalid);
 *   4. a different signed-in person than the one who saved it on the phone answers 409 wrong_user;
 *   5. insert with ON CONFLICT (client_id) DO NOTHING;
 *   6. nothing inserted: a concurrent copy won (200 with its row).
 */
export async function saveExpense(db: Db, member: { person: string; isAdmin: boolean }, raw: unknown): Promise<SaveResult> {
  const cid = clientIdOf(raw);
  if (cid) {
    const stored = await byClientId(db, cid);
    if (stored) return replay(stored, raw);
    const [gone] = await db.select({ kind: deletedClientIds.kind }).from(deletedClientIds).where(eq(deletedClientIds.clientId, cid)).limit(1);
    if (gone?.kind === "expense")
      return { status: 410, body: { error: "This expense was added earlier and deleted since, so it was not added again", code: "deleted" } };
    const [other] = await db.select({ id: settlements.id }).from(settlements).where(eq(settlements.clientId, cid)).limit(1);
    if (gone || other) return { status: 400, body: { error: "This entry's id is already used by another entry", code: "invalid" } };
  }

  const trip = resolveTrip(member.person, tripOf(raw));
  if (!trip) return BAD_TRIP;
  const parsed = expenseSchemaFor(trip.members).safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: firstError(parsed.error), code: "invalid" } };
  const v = parsed.data;
  if (v.asPerson && v.asPerson !== member.person)
    return {
      status: 409,
      body: { error: `${v.asPerson} saved this on the phone, but you are signed in as ${member.person}. Sign in as ${v.asPerson} to add it.`, code: "wrong_user" },
    };

  // The schema already rounded to exact paise; store exactly that value.
  const paise = toPaise(v.amount);
  const amount = paiseToDecimal(paise);
  const clientId = v.clientId ?? null;

  const [row] = await db
    .insert(expenses)
    .values({
      description: v.description,
      amount,
      dateTime: v.dateTime,
      paidBy: v.paidBy,
      type: v.type,
      splitAmong: v.type === "trip" ? v.splitAmong : [],
      owedTo: v.type === "personal" ? v.owedTo! : null,
      category: v.category,
      createdBy: member.person,
      clientId,
      trip: trip.id,
    })
    .onConflictDoNothing({ target: expenses.clientId })
    .returning();
  if (row) return { status: 201, body: row };
  if (clientId) {
    const stored = await byClientId(db, clientId);
    if (stored) return replay(stored, raw);
  }
  throw new Error("Expense insert returned no row");
}
