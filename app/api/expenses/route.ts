import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { expenses } from "@/db/schema";
import { apiError, methodNotAllowed, readJson, requireMember, withErrors } from "@/lib/session";
import { resolveTrip } from "@/lib/trips";
import { saveExpense } from "./save";

export const dynamic = "force-dynamic";

export const GET = withErrors("load the expenses", async (req: Request) => {
  const { member, error } = await requireMember();
  if (error) return error;
  // ?trip= names the trip; it may be left out by someone who is on only one. Only that trip's rows are returned.
  const trip = resolveTrip(member.person, new URL(req.url).searchParams.get("trip"));
  if (!trip) return apiError("Trip not found", 404, "bad_trip");
  const db = await getDb();
  const rows = await db.select().from(expenses).where(eq(expenses.trip, trip.id)).orderBy(desc(expenses.dateTime));
  return NextResponse.json(rows);
});

/** Saves an expense. Retries with the same clientId are stored once (see ./save.ts for the rules). */
export const POST = withErrors("save the expense", async (req: Request) => {
  const { member, error } = await requireMember();
  if (error) return error;
  const json = await readJson(req);
  if (json.error) return json.error;
  const { status, body } = await saveExpense(await getDb(), member, json.body);
  return NextResponse.json(body, { status });
});

export const PUT = methodNotAllowed(["GET", "POST"]);
export const PATCH = PUT;
export const DELETE = PUT;
