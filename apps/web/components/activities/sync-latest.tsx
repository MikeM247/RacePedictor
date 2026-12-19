"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { StravaBackfillJobSummary } from "../../../../packages/core/src/ports/strava-ingestion-worker.ts";
import { NativeModal } from "../coaching/native-modal";
import "./sync-latest.css";

const base = "/api/v1/providers/strava";
type Job = StravaBackfillJobSummary;
type Connection = "checking" | "ready" | "disconnected" | "unknown";
export function syncIsActive(job: Job | null) {
  return job?.status === "queued" || job?.status === "processing";
}

// Shared by dashboard entry points in this browser document. The durable job is
// still the authority; this only serializes the gap before the POST returns.
let pending: Promise<Job | null> | null = null;
async function request<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(base + path, {
    cache: "no-store", ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error("Strava request unavailable");
  return (await response.json()).data as T;
}
function start() {
  if (pending) return pending;
  pending = request<{ job: Job | null }>("/sync-latest", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  }).then(({ job }) => job).finally(() => { pending = null; });
  return pending;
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
export function SyncLatest({ onRefreshTraining }: { onRefreshTraining: () => void }) {
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [connection, setConnection] = useState<Connection>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{ jobId: string; lines: string[] }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const refreshed = useRef<string | null>(null);
  const current = useRef<AbortController | null>(null);
  const refresh = useRef(onRefreshTraining);
  refresh.current = onRefreshTraining;
  const titleId = useId();

  useEffect(() => () => current.current?.abort(), []);
  function accept(next: Job | null) {
    setJob(next);
    if (!next) { setHistory(undefined); return; }
    const message = line(next);
    setHistory((prior) => prior?.jobId === next.jobId
      ? { jobId: next.jobId, lines: prior.lines.at(-1) === message ? prior.lines : [...prior.lines.slice(-3), message] }
      : { jobId: next.jobId, lines: [message] });
    if (next.status === "completed" && refreshed.current !== next.jobId) {
      refreshed.current = next.jobId;
      refresh.current();
    }
  }
  async function check(controller: AbortController) {
    const { signal } = controller;
    try {
      setError("");
      if (pending) await pending.catch(() => null);
      if (signal.aborted) return;
      const { job: next } = await request<{ job: Job | null }>("/sync-latest", undefined, signal);
      if (!signal.aborted) { accept(next); setConnection("ready"); }
    } catch {
      if (!signal.aborted) { setConnection("unknown"); setError("Could not confirm sync status. Check status to retry."); }
    }
  }
  async function connect(controller: AbortController) {
    const { signal } = controller;
    setConnection("checking"); setError("");
    try {
      const data = await request<{ connection?: { displayStatus: string } }>("/status", undefined, signal);
      if (signal.aborted) return;
      if (data.connection?.displayStatus !== "connected") { setConnection("disconnected"); return; }
      await check(controller);
    } catch {
      if (!signal.aborted) { setConnection("unknown"); setError("Could not check the Strava connection. Check status to retry."); }
    }
  }
  function show() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setOpen(true); setBusy(false); setJob(null); setHistory(undefined);
    void connect(controller);
  }
  function close() { current.current?.abort(); current.current = null; setOpen(false); }
  async function sync() {
    const controller = current.current;
    if (!controller || connection !== "ready" || busy || syncIsActive(job) || pending) return;
    setBusy(true); setError("");
    try {
      const next = await start();
      if (!controller.signal.aborted) accept(next);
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
  const polling = open && connection === "ready" && !busy && syncIsActive(job);
  useEffect(() => {
    const controller = current.current;
    if (!polling || !controller) return;
    let remaining = 12;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (stopped || controller.signal.aborted) return;
      try {
        const { job: next } = await request<{ job: Job | null }>("/sync-latest", undefined, controller.signal);
        if (stopped || controller.signal.aborted) return;
        if (!next) return; // Do not unlock on an unexpectedly missing active job.
        accept(next);
        if (syncIsActive(next) && --remaining > 0) timer = setTimeout(tick, 2500);
      } catch {
        if (!stopped && !controller.signal.aborted) {
          setConnection("unknown");
          setError("Could not confirm sync status. Check status to retry.");
        }
      }
    };
    timer = setTimeout(tick, 2500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [polling, job?.jobId]);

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
