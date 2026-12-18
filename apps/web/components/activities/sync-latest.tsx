"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { StravaBackfillJobSummary } from "../../../../packages/core/src/ports/strava-ingestion-worker.ts";
import { backfillStatusLabel, backfillStatusMessage } from "../../lib/strava-backfill-view.ts";

export function SyncLatest({ onRefreshTraining }: { onRefreshTraining: () => void }) {
  const [job, setJob] = useState<StravaBackfillJobSummary | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function status() {
    try {
      const response = await fetch("/api/v1/providers/strava/sync-latest", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const body = await response.json();
      setJob(body.data.job);
      if (body.data.job?.status === "completed") onRefreshTraining();
      setError("");
    } catch { setError("Sync status is unavailable. Try again."); }
  }
  useEffect(() => {
    void fetch("/api/v1/providers/strava/status", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error();
      const body = await response.json();
      const isConnected = body.data.connection?.displayStatus === "connected";
      setConnected(isConnected);
      if (isConnected) void status();
    }).catch(() => { setConnected(false); setError("Strava connection status is unavailable."); });
  }, []);
  async function sync() {
    setBusy(true);
    try {
      const response = await fetch("/api/v1/providers/strava/sync-latest", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Sync could not be requested.");
      setJob(body.data.job);
      setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Sync could not be requested."); }
    finally { setBusy(false); }
  }
  return <section className="strava-import-notice" aria-label="Sync latest runs">
    <div><strong>Sync latest runs</strong><p>Check the last 48 hours of Strava activities, up to 10 activities.</p>
      {job && <div aria-live="polite"><strong>{backfillStatusLabel(job)}</strong><p>{job.status === "completed" ? "Recent check finished. Check Training for your run." : backfillStatusMessage(job).replace(" This status updates automatically.", "")}</p></div>}
      {error && <p role="alert">{error}</p>}
      {connected === false && <Link href="/dashboard/settings?section=connections">Open Strava settings</Link>}
    </div><div className="strava-import-notice-actions"><button className="button button-secondary" type="button" disabled={busy || connected !== true} onClick={() => void sync()}>{busy ? "Requesting…" : "Sync latest runs"}</button>{job && <button className="button button-secondary" type="button" onClick={() => void status()}>Check status</button>}</div>
  </section>;
}
