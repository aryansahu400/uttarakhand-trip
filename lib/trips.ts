import type { PEOPLE } from "./people";

type Person = (typeof PEOPLE)[number];

export type Trip = {
  /** Stored on every expense and settlement (the `trip` column) and used in the URL (?trip=). Never change it. */
  readonly id: string;
  /** Shown as the title. null = "Trip with <the others>", worded for whoever is looking. */
  readonly name: string | null;
  /** Shown under the title, e.g. "18 December". null = left out. */
  readonly when: string | null;
  /** Who is on the trip, in display order. Expenses can only be paid by / split among these people. */
  readonly members: readonly Person[];
};

/**
 * The trips. Each has its own expenses, settlements and balances; a person only sees the trips they are on.
 * Someone on more than one trip (Aryan) picks a trip when they open the app.
 */
export const TRIPS: readonly Trip[] = [
  { id: "t1", name: "Himachal Trip", when: null, members: ["Aryan", "Krish", "Tejas", "Anshul", "Shlok", "Sarthak", "Krishnam"] },
  { id: "t2", name: "Uttarakhand Trip", when: null, members: ["Aryan", "Riya", "Rashi", "Amisha"] },
];

export const tripById = (id: unknown): Trip | undefined => TRIPS.find((t) => t.id === id);
export const tripsOf = (person: string): Trip[] => TRIPS.filter((t) => (t.members as readonly string[]).includes(person));

/**
 * The trip a request or page is for: the one named, if this person is on it; with no name, their only trip.
 * null = an unknown trip, a trip they are not on, or no trip named by someone who is on several.
 */
export function resolveTrip(person: string, raw: unknown): Trip | null {
  const mine = tripsOf(person);
  if (raw === undefined || raw === null || raw === "") return mine.length === 1 ? mine[0] : null;
  return mine.find((t) => t.id === raw) ?? null;
}

/** Everyone this person travels with on any of their trips, themselves included. */
export const companionsOf = (person: string): string[] => [...new Set(tripsOf(person).flatMap((t) => t.members))];

/** "Riya", "Riya & Rashi", "Riya, Rashi & Amisha". */
export const joinNames = (names: readonly string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;

/** The trip's title for `viewer`: its name, or "Trip with <everyone else on it>". */
export function tripTitle(trip: Trip, viewer: string): string {
  if (trip.name) return trip.name;
  const others = trip.members.filter((p) => p !== viewer);
  return others.length ? `Trip with ${joinNames(others)}` : "Trip";
}

/** What the screens need to know about the open trip (plain data, passed from the server page). */
export type TripInfo = { id: string; title: string; when: string | null; members: string[] };
export const tripInfo = (trip: Trip, viewer: string): TripInfo => ({
  id: trip.id,
  title: tripTitle(trip, viewer),
  when: trip.when,
  members: [...trip.members],
});
