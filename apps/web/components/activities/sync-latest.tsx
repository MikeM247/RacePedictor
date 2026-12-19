"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import type { StravaBackfillJobSummary } from "../../../../packages/core/src/ports/strava-ingestion-worker.ts";
import { backfillStatusLabel, backfillStatusMessage } from "../../lib/strava-backfill-view.ts";
import { NativeModal } from "../coaching/native-modal";
import "./sync-latest.css";

export function SyncLatest({ onRefreshTraining }: { onRefreshTraining: () => void }) {
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState<StravaBackfillJobSummary | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const refreshed = useRef<string | null>(null);
  const titleId = useId();
  async function status() {
    try {
      const response = await fetch("/api/v1/providers/strava/sync-latest", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const body = await response.json();
      const next = body.data.job as StravaBackfillJobSummary | null;
      setJob(next);
      if (next?.status === "completed" && refreshed.current !== next.jobId) {
        refreshed.current = next.jobId;
        onRefreshTraining();
      }
      setError("");
    } catch { setError("Sync status is unavailable. Try checking status again."); }
  }
  async function show() {
    setOpen(true); setConnected(null); setError("");
    try {
      const response = await fetch("/api/v1/providers/strava/status", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const body = await response.json();
      const isConnected = body.data.connection?.displayStatus === "connected";
      setConnected(isConnected);
      if (isConnected) await status();
    } catch { setError("Strava connection status is unavailable. Close and try again."); }
  }
  async function sync() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/v1/providers/strava/sync-latest", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Sync could not be requested.");
      setJob(body.data.job); setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Sync could not be requested. Check status before retrying."); }
    finally { setBusy(false); }
  }
  return <>
    <button ref={trigger} className="sync-trigger" type="button" onClick={() => void show()}><span aria-hidden="true">↻</span><span>Sync</span></button>
    <NativeModal open={open} titleId={titleId} onClose={() => setOpen(false)} returnFocusRef={trigger} className="sync-dialog">
      <div className="sync-dialog-heading"><h2 id={titleId}>Sync with Strava</h2><button type="button" className="sync-close" onClick={() => setOpen(false)} autoFocus aria-label="Close sync dialog">×</button></div>
      <p>Check the last 48 hours of Strava activities, up to 10 activities.</p>
      {job && <div role="status"><strong>{backfillStatusLabel(job)}</strong><p>{job.status === "completed" ? `Recent check finished ${new Date(job.completedAt ?? job.updatedAt).toLocaleString()}. Check Training for your activities.` : backfillStatusMessage(job).replace(" This status updates automatically.", "")}</p></div>}
      {error && <p role="alert">{error}</p>}
      {connected === false && <Link href="/dashboard/settings?section=connections">Open Strava settings</Link>}
      <div className="sync-dialog-actions"><button className="button button-primary" type="button" disabled={busy || connected !== true} onClick={() => void sync()}>{busy ? "Requesting…" : "Sync latest activities"}</button>{connected && <button className="button button-secondary" type="button" onClick={() => void status()}>Check status</button>}</div>
    </NativeModal>
  </>;
}
