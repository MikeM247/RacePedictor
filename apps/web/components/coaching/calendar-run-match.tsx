"use client";

import { useState } from "react";
import { formatSessionTarget, type CalendarSessionView } from "../../lib/coaching-ui-state";
import { useHomeData } from "../dashboard/home-data";

export function CalendarRunMatch({ planId, sessions, activityId }: {
  planId: string; sessions: CalendarSessionView[]; activityId: string;
}) {
  const { scope } = useHomeData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = sessions.find(s => s.completion?.activityId === activityId);
  const choices = sessions.filter(s => s.kind === "run" && s.status === "upcoming" && !s.completion);
  if (!scope || (!current && !choices.length)) return null;

  async function change(session: CalendarSessionView) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/run-check-ins", {
        method: "PUT", cache: "no-store", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json", "X-Run-Scope": encodeURIComponent(scope) },
        body: JSON.stringify(session.completion
          ? { action: "unlink", activityId, matchId: session.completion.id }
          : { action: "link", activityId, match: {
              planId, sessionId: session.id, revision: session.revision, date: session.effectiveDate,
            } }),
      });
      if (!response.ok || !(await response.json()).data?.updated) throw new Error();
    } catch {
      setError("Couldn’t confirm this change. Check the workout and try again.");
    } finally {
      window.dispatchEvent(new Event("run-match-changed"));
      setBusy(false);
    }
  }

  return <div className="calendar-run-match">
    {current ? <>
      <p><strong>✓ Completed · {current.title}</strong></p>
      <button className="text-link" type="button" disabled={busy} onClick={() => void change(current)}>Undo match</button>
    </> : <details>
      <summary>Match to a planned workout</summary>
      {choices.map(s => <button className="button button-secondary" type="button" key={s.id}
        disabled={busy} onClick={() => void change(s)}>
        Confirm {s.title} · {s.startTime ? s.startTime + " · " : ""}{formatSessionTarget(s)}
      </button>)}
    </details>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
