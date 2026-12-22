"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { formatActivityDate, formatDistance, formatDuration, formatPace } from "../../lib/activity-formatters";
import { runInbox, type RunDecision, type RunInbox, type WorkoutMatch } from "../../lib/run-check-in";
import { NativeModal } from "../coaching/native-modal";
import { useDashboardFeatures } from "./dashboard-feature-context";
import "./run-check-in.css";

const changes = ["run-match-changed", "activity-sync-complete", "activities-changed", "run-check-in-changed"];
const otherDialog = 'dialog[open]:not(.run-check), [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

function interrupted() {
  return document.hidden || document.activeElement?.matches('textarea,input,[contenteditable="true"],select') ||
    Array.from(document.querySelectorAll<HTMLElement>(otherDialog)).some(el => el.getClientRects().length && !el.closest('[aria-hidden="true"]'));
}

export function RunCheckIn({ scope }: { scope: string }) {
  const pathname = usePathname();
  const [inbox, setInbox] = useState<RunInbox | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<string | null>(null);
  const later = useRef(false);
  const writing = useRef(false);
  const read = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const onCoach = pathname === "/dashboard/coach";

  const request = useCallback(async (decision?: RunDecision, signal?: AbortSignal) => {
    const current = !decision && active.current ? "?current=" + encodeURIComponent(active.current) : "";
    const response = await fetch("/api/v1/run-check-ins" + current, {
      cache: "no-store", method: decision ? "PUT" : "GET",
      headers: { "Content-Type": "application/json", "X-Run-Scope": encodeURIComponent(scope) },
      body: decision && JSON.stringify(decision),
      signal: AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])]),
    });
    if (response.status === 401 || response.status === 403) {
      active.current = null;
      setInbox(null);
      throw new Error("Access changed");
    }
    if (response.status === 409) return null;
    if (!response.ok) throw new Error("Check-in unavailable");
    return runInbox.parse((await response.json()).data);
  }, [scope]);

  const postpone = useCallback(() => {
    later.current = true;
    read.current?.abort();
    active.current = null;
    setInbox(null);
    setError("");
  }, []);

  useEffect(() => {
    if (active.current) postpone();
  }, [pathname, postpone]);

  useEffect(() => {
    if (!scope || onCoach) return;
    const bus = typeof BroadcastChannel === "function" ? new BroadcastChannel("racepredictor-invalidate") : null;
    channel.current = bus;
    let retry: number | undefined;
    const refresh = async (reconcile = false) => {
      clearTimeout(retry);
      if (document.hidden || later.current || writing.current || (active.current && !reconcile)) return;
      read.current?.abort();
      const controller = new AbortController();
      read.current = controller;
      try {
        const next = await request(undefined, controller.signal);
        if (!next || controller.signal.aborted || later.current || writing.current) return;
        if (active.current === next.run?.id) {
          setInbox(next);
          return;
        }
        if (next.run && interrupted() && !active.current) {
          // Wait until the user finishes a sync, edit or existing dialog.
          const wait = () => {
            if (interrupted()) retry = window.setTimeout(wait, 500);
            else void refresh();
          };
          retry = window.setTimeout(wait, 500);
          return;
        }
        active.current = next.run?.id ?? null;
        setError("");
        setInbox(next);
      } catch {
        // A failed background read never consumes a run or blocks navigation.
        if (!controller.signal.aborted) retry = window.setTimeout(() => void refresh(reconcile), 15000);
      }
    };
    function changed(event: Event) { void refresh(event.type === "run-check-in-changed" || event.type === "run-match-changed"); }
    function resume() {
      if (document.hidden) return;
      later.current = false;
      void refresh(true);
    }
    function back() { if (active.current) postpone(); }
    if (bus) bus.onmessage = e => { if (changes.includes(e.data)) void refresh(e.data === "run-check-in-changed" || e.data === "run-match-changed"); };
    changes.forEach(name => window.addEventListener(name, changed));
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("popstate", back);
    window.addEventListener("pageshow", resume);
    const timer = window.setInterval(() => void refresh(true), 60000);
    void refresh();
    return () => {
      read.current?.abort();
      clearTimeout(retry);
      window.clearInterval(timer);
      bus?.close();
      channel.current = null;
      changes.forEach(name => window.removeEventListener(name, changed));
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("popstate", back);
      window.removeEventListener("pageshow", resume);
    };
  }, [scope, onCoach, request, postpone]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function decide(decision: RunDecision) {
    if (writing.current || active.current !== decision.activityId) return;
    writing.current = true;
    read.current?.abort();
    setSaving(true);
    setError("");
    try {
      const result = await request(decision);
      const next = result ?? await request();
      if (!next) throw new Error();
      channel.current?.postMessage("run-check-in-changed");
      if (decision.action === "save" && decision.match) window.dispatchEvent(new Event("run-match-changed"));
      if (!active.current || later.current) return;
      if (next.run?.id === decision.activityId) {
        setInbox(next);
        setError("The workout changed. Review the options and try again.");
        return;
      }
      active.current = next.run?.id ?? null;
      setInbox(next);
      if (!next.run) setNotice(!result ? "Already reviewed." : decision.action === "save" ? decision.match ? "Workout completed." : "Feedback saved to your journal." : "Run dismissed.");
    } catch {
      setError("Couldn’t confirm this check-in. Please try again.");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  if (!inbox?.run || onCoach) return notice ? <div role="status" className="run-notice">{notice}</div> : null;
  return <RunDialog key={inbox.run.id} run={inbox.run} remaining={inbox.remaining}
    busy={saving} error={error} decide={decide} postpone={postpone} />;
}

function RunDialog({ run, remaining, busy, error, decide, postpone }: {
  run: NonNullable<RunInbox["run"]>; remaining: number; busy: boolean; error: string;
  decide: (decision: RunDecision) => void; postpone: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const later = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState<WorkoutMatch | "none">();
  const selected = choice && choice !== "none" && run.candidates.find(c =>
    c.planId === choice.planId && c.sessionId === choice.sessionId && c.date === choice.date && c.revision === choice.revision);
  const match = selected ? choice : undefined;
  const [effort, setEffort] = useState<number>();
  const [notes, setNotes] = useState("");
  const { coachAvailable } = useDashboardFeatures();
  const router = useRouter();
  const trimmed = notes.trim();
  function discuss() {
    postpone();
    router.push("/dashboard/coach?activityId=" + encodeURIComponent(run.id));
  }
  return <NativeModal open titleId="run-title" className="run-check" onClose={postpone} busy={busy}>
    <header>
      <div>
        <p className="run-kicker">New run{remaining > 1 && <> · {remaining} to review</>}</p>
        <h2 id="run-title">{run.title?.trim() || "Your run"}</h2>
        <time dateTime={run.occurredAt}>{formatActivityDate(run.localOccurredAt, run.occurredAt)}{!run.localOccurredAt && " UTC"}</time>
      </div>
      <button type="button" ref={close} className="run-close" aria-label="Remind me later" disabled={busy} onClick={postpone}
        onKeyDown={event => {
          if (event.key === "Tab" && event.shiftKey) { event.preventDefault(); later.current?.focus(); }
        }}>×</button>
    </header>
    <dl aria-label="Recorded run">
      <div><dt>Recorded</dt><dd>{formatDistance(run.distanceM)}</dd></div>
      <div><dt>Duration</dt><dd>{formatDuration(run.elapsedTimeS)}</dd></div>
      <div><dt>Avg. pace</dt><dd>{formatPace(run.avgPaceSecPerKm)}</dd></div>
    </dl>
    {run.candidates.length > 0 && <fieldset className="run-match" disabled={busy}>
      <legend>{run.candidates.length === 1 ? "Did you complete this workout?" : "Which workout did you complete?"}</legend>
      {run.candidates.map(({ planId, sessionId, revision, date, title, startTime, durationMinutes, distanceMeters, intensityRpe }) =>
        <label key={sessionId}>
          <input type="radio" name="workout" checked={match?.sessionId === sessionId}
            onChange={() => setChoice({ planId, sessionId, date, revision })} />
          <span><strong>{title}</strong>
            Planned · {[startTime, distanceMeters && formatDistance(distanceMeters), durationMinutes && durationMinutes + " min",
              intensityRpe && "RPE " + intensityRpe].filter(Boolean).join(" · ")}
          </span>
        </label>)}
      <label><input type="radio" name="workout" checked={choice === "none"} onChange={() => setChoice("none")} />No match</label>
    </fieldset>}
    <fieldset disabled={busy}>
      <legend>How hard did it feel?</legend>
      <p>Rate of perceived exertion (RPE) · Optional</p>
      <div className="effort-scale">
        {Array.from({ length: 10 }, (_, i) => i + 1).map(n =>
          <button type="button" key={n} aria-label={"RPE " + n + " of 10"} aria-pressed={effort === n}
            onClick={() => setEffort(effort === n ? undefined : n)}>{n}</button>)}
      </div>
      <div className="effort-labels"><span>1 · Very easy</span><span>5 · Moderate</span><span>10 · Max</span></div>
    </fieldset>
    <label>Run notes <span>Optional</span>
      <textarea rows={2} placeholder="What stood out on this run?" maxLength={500}
        disabled={busy} value={notes} onChange={event => setNotes(event.target.value)} />
    </label>
    {coachAvailable && <button type="button" disabled={busy} className="run-coach" onClick={discuss}>
      Talk to Coach about this run <span aria-hidden="true">→</span>
    </button>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" className="run-save" disabled={busy || (!effort && !trimmed && !match && choice !== "none")}
        onClick={() => decide(!match && !effort && !trimmed ? { activityId: run.id, action: "dismiss" }
          : { activityId: run.id, action: "save", match, overallRpe: effort, contextNotes: trimmed || undefined })}>
        {busy ? "Saving…" : match ? (remaining > 1 ? "Confirm & next" : "Confirm workout") :
          !effort && !trimmed && choice === "none" ? "Continue without match" : remaining > 1 ? "Save & next" : "Save feedback"}
      </button>
      <button type="button" disabled={busy} onClick={() => decide({ activityId: run.id, action: "dismiss" })}>Dismiss run</button>
      <button type="button" ref={later} disabled={busy} onClick={postpone}
        onKeyDown={event => {
          if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); close.current?.focus(); }
        }}>Later</button>
    </footer>
    <p className="run-help">Later asks again next time. Dismiss skips without saving.</p>
  </NativeModal>;
}
