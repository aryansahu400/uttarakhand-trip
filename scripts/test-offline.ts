/**
 * Offline-mode tests: a save can be retried any number of times and is stored exactly once.
 * Also the two trips: who is on which, that each save lands on the right trip and only names people on it, and
 * that the migration (0008) files existing entries under the right trip.
 *
 *   npx tsx scripts/test-offline.ts      (part of npm test)
 *
 * Runs the real save functions (app/api/expenses/save.ts, app/api/settlements/save.ts) and the delete helper
 * (lib/tombstones.ts) against an in-memory PGlite database with every migration applied. Exits non-zero on the
 * first failure.
 */
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { PEOPLE } from "../lib/people";
import { TRIPS, companionsOf, resolveTrip, tripInfo, tripTitle, tripsOf } from "../lib/trips";
import { expenseSchemaFor, settlementSchemaFor } from "../lib/validate";
import { DraftClientId, savedOnServer } from "../lib/client-id";

let checks = 0;
function assert(cond: unknown, msg: string, ...ctx: unknown[]): asserts cond {
  checks++;
  if (!cond) {
    console.error(`FAIL: ${msg}`, ...ctx.map((c) => JSON.stringify(c, (_, v) => (typeof v === "bigint" ? `${v}n` : v))));
    throw new Error(`Assertion failed: ${msg}`);
  }
}
const eq = (a: unknown, b: unknown, msg: string) => assert(JSON.stringify(a) === JSON.stringify(b), msg, { got: a, want: b });

const uuid = () => crypto.randomUUID();
const ARYAN = { person: "Aryan", isAdmin: true };
const KRISH = { person: "Krish", isAdmin: false };
const RIYA = { person: "Riya", isAdmin: false };
const [T1, T2] = TRIPS;

// Aryan is on both trips, so his saves always name one. The default here is the first trip, split among its seven.

const expense = (over: Record<string, unknown> = {}) => ({
  description: "Dinner",
  amount: 2400,
  dateTime: "2026-12-18T15:30:00.000Z",
  paidBy: "Aryan",
  type: "trip",
  splitAmong: [...T1.members],
  owedTo: null,
  category: "food",
  trip: "t1",
  ...over,
});

