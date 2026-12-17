"use client";
import { createContext, useContext } from "react";
import type { TripInfo } from "@/lib/trips";

const TripContext = createContext<TripInfo>({ id: "", title: "", when: null, members: [] });

export const TripProvider = TripContext.Provider;
/** The trip that is open: its id, title and members (in display order). */
export const useTrip = () => useContext(TripContext);
