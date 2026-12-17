"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { TripInfo } from "@/lib/trips";
import { joinNames } from "@/lib/trips";
import { Avatar, PhotosProvider } from "./avatar";
import { MeProvider, type Me } from "./me";
import { MountainBanner } from "./mountain-banner";
import { UserChip } from "./user-chip";

/**
 * Shown first to someone who is on more than one trip: pick which trip to open. Each trip keeps its own
 * expenses, settlements and balances. The choice lives in the address (?trip=), so a reload stays on that trip
 * and opening the app afresh asks again.
 */
export function TripChooser({ me, trips }: { me: Me; trips: TripInfo[] }) {
  // Photos of the people on these trips (the same source the app uses once a trip is open).
  const [photos, setPhotos] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch("/api/people", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { name: string; image: string | null }[]) =>
        setPhotos(Object.fromEntries(rows.filter((r) => r.image).map((r) => [r.name, r.image as string])))
      )
      .catch(() => {});
  }, []);

  return (
    <MeProvider value={me}>
      <PhotosProvider value={me.image ? { ...photos, [me.person]: me.image } : photos}>
        <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-4 py-10">
          <div className="rounded-2xl border bg-card shadow-sm">
            <div className="relative h-32">
              <div className="absolute inset-0 overflow-hidden rounded-t-2xl">
                <MountainBanner className="absolute inset-0 h-full w-full" />
              </div>
              <div className="relative flex items-start gap-3 px-5 pt-5">
                <div className="min-w-0 flex-1">
                  <h1 className="text-xl font-semibold tracking-tight text-[#0f2238]">Hi {me.person}</h1>
                  <p className="text-sm text-[#3a4e66]">Which trip do you want to open?</p>
                </div>
                <UserChip className="-mr-1 -mt-1 shrink-0" />
              </div>
            </div>
            <ul className="space-y-3 p-4 sm:p-5">
              {trips.map((t) => {
                const others = t.members.filter((p) => p !== me.person);
                return (
                  <li key={t.id}>
                    <Link
                      href={`/?trip=${encodeURIComponent(t.id)}`}
                      className="flex items-center gap-3 rounded-xl border bg-card p-4 transition-[background-color,transform] [-webkit-tap-highlight-color:transparent] hover:bg-muted/60 active:scale-[0.99] active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold tracking-tight">{t.title}</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {t.when ? `${t.when} · ` : ""}
                          {t.members.length} people
                        </p>
                        <div className="mt-3 flex items-center">
                          {t.members.map((p) => (
                            <Avatar key={p} name={p} size={28} className="-mr-1.5 ring-2 ring-card" />
                          ))}
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">You, {joinNames(others)}</p>
                      </div>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </main>
      </PhotosProvider>
    </MeProvider>
  );
}