/* ---------------------------------------------------------------- the two trips (lib/trips.ts) */
{
  eq([...T1.members], ["Aryan", "Krish", "Tejas", "Anshul", "Shlok", "Sarthak", "Krishnam"], "trip 1: Aryan and the six");
  eq([...T2.members], ["Aryan", "Riya", "Rashi", "Amisha"], "trip 2: Aryan, Riya, Rashi and Amisha");
  eq([T1.id, T2.id], ["t1", "t2"], "trip ids are the ones stored in the database");
  eq([...new Set(TRIPS.flatMap((t) => t.members))].sort(), [...PEOPLE].sort(), "everyone is on a trip, and nobody else is");
  eq(PEOPLE.filter((p) => tripsOf(p).length > 1), ["Aryan"], "only Aryan is on both trips");
  eq(tripsOf("Krish").map((t) => t.id), ["t1"], "Krish: trip 1 only");
  eq(tripsOf("Rashi").map((t) => t.id), ["t2"], "Rashi: trip 2 only");
  eq(tripsOf("Bob"), [], "a stranger is on no trip");

  // No trip named: the only trip of someone on one, nothing for Aryan (he has to choose).
  eq([resolveTrip("Krish", undefined)?.id, resolveTrip("Riya", null)?.id, resolveTrip("Riya", "")?.id], ["t1", "t2", "t2"], "no trip named: their only trip");
  eq(resolveTrip("Aryan", undefined), null, "Aryan with no trip named: must choose");
  eq([resolveTrip("Aryan", "t1")?.id, resolveTrip("Aryan", "t2")?.id], ["t1", "t2"], "Aryan can open either trip");
  eq([resolveTrip("Krish", "t2"), resolveTrip("Riya", "t1"), resolveTrip("Aryan", "t3"), resolveTrip("Aryan", 1), resolveTrip("Bob", "t1")], [null, null, null, null, null], "a trip you are not on (or unknown) is refused");

  eq(companionsOf("Riya"), ["Aryan", "Riya", "Rashi", "Amisha"], "Riya only sees the people on her trip");
  eq(companionsOf("Aryan").length, PEOPLE.length, "Aryan sees everyone");
  eq([tripTitle(T1, "Aryan"), tripTitle(T2, "Aryan"), tripTitle(T2, "Riya")], ["Himachal Trip", "Uttarakhand Trip", "Uttarakhand Trip"], "trip titles");
  eq(tripInfo(T2, "Rashi"), { id: "t2", title: "Uttarakhand Trip", when: null, members: ["Aryan", "Riya", "Rashi", "Amisha"] }, "tripInfo");
  // A trip with no name is titled by who else is on it, for whoever is looking.
  const unnamed = { ...T2, name: null };
  eq([tripTitle(unnamed, "Aryan"), tripTitle(unnamed, "Riya")], ["Trip with Riya, Rashi & Amisha", "Trip with Aryan, Rashi & Amisha"], "unnamed trip titles");

  // Each trip's forms only accept its own people.
  const body = { description: "Dinner", amount: 3000, dateTime: "2026-12-18T15:00:00.000Z", type: "trip" };
  assert(expenseSchemaFor(T1.members).safeParse({ ...body, paidBy: "Krish", splitAmong: [...T1.members] }).success, "trip 1: split among its seven");
  assert(expenseSchemaFor(T2.members).safeParse({ ...body, paidBy: "Riya", splitAmong: [...T2.members] }).success, "trip 2: split among its four");
  const mixed = expenseSchemaFor(T1.members).safeParse({ ...body, paidBy: "Aryan", splitAmong: ["Aryan", "Riya"] });
  assert(!mixed.success && /trip members/.test(mixed.error.issues[0].message), "trip 1: Riya can't be in a split", mixed);
  assert(!expenseSchemaFor(T2.members).safeParse({ ...body, paidBy: "Krish", splitAmong: ["Aryan"] }).success, "trip 2: Krish can't be the payer");
  assert(!expenseSchemaFor(T2.members).safeParse({ ...body, type: "personal", paidBy: "Aryan", owedTo: "Tejas", splitAmong: [] }).success, "trip 2: can't lend to Tejas");
  assert(settlementSchemaFor(T2.members).safeParse({ fromPerson: "Amisha", toPerson: "Aryan", amount: 10 }).success, "trip 2: Amisha settles with Aryan");
  assert(!settlementSchemaFor(T1.members).safeParse({ fromPerson: "Amisha", toPerson: "Aryan", amount: 10 }).success, "trip 1: Amisha can't settle there");
  // A leftover field from an older page is ignored, not stored.
  const old = expenseSchemaFor(T1.members).safeParse({ ...body, paidBy: "Aryan", splitAmong: ["Aryan"], naveenPayment: "direct" });
  assert(old.success && !("naveenPayment" in old.data), "an old page's extra field is dropped", old);
}

/* ---------------------------------------------------------------- form draft ids (lib/client-id.ts) */
{
  let n = 0;
  const d = new DraftClientId(() => `id-${++n}`);
  const details = { description: "Dinner", amount: 100 };
  eq([d.pending(), d.peek(details)], [null, null], "draft: nothing pending at first");
  const a = d.idFor(details);
  eq([d.idFor({ ...details }), d.peek(details), d.pending()], [a, a, a], "draft: same details keep the same id");
  const b = d.idFor({ ...details, amount: 200 });
  assert(b !== a, "draft: changed details get a new id");
  eq(d.peek(details), null, "draft: the old details no longer match");
  d.clear();
  eq(d.pending(), null, "draft: cleared");
  assert(d.idFor(details) !== a, "draft: after clear, the same details get a new id (a new entry)");
  eq([savedOnServer("x", [{ clientId: "y" }, { clientId: "x" }]), savedOnServer("x", [{ clientId: null }]), savedOnServer(null, [{ clientId: null }])], [true, false, false], "savedOnServer");
}

