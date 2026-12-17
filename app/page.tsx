import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { memberForEmail, savePhoto } from "@/lib/members";
import { resolveTrip, tripInfo, tripsOf } from "@/lib/trips";
import { AppShell } from "@/components/app-shell";
import { TripChooser } from "@/components/trip-chooser";

export const dynamic = "force-dynamic";

const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ searchParams }: { searchParams: { tab?: string | string[]; trip?: string | string[] } }) {
  const session = await auth();
  const member = await memberForEmail(session?.user?.email);
  // ?tab= restores the open section and ?trip= the open trip on reload or from a shared link (the client keeps ?tab= in sync).
  const tab = first(searchParams.tab);
  const tripParam = first(searchParams.trip);
  if (!member) {
    if (session) redirect("/signin?error=AccessDenied");
    // Come back to the same trip and section after signing in.
    const q = new URLSearchParams();
    if (tripParam) q.set("trip", tripParam);
    if (tab) q.set("tab", tab);
    redirect(`/signin?callbackUrl=${encodeURIComponent(q.size ? `/?${q}` : "/")}`);
  }
  const image = session?.user?.image ?? null;
  // Keeps the stored photo current for people already signed in (no need to sign out and back in).
  await savePhoto(member.person, image);
  const me = { ...member, image, email: session?.user?.email ?? null };

  const mine = tripsOf(member.person);
  // Someone on one trip goes straight to it. Someone on several (Aryan) chooses first, every time the app is
  // opened without a trip in the address (an unknown ?trip=, or one they are not on, also lands on the chooser).
  const trip = resolveTrip(member.person, tripParam) ?? (mine.length === 1 ? mine[0] : null);
  if (!trip) return <TripChooser me={me} trips={mine.map((t) => tripInfo(t, member.person))} />;
  // The key remounts the whole app when the trip changes, so no form, filter or loaded row carries over.
  return <AppShell key={trip.id} me={me} trip={tripInfo(trip, member.person)} canSwitchTrip={mine.length > 1} initialTab={tab} />;
}
