"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DashboardNavigation } from "../dashboard/dashboard-navigation";
import "./external-coach-review.css";

type Session = { id: string; title: string; effectiveDate: string; status: string; revision: number; kind: string; durationMinutes: number; distanceMeters?: number; intensityRpe?: number; purpose: string; prescription: string };
type Proposal = { id: string; sessionId: string; operation: string; reason: string; beforeValues: { session: Session }; afterValues: { session: Session }; warnings: string[]; status: string; expiresAt: string; amendmentRevision?: number };
const dataOf = (value: any) => value?.data ?? value;
function dateLabel(value: string) { return new Intl.DateTimeFormat("en-ZA", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(value + "T12:00:00Z")); }

export function ExternalCoachReview() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [plan, setPlan] = useState<{ id: string; version: number; revision: number; startsOn?: string; endsOn?: string } | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState("Loading the current owner-scoped coaching context…");
  const [lastOutcome, setLastOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const proposalKey = useRef<string | null>(null);
  const selected = sessions.find(s => s.id === sessionId);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [contextResponse, proposalResponse] = await Promise.all([
        fetch("/api/v1/external-coach/context", { cache: "no-store" }),
        fetch("/api/v1/external-coach/proposals", { cache: "no-store" }),
      ]);
      if (!contextResponse.ok || !proposalResponse.ok) throw new Error("Context unavailable");
      const context = dataOf(await contextResponse.json());
      const list = dataOf(await proposalResponse.json());
      setPlan(context.plan);
      setProposals(list.proposals ?? []);
      if (!context.plan) { setStatus("No active plan is available."); return; }
      const start = context.context.localDate < context.plan.startsOn ? context.plan.startsOn : context.context.localDate;
      if (start > context.plan.endsOn) { setSessions([]); setStatus("The active plan has no upcoming sessions in its date range."); return; }
      const last = new Date(start + "T12:00:00Z"); last.setUTCDate(last.getUTCDate() + 30);
      const to = last.toISOString().slice(0, 10) < context.plan.endsOn ? last.toISOString().slice(0, 10) : context.plan.endsOn;
      const calendarResponse = await fetch("/api/v1/external-coach/calendar?from=" + start + "&to=" + to, { cache: "no-store" });
      if (!calendarResponse.ok) throw new Error("Calendar unavailable");
      const calendar = dataOf(await calendarResponse.json());
      const upcoming = (calendar.sessions ?? []).filter((s: Session) => s.status === "upcoming" && s.kind !== "rest" && s.effectiveDate > start);
      setSessions(upcoming);
      setSessionId(current => upcoming.some((s: Session) => s.id === current) ? current : upcoming[0]?.id ?? "");
      setStatus("Context read from your signed-in RacePredictor owner session. A verified Dot client is not connected.");
    } catch {
      setFailed(true);
      setStatus("Could not read owner-scoped context. Sign in to RacePredictor and retry.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!selected) { setTargetDate(""); return; }
    const next = new Date(selected.effectiveDate + "T12:00:00Z"); next.setUTCDate(next.getUTCDate() + 1);
    setTargetDate(next.toISOString().slice(0, 10));
  }, [selected?.id, selected?.effectiveDate]);
  const pending = useMemo(() => proposals.filter(p => p.status === "pending"), [proposals]);
  async function propose() {
    if (!selected || !plan || !targetDate || !reason.trim()) return;
    const idempotencyKey = proposalKey.current ?? crypto.randomUUID();
    proposalKey.current = idempotencyKey;
    setBusy(true); setStatus("Checking the current effective session and preparing a preview…");
    try {
      const response = await fetch("/api/v1/external-coach/proposals", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: plan.id, planVersion: plan.version, sessionId: selected.id,
          planRevision: plan.revision, idempotencyKey, edit: { operation: "reschedule", expectedRevision: selected.revision, reason, date: targetDate } }),
      });
      const result = dataOf(await response.json());
      if (!response.ok) { proposalKey.current = null; throw new Error(result?.error?.message ?? "Proposal failed"); }
      proposalKey.current = null;
      setProposals(rows => [result, ...rows.filter(row => row.id !== result.id)]);
      setStatus("Proposal saved. The planned session is unchanged until you approve it.");
    } catch (error) {
      setStatus(error instanceof TypeError && proposalKey.current
        ? "The response was interrupted. Retry to check the same proposal without creating a duplicate."
        : error instanceof Error ? error.message : "Proposal failed.");
    }
    finally { setBusy(false); }
  }
  async function decide(proposal: Proposal, decision: "approve" | "reject") {
    setBusy(true); setStatus(decision === "approve" ? "Applying the reviewed proposal…" : "Rejecting the proposal…");
    try {
      const response = await fetch("/api/v1/external-coach/proposals/" + encodeURIComponent(proposal.id) + "/decision", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }),
      });
      const result = dataOf(await response.json());
      if (!response.ok) throw new Error(result?.error?.message ?? "Review failed");
      const finalDecision = result?.proposal?.status;
      const finalSession = result?.session ?? proposal.afterValues.session;
      window.dispatchEvent(new Event("plan-changed"));
      await load();
      if (finalDecision === "approved") {
        const message = `${finalSession.title} is now scheduled for ${dateLabel(finalSession.effectiveDate)}. Home and Calendar have been refreshed.`;
        setLastOutcome(message);
        setStatus("Approved. The saved proposal was applied.");
      } else if (finalDecision === "rejected") {
        setLastOutcome("Rejected. The planned workout is unchanged.");
        setStatus("Rejected. The planned workout is unchanged.");
      } else setStatus("The proposal status was refreshed.");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Review failed."); }
    finally { setBusy(false); }
  }

  return <div className="dashboard-layout external-coach-layout">
    <DashboardNavigation activePage="coach" />
    <main id="dashboard-main-content" className="dashboard-main external-coach-main">
      <header className="external-coach-heading">
        <p className="eyebrow">Owner approval · single-session change</p>
        <h1>Review a coaching proposal</h1>
        <p>This review uses your current plan, Calendar and approved ORBIT memory.</p>
        <Link href="/dashboard/coach">Back to Coach</Link>
      </header>
      <p className="external-coach-notice" role="status">{status}</p>
      {lastOutcome ? <p className="external-coach-outcome" role="status">{lastOutcome}</p> : null}
      {failed ? <button type="button" onClick={() => void load()}>Retry context read</button> : null}
      <section className="external-coach-card" aria-labelledby="voice-request-title">
        <p className="eyebrow">Example voice request</p>
        <h2 id="voice-request-title">“Move the Thursday session to Friday.”</h2>
        <p>Choose the exact session below. This form creates a proposal only.</p>
        <label>Upcoming session
          <select value={sessionId} onChange={event => { proposalKey.current = null; setSessionId(event.target.value); }} disabled={busy || !sessions.length}>
            {sessions.map(session => <option key={session.id} value={session.id}>{dateLabel(session.effectiveDate)} · {session.title} · {session.durationMinutes} min</option>)}
          </select>
        </label>
        <label>Proposed date<input type="date" value={targetDate} min={selected ? (() => { const next = new Date(selected.effectiveDate + "T12:00:00Z"); next.setUTCDate(next.getUTCDate() + 1); return next.toISOString().slice(0, 10); })() : undefined} max={plan?.endsOn} onChange={event => { proposalKey.current = null; setTargetDate(event.target.value); }} disabled={busy || !selected} /></label>
        {selected ? <div className="external-coach-before-after">
          <article><h3>Before</h3><strong>{selected.title}</strong><p>{dateLabel(selected.effectiveDate)} · {selected.durationMinutes} min · {selected.distanceMeters ? (selected.distanceMeters / 1000).toFixed(2) + " km" : "distance not set"}</p><p>{selected.prescription}</p></article>
          <article><h3>Proposed after</h3><strong>{selected.title}</strong><p>{targetDate ? dateLabel(targetDate) : "Choose a date"} · same prescribed workout</p><p>{selected.prescription}</p></article>
        </div> : <p>No upcoming session is available to propose.</p>}
        <label>Reason<textarea value={reason} placeholder="Explain why this session should change." maxLength={500} rows={3} onChange={event => { proposalKey.current = null; setReason(event.target.value); }} /></label>
        <p>Nothing changes until the signed-in owner reviews and approves the exact proposal. It expires after 30 minutes.</p>
        <button type="button" disabled={busy || !selected || !targetDate || !reason.trim()} onClick={() => void propose()}>{busy ? "Working…" : "Create proposal"}</button>
      </section>
      <section className="external-coach-card" aria-labelledby="pending-title">
        <h2 id="pending-title">Proposals</h2>
        {!pending.length ? <p>No pending proposals.</p> : pending.map(proposal => <article className="external-coach-proposal" key={proposal.id}>
          <p className="eyebrow">Pending · expires {new Date(proposal.expiresAt).toLocaleTimeString()}</p>
          <h3>{proposal.beforeValues.session.title}</h3>
          <div className="external-coach-before-after"><p><strong>Before</strong><br />{dateLabel(proposal.beforeValues.session.effectiveDate)}</p><p><strong>After</strong><br />{dateLabel(proposal.afterValues.session.effectiveDate)}</p></div>
          <p>{proposal.reason}</p>
          {proposal.warnings.map(warning => <p className="external-coach-warning" key={warning}>{warning}</p>)}
          <div className="external-coach-actions">
            <button type="button" disabled={busy} onClick={() => void decide(proposal, "approve")}>Approve exact change</button>
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => void decide(proposal, "reject")}>Reject</button>
          </div>
        </article>)}
      </section>
    </main>
  </div>;
}
