"use client";
import { useEffect, useState } from "react";
import { datedBrief, type Review } from "../../../../packages/core/src/contracts/coaching-memory.ts";
import { NativeModal } from "./native-modal";
import styles from "./memory-review.module.css";
const url = "/api/v1/coaching/memory";
export function MemoryReview({
  onClose,
  onSaved,
  returnFocusRef,
}: {
  onClose: () => void;
  onSaved: () => void;
  returnFocusRef: { readonly current: HTMLElement | null };
}) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<"session" | "plan">("session");
  const [guidance, setGuidance] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    fetch(url, { signal: abort.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: Review = (await r.json()).data;
        setReview(data);
        if (data.suggestion && !data.brief.decisions.some((d) => d.sessionId === data.target)) {
          setGuidance(data.suggestion);
          setReason("The last run felt " + data.brief.recent[0].rpe + "/10, harder than expected.");
        }
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("Could not load your latest evidence. Close and reopen to retry.");
      });
    return () => abort.abort();
  }, []);
  const b = review?.brief;
  const next = b?.upcoming.find((s) => s.id === review?.target);
  const activity = b?.recent[0];
  const previous = b?.decisions.find(
    (d) => d.kind === kind && d.sessionId === (kind === "session" ? next?.id : null),
  );
  const scope =
    kind === "session" ? next?.date + " • " + next?.id : "Current plan through " + b?.plan?.endsOn;
  async function save() {
    if (!review || busy || !confirm) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approve: true,
          basis: review.basis,
          kind,
          guidance,
          reason,
          supersedesId: previous?.id ?? null,
        }),
      });
      if (!res.ok) throw Error();
      setReview((await res.json()).data);
      setGuidance("");
      setReason("");
      setConfirm(false);
      setStatus("Approved and saved. Your training plan is unchanged.");
      onSaved();
    } catch {
      setError(
        "Approval could not be confirmed. Reopen coaching memory and check the evidence before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <NativeModal
      open
      titleId="memory-heading"
      busy={busy}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      className={styles.modal}
    >
      <div className={styles.body}>
        <header>
          <h2 id="memory-heading">Coaching memory</h2>
          <button type="button" disabled={busy} onClick={onClose}>
            Close
          </button>
        </header>
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
        {!b && !error && <p role="status">Checking your plan and recent runs…</p>}
        {b && review && (
          <>
            <p>
              {b.plan ? "Plan " + b.plan.id + " · v" + b.plan.version : "No current plan"} · {b.localDate}
            </p>
            <p>
              Activity sync {b.freshness.status} · {b.freshness.lastSync ?? "No confirmed sync"}
            </p>
            {b.freshness.status !== "recent" && (
              <strong>Check for missing runs before using this guidance.</strong>
            )}
            {activity && (
              <p>
                <a href={"/dashboard/activities?activityId=" + encodeURIComponent(activity.id)}>
                  Run on {activity.date}
                </a>{" "}
                · {activity.rpe ?? "—"}/10 ·{" "}
                {activity.expectation?.replaceAll("_", " ") ?? "no expectation recorded"} · reflection{" "}
                {activity.reflectionRevision ?? "unavailable"}
              </p>
            )}
            <h3>Approved for this plan</h3>
            {!b.decisions.length && <p>No applicable decisions.</p>}
            {b.decisions.map((d) => (
              <article key={d.id}>
                <strong>{d.guidance}</strong>
                <p>{d.reason}</p>
                <small>
                  {d.sessionId ?? "Plan preference"} · through {d.throughDate} · approved {d.approvedAt} ·{" "}
                  {d.activityId} r{d.activityRevision} · reflection {d.reflectionRevision}
                </small>
              </article>
            ))}
            <details>
              <summary>Private dated brief for Dot</summary>
              <p>Review before copying. Only share in your private conversation.</p>
              <textarea
                aria-label="Private coaching brief"
                rows={8}
                readOnly
                value={datedBrief(review)}
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
            {b.plan && b.localDate <= b.plan.endsOn && activity?.reflectionRevision != null ? (
              <>
                <h3>{confirm ? "Review before approval" : "Draft · not saved"}</h3>
                <p>
                  Approval shares this guidance and reason with ORBIT and authorised coaching clients. It does
                  not edit workouts.
                </p>
                {!confirm ? (
                  <>
                    <label>
                      Applies to
                      <select
                        value={kind}
                        onChange={(e) => {
                          setKind(e.target.value as "session" | "plan");
                          setGuidance("");
                          setReason("");
                          setStatus("");
                        }}
                      >
                        <option value="session">
                          {next ? "Next easy run · " + next.date : "No upcoming easy run"}
                        </option>
                        <option value="plan">Preference through {b.plan.endsOn}</option>
                      </select>
                    </label>
                    <label>
                      Guidance
                      <textarea
                        maxLength={300}
                        rows={3}
                        value={guidance}
                        onChange={(e) => setGuidance(e.target.value)}
                      />
                    </label>
                    <label>
                      Reason
                      <textarea
                        maxLength={300}
                        rows={2}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <button
                      className={styles.primary}
                      type="button"
                      disabled={
                        guidance.trim().length < 3 ||
                        reason.trim().length < 3 ||
                        (kind === "session" && !next)
                      }
                      onClick={() => {
                        setConfirm(true);
                        setStatus("");
                      }}
                    >
                      Review draft
                    </button>
                  </>
                ) : (
                  <>
                    <article>
                      <strong>{scope}</strong>
                      <p>{guidance}</p>
                      <p>{reason}</p>
                      <small>
                        Evidence · {activity.id} r{activity.revision} · reflection{" "}
                        {activity.reflectionRevision}
                      </small>
                    </article>
                    {previous && <p>This replaces the approved guidance “{previous.guidance}”.</p>}
                    <button type="button" disabled={busy} onClick={() => setConfirm(false)}>
                      Edit draft
                    </button>
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={busy}
                      onClick={() => void save()}
                    >
                      {busy ? "Saving…" : "Approve coaching memory"}
                    </button>
                  </>
                )}
              </>
            ) : (
              <p>A current plan and a reflection on your latest run are required to approve guidance.</p>
            )}
          </>
        )}
      </div>
    </NativeModal>
  );
}
