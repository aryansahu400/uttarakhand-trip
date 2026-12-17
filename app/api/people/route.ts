import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { people } from "@/db/schema";
import { methodNotAllowed, requireMember, withErrors } from "@/lib/session";
import { companionsOf } from "@/lib/trips";

export const dynamic = "force-dynamic";

/** Names and profile photos of the people on your trip(s) — emails are visible to the admin only, via /api/members. */
export const GET = withErrors("load the members", async () => {
  const { member, error } = await requireMember();
  if (error) return error;
  const db = await getDb();
  const rows = await db
    .select({ id: people.id, name: people.name, image: people.image })
    .from(people)
    .where(inArray(people.name, companionsOf(member.person)))
    .orderBy(people.id);
  return NextResponse.json(rows);
});

export const POST = methodNotAllowed(["GET"]);
export const PUT = POST;
export const PATCH = POST;
export const DELETE = POST;
