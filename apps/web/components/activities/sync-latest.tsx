"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { StravaBackfillJobSummary } from "../../../../packages/core/src/ports/strava-ingestion-worker.ts";
import { NativeModal } from "../coaching/native-modal";
import "./sync-latest.css";

const base = "/api/v1/providers/strava";
type Job = StravaBackfillJobSummary;
type Connection = "checking" | "ready" | "disconnected" | "unknown";
export function syncIsActive(job: Job | null) {
  return job?.status === "queued" || job?.status === "processing";
}

async function request<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(base + path, {
    cache: "no-store", ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error("Strava request unavailable");
  return (await response.json()).data as T;
}
type SyncState = {
  job: Job | null;
  check: (signal: AbortSignal, includeTerminal?: boolean) => Promise<Job | null>;
  start: (previousId?: string) => Promise<Job | null>;
  pollFailed: boolean;
};
const SyncContext = createContext<SyncState | null>(null);

// The job outlives its dialog and page. Keep one POST and one poller per dashboard.
export function SyncProvider({ children }: { children: ReactNode }) {
  const [job, setJob] = useState<Job | null>(null);
  const [pollFailed, setPollFailed] = useState(false);
  const pending = useRef<Promise<Job | null> | null>(null);
  const latest = useRef<Job | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const accept = useCallback((next: Job | null) => {
    if (!mounted.current || (!next && syncIsActive(latest.current))) return;
    const completed = next?.status === "completed" &&
      (latest.current?.status !== "completed" || latest.current.jobId !== next.jobId);
    latest.current = next;
    setJob(next);
    setPollFailed(false);
    if (completed) window.dispatchEvent(new Event("activity-sync-complete"));
  }, []);

  const check = useCallback(async (signal: AbortSignal, includeTerminal = true) => {
    if (pending.current) await pending.current.catch(() => {});
    if (signal.aborted) return null;
    const id = ++generation.current;
    const { job } = await request<{ job: Job | null }>("/sync-latest", undefined, signal);
    if (!signal.aborted && id === generation.current && (includeTerminal || syncIsActive(job))) accept(job);
    return job;
  }, [accept]);

  const start = useCallback((previousId?: string) => {
    if (pending.current) return pending.current;
    generation.current++;
    pending.current = request<{ job: Job | null }>("/sync-latest", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    }).then(({ job }) => {
      if (!job || job.jobId !== previousId || syncIsActive(job)) accept(job);
      return job;
    }).finally(() => { pending.current = null; });
    return pending.current;
  }, [accept]);

  const activeId = syncIsActive(job) ? job?.jobId : null;
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let reading = false;
    const tick = async () => {
      clearTimeout(timer);
      if (reading || document.visibilityState !== "visible" || controller.signal.aborted) return;
      reading = true;
      try {
        await check(controller.signal);
      } catch {
        if (!controller.signal.aborted) setPollFailed(true);
      } finally {
        reading = false;
        if (!controller.signal.aborted && syncIsActive(latest.current)) {
          timer = setTimeout(tick, ++attempts < 12 ? 2500 : 30_000);
        }
      }
    };
    timer = setTimeout(tick, 2500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", tick);
    };
  }, [activeId, check]);

  return <SyncContext.Provider value={{ job, start, check, pollFailed }}>{children}</SyncContext.Provider>;
}

