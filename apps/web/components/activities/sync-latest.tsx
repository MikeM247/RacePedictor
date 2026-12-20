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
  check: (signal: AbortSignal) => Promise<void>;
  start: () => Promise<void>;
  pollFailed: boolean;
};
const SyncContext = createContext<SyncState | null>(null);

// The job outlives its dialog and page. Keep one POST and one poller per dashboard.
export function SyncProvider({ children }: { children: ReactNode }) {
  const [job, setJob] = useState<Job | null>(null);
  const [pollFailed, setPollFailed] = useState(false);
  const pending = useRef<Promise<void> | null>(null);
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

  const check = useCallback(async (signal: AbortSignal) => {
    if (pending.current) await pending.current.catch(() => {});
    if (signal.aborted) return;
    const id = ++generation.current;
    const { job } = await request<{ job: Job | null }>("/sync-latest", undefined, signal);
    if (!signal.aborted && id === generation.current) accept(job);
  }, [accept]);

  const start = useCallback(() => {
    if (pending.current) return pending.current;
    generation.current++;
    pending.current = request<{ job: Job | null }>("/sync-latest", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    }).then(({ job }) => accept(job)).finally(() => { pending.current = null; });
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
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{ jobId: string; lines: string[] }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<AbortController | null>(null);
  const refresh = useRef(onRefreshTraining);
  refresh.current = onRefreshTraining;
  const titleId = useId();

  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => {
    const complete = () => refresh.current?.();
    window.addEventListener("activity-sync-complete", complete);
    return () => window.removeEventListener("activity-sync-complete", complete);
  }, []);
  useEffect(() => {
    if (!open || connection !== "ready") return;
    const next = job;
    if (!next) { setHistory(undefined); return; }
    const message = line(next);
    setHistory((prior) => prior?.jobId === next.jobId
      ? { jobId: next.jobId, lines: prior.lines.at(-1) === message ? prior.lines : [...prior.lines.slice(-3), message] }
      : { jobId: next.jobId, lines: [message] });
  }, [job, open, connection]);
  async function connect(controller: AbortController) {
    const { signal } = controller;
    setConnection("checking"); setError("");
    try {
      const data = await request<{ connection?: { displayStatus: string } }>("/status", undefined, signal);
      if (signal.aborted) return;
      if (data.connection?.displayStatus !== "connected") { setConnection("disconnected"); return; }
      await check(signal);
      if (!signal.aborted) setConnection("ready");
    } catch {
      if (!signal.aborted) { setConnection("unknown"); setError("Could not check the Strava connection. Check status to retry."); }
    }
  }
  function show() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setOpen(true); setBusy(false); setHistory(undefined);
    void connect(controller);
  }
  function close() { current.current?.abort(); current.current = null; setOpen(false); }
  async function sync() {
    const controller = current.current;
    if (!controller || connection !== "ready" || busy || syncIsActive(job)) return;
    setBusy(true); setError("");
    try {
      await start();
    } catch {
      if (!controller.signal.aborted) {
        setConnection("unknown");
        setError("Could not confirm the request. Check status before trying again.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const working = busy || syncIsActive(job);
  function manual() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    // A manual refresh replaces the current automatic check.
    setConnection("checking");
    void connect(controller);
  }

  const messages = error ? [error] : busy ? ["Requesting sync…"] : connection === "checking"
    ? ["Checking Strava connection…"]
    : connection === "disconnected" ? ["Strava is not connected."]
    : pollFailed ? ["Could not confirm sync status. Check status to retry."]
    : history?.lines ?? ["Ready to sync."];
  return <>
    <button ref={trigger} className="sync-trigger" type="button" onClick={show}><span aria-hidden="true">↻</span><span>Sync</span></button>
    <NativeModal open={open} titleId={titleId} onClose={close} returnFocusRef={trigger} className="sync-dialog">
      <div className="sync-dialog-heading"><h2 id={titleId}>Sync with Strava</h2><button type="button" className="sync-close" onClick={close} autoFocus aria-label="Close sync dialog">×</button></div>
      <p>Check the last 48 hours of Strava activities, up to 10 activities.</p>
      <div className="sync-log" role="status" aria-label="Sync status">
        <span className="sync-log-title" aria-hidden="true">STRAVA / SYNC</span>
        <ol>{messages.map((message, index) => <li key={index}>{message}</li>)}</ol>
      </div>
      {(connection === "disconnected" || job?.diagnosticCode === "STRAVA_REAUTH_REQUIRED" || job?.diagnosticCode === "STRAVA_ACCESS_DENIED") && <Link href="/dashboard/settings?section=connections">Open Strava settings</Link>}
      <div className="sync-dialog-actions">
        <button className="button button-primary" type="button" disabled={working || connection !== "ready"} onClick={() => void sync()}>{working && <span className="sync-spinner" aria-hidden="true" />}{working ? "Sync in progress" : "Sync latest activities"}</button>
        <button className="button button-secondary" type="button" disabled={busy || connection === "checking"} onClick={manual}>Check status</button>
      </div>
    </NativeModal>
  </>;
}