async function main() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const schema = await import("../db/schema");
  const { saveExpense } = await import("../app/api/expenses/save");
  const { saveSettlement } = await import("../app/api/settlements/save");
  const { deleteWithTombstone } = await import("../lib/tombstones");
  type Db = Parameters<typeof saveExpense>[0];

  const pg = drizzle(new PGlite(), { schema });
  const migrationsFolder = path.join(__dirname, "..", "drizzle");
  await migrate(pg, { migrationsFolder });
  const db = pg as unknown as Db;
  const rows = async () => pg.select().from(schema.expenses);
  const reset = async () => {
    await pg.execute(sql`DELETE FROM expenses`);
    await pg.execute(sql`DELETE FROM settlements`);
    await pg.execute(sql`DELETE FROM deleted_client_ids`);
  };

  /* ---------------------------------------------------------------- migration 0007 can be run twice */
  {
    const m = fs.readFileSync(path.join(migrationsFolder, "0007_offline.sql"), "utf8");
    for (const stmt of m.split("--> statement-breakpoint")) if (stmt.trim()) await pg.execute(sql.raw(stmt));
    const cols = await pg.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE column_name IN ('client_id','last_seen_at','waiting_count') ORDER BY 1, 2`);
    eq(
      cols.rows.map((r) => `${r.table_name}.${r.column_name}`),
      ["deleted_client_ids.client_id", "expenses.client_id", "people.last_seen_at", "people.waiting_count", "settlements.client_id"],
      "0007: tables and columns exist after a second run"
    );
  }

  /* ---------------------------------------------------------------- old clients (no clientId) behave as before */
  {
    await reset();
    const a = await saveExpense(db, ARYAN, expense());
    const b = await saveExpense(db, ARYAN, expense());
    eq([a.status, b.status], [201, 201], "no clientId: each save is stored (today's behaviour)");
    eq((await rows()).length, 2, "no clientId: two rows");
    assert(a.body.clientId === null, "no clientId: stored as null", a.body);
  }

  /* ---------------------------------------------------------------- a retry returns the stored row, one row */
  {
    await reset();
    const cid = uuid();
    const first = await saveExpense(db, ARYAN, expense({ clientId: cid, asPerson: "Aryan" }));
    eq(first.status, 201, "first save: 201");
    eq(first.body.clientId, cid, "first save: echoes the clientId");
    const again = await saveExpense(db, ARYAN, expense({ clientId: cid, asPerson: "Aryan" }));
    eq(again.status, 200, "retry: 200");
    eq([again.body.id, again.body.replay, again.body.conflict], [first.body.id, true, undefined], "retry: same row, no conflict");
    eq((await rows()).length, 1, "retry: still one row");
    // Upper-case form of the same id is the same entry.
    const upper = await saveExpense(db, ARYAN, expense({ clientId: cid.toUpperCase() }));
    eq([upper.status, upper.body.id], [200, first.body.id], "retry with the id in upper case: same row");
  }

  /* ---------------------------------------------------------------- 20 copies at once: one row */
  {
    await reset();
    const cid = uuid();
    const results = await Promise.all(Array.from({ length: 20 }, () => saveExpense(db, ARYAN, expense({ clientId: cid }))));
    eq(results.filter((r) => r.status === 201).length, 1, "20 concurrent: exactly one 201");
    eq(results.filter((r) => r.status === 200).length, 19, "20 concurrent: nineteen 200");
    eq(new Set(results.map((r) => r.body.id)).size, 1, "20 concurrent: all answers are the same row");
    eq((await rows()).length, 1, "20 concurrent: one row");
  }

  /* ---------------------------------------------------------------- the stored row wins over a changed body */
  {
    await reset();
    const cid = uuid();
    const first = await saveExpense(db, ARYAN, expense({ clientId: cid, amount: 100 }));
    const changed = await saveExpense(db, ARYAN, expense({ clientId: cid, amount: 200 }));
    eq([changed.status, changed.body.id, changed.body.conflict, changed.body.amount], [200, first.body.id, true, "100.00"], "changed body: stored row returned with conflict");
    eq((await rows()).length, 1, "changed body: no second row");
    // The lookup runs before validation: even a body that would not validate is acknowledged.
    const bare = await saveExpense(db, ARYAN, { clientId: cid });
    eq([bare.status, bare.body.id, bare.body.conflict], [200, first.body.id, true], "id only: stored row acknowledged");
  }

  /* ---------------------------------------------------------------- deleted after saving: a retry never brings it back */
  {
    await reset();
    const cid = uuid();
    const first = await saveExpense(db, ARYAN, expense({ clientId: cid }));
    await deleteWithTombstone(pg, "expense", first.body.id as number, "Aryan");
    eq((await rows()).length, 0, "delete: row gone");
    const ghost = await saveExpense(db, ARYAN, expense({ clientId: cid }));
    eq([ghost.status, ghost.body.code], [410, "deleted"], "retry after delete: 410 deleted");
    eq((await rows()).length, 0, "retry after delete: not added back");
    const plain = await saveExpense(db, ARYAN, expense());
    await deleteWithTombstone(pg, "expense", plain.body.id as number, "Aryan");
    const tombs = await pg.select().from(schema.deletedClientIds);
    eq(tombs.map((t) => [t.clientId, t.kind, t.deletedBy]), [[cid, "expense", "Aryan"]], "delete without clientId: no tombstone");
  }

  /* ---------------------------------------------------------------- wrong person, bad ids, invalid bodies */
  {
    await reset();
    const wrong = await saveExpense(db, ARYAN, expense({ clientId: uuid(), asPerson: "Krish" }));
    eq([wrong.status, wrong.body.code], [409, "wrong_user"], "saved by Krish, sent as Aryan: 409 wrong_user");
    for (const bad of ["00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff", "not-a-uuid", 42]) {
      const r = await saveExpense(db, ARYAN, expense({ clientId: bad }));
      eq([r.status, r.body.code], [400, "invalid"], `clientId ${String(bad)}: 400 invalid`);
    }
    const invalid = await saveExpense(db, ARYAN, expense({ clientId: uuid(), amount: -5 }));
    eq([invalid.status, invalid.body.code], [400, "invalid"], "negative amount: 400 invalid");
    eq((await rows()).length, 0, "nothing stored by rejected saves");
  }

  /* ---------------------------------------------------------------- each save lands on its own trip */
  {
    await reset();
    const stl = async () => pg.select().from(schema.settlements);
    // Someone on one trip needs no trip in the body (pages still open on the previous release send none).
    const k = await saveExpense(db, KRISH, expense({ trip: undefined, paidBy: "Krish" }));
    eq([k.status, k.body.trip], [201, "t1"], "Krish, no trip named: saved on trip 1");
    const r = await saveExpense(db, RIYA, expense({ trip: undefined, paidBy: "Riya", splitAmong: [...T2.members] }));
    eq([r.status, r.body.trip], [201, "t2"], "Riya, no trip named: saved on trip 2");
    // Aryan is on both, so he has to say which.
    const none = await saveExpense(db, ARYAN, expense({ trip: undefined }));
    eq([none.status, none.body.code], [400, "bad_trip"], "Aryan, no trip named: 400 bad_trip");
    const a2 = await saveExpense(db, ARYAN, expense({ trip: "t2", splitAmong: [...T2.members] }));
    eq([a2.status, a2.body.trip], [201, "t2"], "Aryan on trip 2: saved there");
    // A trip you are not on, and people who are not on the trip.
    const wrong = await saveExpense(db, KRISH, expense({ trip: "t2", paidBy: "Krish" }));
    eq([wrong.status, wrong.body.code], [400, "bad_trip"], "Krish naming trip 2: 400 bad_trip");
    const outsider = await saveExpense(db, ARYAN, expense({ trip: "t2" }));
    eq([outsider.status, outsider.body.code], [400, "invalid"], "trip 2 split among the seven: 400 invalid");
    const outsider1 = await saveExpense(db, ARYAN, expense({ splitAmong: ["Aryan", "Riya"] }));
    eq([outsider1.status, outsider1.body.code], [400, "invalid"], "trip 1 split with Riya: 400 invalid");
    const lend = await saveExpense(db, RIYA, expense({ trip: "t2", type: "personal", paidBy: "Riya", owedTo: "Krish", splitAmong: [] }));
    eq([lend.status, lend.body.code], [400, "invalid"], "trip 2 lend to Krish: 400 invalid");
    eq((await rows()).map((x) => x.trip).sort(), ["t1", "t2", "t2"], "three expenses stored: one on trip 1, two on trip 2");

    const s = (over: Record<string, unknown> = {}) => ({ fromPerson: "Rashi", toPerson: "Aryan", amount: 500, ...over });
    const s2 = await saveSettlement(db, RIYA, s());
    eq([s2.status, s2.body.trip], [201, "t2"], "settlement by Riya: trip 2");
    eq((await saveSettlement(db, ARYAN, s())).body.code, "bad_trip", "settlement by Aryan, no trip named: bad_trip");
    eq((await saveSettlement(db, ARYAN, s({ trip: "t1" }))).body.code, "invalid", "Rashi can't settle on trip 1");
    const s1 = await saveSettlement(db, ARYAN, s({ trip: "t1", fromPerson: "Krish" }));
    eq([s1.status, s1.body.trip], [201, "t1"], "settlement on trip 1");
    eq((await stl()).map((x) => x.trip).sort(), ["t1", "t2"], "two settlements, one per trip");

    // A retry of an entry already stored is acknowledged whatever trip the retry names.
    const cid = uuid();
    const first = await saveExpense(db, ARYAN, expense({ clientId: cid }));
    const again = await saveExpense(db, ARYAN, expense({ clientId: cid, trip: undefined }));
    eq([first.status, again.status, again.body.trip], [201, 200, "t1"], "a stored entry is still acknowledged on retry");
  }

  /* ---------------------------------------------------------------- migration 0008: old entries go to the right trip */
  {
    await reset();
    const at = { dateTime: new Date("2026-12-18T05:00:00Z"), amount: "700.00" };
    // What the table held before there were trips: everything defaults to trip 1.
    await pg.insert(schema.expenses).values([
      { ...at, description: "seven", paidBy: "Krish", type: "trip", splitAmong: [...T1.members] },
      { ...at, description: "aryan only", paidBy: "Aryan", type: "trip", splitAmong: ["Aryan"] },
      { ...at, description: "four", paidBy: "Aryan", type: "trip", splitAmong: [...T2.members] },
      { ...at, description: "riya paid for aryan", paidBy: "Riya", type: "trip", splitAmong: ["Aryan"] },
      { ...at, description: "lend to amisha", paidBy: "Aryan", type: "personal", splitAmong: [], owedTo: "Amisha" },
      { ...at, description: "lend to tejas", paidBy: "Aryan", type: "personal", splitAmong: [], owedTo: "Tejas" },
      { ...at, description: "all ten", paidBy: "Aryan", type: "trip", splitAmong: [...PEOPLE] },
      { ...at, description: "rashi paid for krish", paidBy: "Rashi", type: "trip", splitAmong: ["Krish"] },
    ]);
    await pg.insert(schema.settlements).values([
      { fromPerson: "Krish", toPerson: "Aryan", amount: "100.00" },
      { fromPerson: "Riya", toPerson: "Aryan", amount: "100.00" },
      { fromPerson: "Aryan", toPerson: "Amisha", amount: "100.00" },
      { fromPerson: "Rashi", toPerson: "Tejas", amount: "100.00" },
    ]);
    const m = fs.readFileSync(path.join(migrationsFolder, "0008_trips.sql"), "utf8");
    const run = async () => {
      for (const stmt of m.split("--> statement-breakpoint")) if (stmt.trim()) await pg.execute(sql.raw(stmt));
    };
    const tripsNow = async () => [
      (await rows()).map((r) => `${r.description}: ${r.trip}`).sort(),
      (await pg.select().from(schema.settlements)).map((r) => `${r.fromPerson}>${r.toPerson}:${r.trip}`).sort(),
    ];
    const want = [
      [
        // People from both trips in one entry ("all ten", "rashi paid for krish"): no rule can place it, so it stays.
        "all ten: t1", "aryan only: t1", "four: t2", "lend to amisha: t2", "lend to tejas: t1", "rashi paid for krish: t1",
        "riya paid for aryan: t2", "seven: t1",
      ],
      ["Aryan>Amisha:t2", "Krish>Aryan:t1", "Rashi>Tejas:t1", "Riya>Aryan:t2"],
    ];
    await run();
    eq(await tripsNow(), want, "0008: entries with only Riya, Rashi or Amisha (and Aryan) move to trip 2");
    await run();
    eq(await tripsNow(), want, "0008: a second run changes nothing");
    const cols = await pg.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE column_name IN ('trip', 'naveen_payment') ORDER BY 1, 2`);
    eq(cols.rows.map((r) => `${r.table_name}.${r.column_name}`), ["expenses.naveen_payment", "expenses.trip", "settlements.trip"], "0008: trip columns exist; the old column is left in place");
  }

  /* ---------------------------------------------------------------- one client id, one entry (across kinds) */
  {
    await reset();
    const s = (over: Record<string, unknown> = {}) => ({ fromPerson: "Krish", toPerson: "Aryan", amount: 500, ...over });
    const cid = uuid();
    eq((await saveExpense(db, ARYAN, expense({ clientId: cid }))).status, 201, "expense with id X");
    const clash = await saveSettlement(db, KRISH, s({ clientId: cid }));
    eq([clash.status, clash.body.code], [400, "invalid"], "a settlement can't reuse an expense's id");
    const sid = uuid();
    eq((await saveSettlement(db, KRISH, s({ clientId: sid }))).status, 201, "settlement with id Y");
    const clash2 = await saveExpense(db, ARYAN, expense({ clientId: sid }));
    eq([clash2.status, clash2.body.code], [400, "invalid"], "an expense can't reuse a settlement's id");
    // Deleted expense X: an expense retry gets 410, a settlement with X is refused (not told "deleted").
    const [row] = await pg.select().from(schema.expenses);
    await deleteWithTombstone(pg, "expense", row.id, "Aryan");
    eq((await saveExpense(db, ARYAN, expense({ clientId: cid }))).status, 410, "expense retry after delete: 410");
    const afterDelete = await saveSettlement(db, KRISH, s({ clientId: cid }));
    eq([afterDelete.status, afterDelete.body.code], [400, "invalid"], "deleted expense's id can't become a settlement");
    eq((await pg.select().from(schema.settlements)).length, 1, "only the real settlement exists");
  }

  /* ---------------------------------------------------------------- settlements: same rules */
  {
    await reset();
    const s = (over: Record<string, unknown> = {}) => ({ fromPerson: "Krish", toPerson: "Aryan", amount: 500, note: "UPI", ...over });
    const cid = uuid();
    const first = await saveSettlement(db, KRISH, s({ clientId: cid, asPerson: "Krish" }));
    eq([first.status, first.body.clientId], [201, cid], "settlement: 201 with the clientId");
    const again = await saveSettlement(db, KRISH, s({ clientId: cid, asPerson: "Krish" }));
    eq([again.status, again.body.id, again.body.conflict], [200, first.body.id, undefined], "settlement retry: 200, same row");
    const burst = await Promise.all(Array.from({ length: 10 }, () => saveSettlement(db, KRISH, s({ clientId: cid }))));
    assert(burst.every((r) => r.status === 200 && r.body.id === first.body.id), "settlement: 10 concurrent retries return the same row");
    const changed = await saveSettlement(db, KRISH, s({ clientId: cid, amount: 900 }));
    eq([changed.status, changed.body.conflict, changed.body.amount], [200, true, "500.00"], "settlement changed body: stored row wins");
    eq((await pg.select().from(schema.settlements)).length, 1, "settlement: one row");
    const wrong = await saveSettlement(db, ARYAN, s({ clientId: uuid(), asPerson: "Krish", trip: "t1" }));
    eq([wrong.status, wrong.body.code], [409, "wrong_user"], "settlement wrong person: 409");
    await deleteWithTombstone(pg, "settlement", first.body.id as number, "Aryan");
    const ghost = await saveSettlement(db, KRISH, s({ clientId: cid }));
    eq([ghost.status, ghost.body.code], [410, "deleted"], "settlement retry after delete: 410");
    eq((await pg.select().from(schema.settlements)).length, 0, "settlement: not added back");
    const old = await saveSettlement(db, KRISH, s());
    eq(old.status, 201, "settlement without clientId: 201 (old clients)");
  }

  console.log(`ok: ${checks} offline checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