function line(entry: Job) {
  if (entry.status === "processing") return "Processing Strava activities…";
  if (entry.status === "queued" && Date.parse(entry.availableAt) > Date.now()) {
    return `Waiting to retry after ${new Date(entry.availableAt).toLocaleTimeString()}.`;
  }
  if (entry.status === "queued") return "Sync queued.";
  if (entry.status === "completed") {
    const result = entry.result;
    return result
      ? `Sync complete. ${result.added || result.updated ? `${result.added} added · ${result.updated} updated · ${result.unchanged} unchanged.` : `No activity changes (${result.unchanged} checked).`}`
      : "Sync complete. This job did not report activity changes. See Training for your runs.";
  }
  if (entry.diagnosticCode === "STRAVA_REAUTH_REQUIRED" || entry.diagnosticCode === "STRAVA_ACCESS_DENIED") {
    return "Sync stopped. Reconnect Strava in Settings.";
  }
  return "Sync stopped before finishing. Check Training before trying again.";
}
export function SyncLatest({ onRefreshTraining }: { onRefreshTraining?: () => void }) {
  const [open, setOpen] = useState(false);
  const monitor = useContext(SyncContext);
  if (!monitor) throw new Error("Missing dashboard sync provider");
  const { job, check, start, pollFailed } = monitor;
  const [connection, setConnection] = useState<Connection>("checking");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [error, setError] = useState("");
  const [trackedId, setTrackedId] = useState<string | null>(null);
  const [history, setHistory] = useState<{ jobId: string; lines: string[] }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const current = useRef<AbortController | null>(null);
  const cooldown = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef<Job | null>(null);
  const refresh = useRef(onRefreshTraining);
  refresh.current = onRefreshTraining;
  const titleId = useId();

  const cancelCooldown = () => { if (cooldown.current) clearTimeout(cooldown.current); cooldown.current = null; };
  useEffect(() => () => { current.current?.abort(); cancelCooldown(); }, []);
  useEffect(() => {
    const complete = () => refresh.current?.();
    window.addEventListener("activity-sync-complete", complete);
    return () => window.removeEventListener("activity-sync-complete", complete);
  }, []);
  useEffect(() => {
    if (!open || !job || job.jobId !== trackedId) return;
    const message = line(job);
    setHistory((prior) => prior?.jobId === job.jobId
      ? { jobId: job.jobId, lines: prior.lines.at(-1) === message ? prior.lines : [...prior.lines.slice(-3), message] }
      : { jobId: job.jobId, lines: [message] });
  }, [job, open, trackedId]);
  const active = Boolean(trackedId && job?.jobId === trackedId && syncIsActive(job));
  useEffect(() => {
    if (!open || !active) return;
    const timer = setTimeout(() => setTimedOut(true), 60_000);
    return () => clearTimeout(timer);
  }, [open, active, trackedId]);
  const locked = busy || (active && !pollFailed && !timedOut);
  useEffect(() => { if (open && locked) statusRef.current?.focus({ preventScroll: true }); }, [open, locked]);

  async function submit(controller: AbortController, previousId?: string) {
    if (controller.signal.aborted) return;
    setWaiting(false); setBusy(true); setTimedOut(false); setError(""); setHistory(undefined); setTrackedId(null);
    try {
      const next = await start(previousId);
      if (controller.signal.aborted) return;
      if (!next) { setConnection("unknown"); setError("Could not confirm the request. Check status before trying again."); return; }
      if (previousId && next.jobId === previousId && !syncIsActive(next)) {
        previous.current = next;
        setError("A recent sync is still in its cooldown. Check status and try again shortly.");
        return;
      }
      previous.current = next;
      setTrackedId(next.jobId);
    } catch {
      if (!controller.signal.aborted) { setConnection("unknown"); setError("Could not confirm the request. Check status before trying again."); }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function queue(controller: AbortController, prior: Job | null) {
    cancelCooldown();
    const elapsed = prior && !syncIsActive(prior) ? Date.now() - Date.parse(prior.updatedAt) : 60_000;
    const delay = Number.isFinite(elapsed) ? Math.max(0, 60_000 - elapsed) : 60_000;
    if (delay > 0) {
      setWaiting(true); setError("");
      cooldown.current = setTimeout(() => { cooldown.current = null; void submit(controller, prior?.jobId); }, delay + 250);
    } else void submit(controller, prior?.jobId);
  }
  async function connect(controller: AbortController, autoStart: boolean) {
    const { signal } = controller;
    setConnection("checking"); setError(""); setTimedOut(false);
    try {
      const data = await request<{ connection?: { displayStatus: string } }>("/status", undefined, signal);
      if (signal.aborted) return;
      if (data.connection?.displayStatus !== "connected") { setConnection("disconnected"); return; }
      const found = await check(signal, !autoStart && Boolean(trackedId));
      if (signal.aborted) return;
      previous.current = found;
      setConnection("ready");
      if (syncIsActive(found)) { setTrackedId(found!.jobId); setWaiting(false); }
      else if (autoStart) queue(controller, found);
      else if (!trackedId || found?.jobId !== trackedId) { setTrackedId(null); setHistory(undefined); }
    } catch {
      if (!signal.aborted) { setConnection("unknown"); setError("Could not check the Strava connection or sync status. Check status to retry."); }
    }
  }
  function show() {
    current.current?.abort(); cancelCooldown();
    const controller = new AbortController(); current.current = controller;
    setOpen(true); setBusy(false); setWaiting(false); setTimedOut(false); setTrackedId(null); setHistory(undefined);
    void connect(controller, true);
  }
  function close() { if (locked) return; current.current?.abort(); current.current = null; cancelCooldown(); setWaiting(false); setOpen(false); }
  function manual() {
    current.current?.abort(); cancelCooldown();
    const controller = new AbortController(); current.current = controller;
    setWaiting(false); void connect(controller, false);
  }
  const messages = error ? [error] : connection === "checking" ? ["Ready to sync.", "Checking Strava connection…"]
    : connection === "disconnected" ? ["Strava is not connected."]
    : busy ? ["Ready to sync.", "Syncing…", "Requesting recent activities…"]
    : waiting ? ["Ready to sync.", "Waiting for the recent-sync cooldown. Sync will start automatically."]
    : pollFailed && active ? ["Could not confirm sync status. The job may still be running. Check status or close and return later."]
    : timedOut && active ? ["Sync is taking longer than expected and may still be running. Check status or close and return later."]
    : active ? ["Syncing…", ...(history?.lines ?? ["Waiting for the sync status…"])]
    : history?.lines ?? ["Ready to sync."];
  const isWorking = busy || active;
  return <>
    <button ref={trigger} className="sync-trigger" type="button" onClick={show}><span aria-hidden="true">↻</span><span>Sync</span></button>
    <NativeModal open={open} titleId={titleId} onClose={close} busy={locked} returnFocusRef={trigger} className="sync-dialog">
      <div className="sync-dialog-heading"><h2 id={titleId}>Sync with Strava</h2><button type="button" className="sync-close" onClick={close} disabled={locked} autoFocus aria-label="Close sync dialog">×</button></div>
      <p>Check the last 48 hours of Strava activities, up to 10 activities.</p>
      <div ref={statusRef} tabIndex={locked ? 0 : -1} className="sync-log" role="status" aria-label="Sync status"
        onKeyDown={(event) => { if (locked && event.key === "Tab") event.preventDefault(); }}>
        <span className="sync-log-title" aria-hidden="true">STRAVA / SYNC</span>
        <ol>{messages.map((message, index) => <li key={index}>{message}</li>)}</ol>
      </div>
      {(connection === "disconnected" || (job?.jobId === trackedId && (job?.diagnosticCode === "STRAVA_REAUTH_REQUIRED" || job?.diagnosticCode === "STRAVA_ACCESS_DENIED"))) && <Link href="/dashboard/settings?section=connections">Open Strava settings</Link>}
      <div className="sync-dialog-actions">
        <button className="button button-primary" type="button" disabled={isWorking || waiting || connection !== "ready"} onClick={() => { const controller = current.current; if (controller) queue(controller, job?.jobId === trackedId ? job : previous.current); }}>{isWorking && <span className="sync-spinner" aria-hidden="true" />}{isWorking ? "Syncing…" : waiting ? "Waiting to sync" : history ? "Sync again" : "Sync latest activities"}</button>
        <button className="button button-secondary" type="button" disabled={locked || waiting || connection === "checking"} onClick={manual}>Check status</button>
      </div>
    </NativeModal>
  </>;
}
