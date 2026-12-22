"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { imageViewSchema } from "../../../../packages/core/src/contracts/milestone-images.ts";
import { createTrainingResource } from "../../lib/home-training-resource";
import { parseRaces } from "../../lib/race-registration";
import { CalendarCache } from "../../lib/calendar-cache";
import { HomeResource } from "../../lib/home-cache";
import { loadMilestoneTimeline } from "../../lib/milestone-timeline-client";

function createHomeData(scope: string, revoke: () => void) {
  async function read(path: string, signal: AbortSignal) {
    const response = await fetch("/api/v1/" + path, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    if (!signal.aborted && (response.status === 401 || response.status === 403)) revoke();
    if (!response.ok) throw new Error("Refresh unavailable");
    return (await response.json()).data;
  }
  const timeline = new HomeResource((signal) => loadMilestoneTimeline(false, signal, revoke));
  const images = new HomeResource(async (signal) =>
    imageViewSchema.parse(await read("coaching/milestone-images", signal)), 300_000);
  const appearance = new HomeResource(async (signal) => {
    const data = await read("dashboard/appearance", signal);
    if (typeof data?.heroImageUrl !== "string") throw new Error("Appearance unavailable");
    return data.heroImageUrl as string;
  }, 300_000);
  const training = createTrainingResource((signal) => read("dashboard/training-summary", signal));
  const calendar = new CalendarCache(read);
  const registrations = new HomeResource(async signal => parseRaces(await read("coaching/calendar/registrations", signal)));
  const resources = [timeline, images, training, appearance, calendar, registrations];
  return {
    timeline, images, training, appearance, calendar, registrations, revoke,
    scope, nextReview: 0,
    ensure: () => resources.forEach((resource) => resource.ensure()),
    clear: () => resources.forEach((resource) => resource.clear()),
  };
}

type HomeData = ReturnType<typeof createHomeData>;
const HomeContext = createContext<HomeData | null>(null);

export function useHomeData() {
  const cache = useContext(HomeContext);
  if (!cache) throw new Error("Missing dashboard layout");
  return cache;
}

export function useHomeResource<T>(resource: HomeResource<T>, enabled = true) {
  const state = useSyncExternalStore(enabled ? resource.subscribe : () => () => {}, resource.snapshot, resource.snapshot);
  useEffect(() => { if (enabled) resource.ensure(); }, [resource, enabled]);
  return { ...state, refresh: resource.invalidate, accept: resource.accept };
}

const changes = ["run-match-changed", "milestones-changed", "milestone-images-changed", "race-history-changed",
  "activities-changed", "registrations-changed", "activity-sync-complete", "plan-changed", "appearance-changed"];

export function HomeDataProvider({ children, scope, className }: { children: ReactNode; scope: string; className?: string }) {
  const boundary = useRef<HTMLDivElement>(null);
  const [revoked, setRevoked] = useState(false);
  const [cache] = useState(() => createHomeData(scope, () => setRevoked(true)));
  useEffect(() => {
    if (revoked) {
      cache.clear();
      window.location.replace("/login");
      return;
    }
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("racepredictor-invalidate") : null;
    const auth = scope && typeof BroadcastChannel === "function" ? new BroadcastChannel("next-auth") : null;
    if (auth) auth.onmessage = (event) => {
      if (event.data?.event !== "session") return;
      if (event.data.data?.trigger === "signout") setRevoked(true);
      else {
        wasHidden = true;
        void visibility();
      }
    };
    function invalidate(name: string) {
      if (!changes.includes(name)) return;
      if (name === "run-match-changed") {
        cache.training.refreshCached();
        cache.calendar.refreshMatches();
        return;
      }
      if (name === "registrations-changed") return cache.registrations.invalidate();
      if (name === "plan-changed") cache.registrations.invalidate();
      if (name === "appearance-changed") return cache.appearance.invalidate();
      if (name === "milestone-images-changed") return cache.images.invalidate();
      if (name === "activity-sync-complete" || name === "activities-changed" || name === "plan-changed") {
        cache.calendar.invalidate();
      }
      cache.nextReview = 0;
      cache.timeline.invalidate();
      if (name === "milestones-changed" || name === "plan-changed") cache.images.invalidate();
      if (name !== "race-history-changed") cache.training.invalidate();
    }
    const changed = (event: Event) => {
      if (event.type !== "registrations-changed") invalidate(event.type);
      channel?.postMessage(event.type);
    };
    if (channel) channel.onmessage = (event) => invalidate(event.data);
    changes.forEach((name) => window.addEventListener(name, changed));

    let check: AbortController | undefined;
    const resume = () => {
      if (document.visibilityState !== "visible" || check) return;
      cache.ensure();
    };
    let wasHidden = document.hidden;
    const visibility = async () => {
      if (document.hidden) {
        check?.abort();
        if (scope && boundary.current) boundary.current.style.visibility = "hidden";
        wasHidden = true;
        return;
      }
      if (!scope || !wasHidden) return resume();
      wasHidden = false;
      if (boundary.current) boundary.current.style.visibility = "hidden";
      check?.abort();
      const controller = new AbortController();
      check = controller;
      try {
        const response = await fetch("/api/v1/auth/session", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) throw new Error("Session unavailable");
        const session = (await response.json()).data;
        if (controller.signal.aborted) return;
        if (!session?.authenticated || !session.actor) return setRevoked(true);
        if (JSON.stringify([session.actor.userId, session.actor.activeAthleteId]) !== scope) {
          cache.clear();
          window.location.reload();
          return;
        }
        if (boundary.current) boundary.current.style.removeProperty("visibility");
        cache.ensure();
      } catch {
        if (!controller.signal.aborted) {
          // A network failure is not proof of sign-out. Re-enter through the protected layout.
          cache.clear();
          window.location.reload();
        }
      } finally {
        if (check === controller) check = undefined;
      }
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        wasHidden = true;
        void visibility();
      }
    };
    const timer = window.setInterval(resume, 15_000);
    window.addEventListener("pageshow", restored);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearInterval(timer);
      check?.abort();
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", visibility);
      changes.forEach((name) => window.removeEventListener(name, changed));
      channel?.close();
      if (auth) auth.close();
      cache.clear();
    };
  }, [cache, scope, revoked]);

  if (revoked) return null;
  return <HomeContext.Provider value={cache}><div ref={boundary} className={className}>{children}</div></HomeContext.Provider>;
}
