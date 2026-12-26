"use client";

import { useEffect, useRef, useState } from "react";
import { coachHistoryListSchema, type CoachArchiveSummary, type CoachConversationMessage } from "../../../../packages/core/src/contracts/coach-chat";

const mediaQuery = "(min-width: 1200px)";
const groups = ["Today", "Yesterday", "Previous 7 days", "Earlier"] as const;

function localDay(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000;
}

function groupFor(value: string, timezone: string) {
  const days = localDay(new Date(), timezone) - localDay(new Date(value), timezone);
  return groups[days <= 0 ? 0 : days === 1 ? 1 : days <= 7 ? 2 : 3];
}

function stamp(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-ZA", { timeZone: timezone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

function ChatIcon() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3.5 4.5h17v12h-11l-6 5z" /></svg>;
}

export function CoachChatSidebar({ actorId, ready, generation, messages, timezone, canStart, previous, onResume, onNew, onOpen }: {
  previous?: CoachConversationMessage; onResume: () => void;
  actorId: string | null; ready: boolean; generation: number; messages: CoachConversationMessage[]; timezone: string; canStart: boolean; onNew: () => void; onOpen: (archive: CoachArchiveSummary, trigger: HTMLButtonElement) => void;
}) {
  const [desktop, setDesktop] = useState(false);
  const [items, setItems] = useState<CoachArchiveSummary[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [failedBefore, setFailedBefore] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const requestEpoch = useRef(0);

  useEffect(() => {
    const media = window.matchMedia(mediaQuery);
    const change = () => setDesktop(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  async function load(before?: number) {
    const request = ++requestEpoch.current;
    setBusy(true); setError(false);
    try {
      const response = await fetch(`/api/v1/coaching/chat/history${before ? `?before=${before}` : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error("History unavailable");
      const data = coachHistoryListSchema.parse((await response.json()).data);
      if (request !== requestEpoch.current) return;
      setItems((current) => before ? [...current, ...data.items.filter((item) => !current.some((existing) => existing.id === item.id))] : data.items);
      setNextBefore(data.nextBefore);
    } catch {
      if (request === requestEpoch.current) { setError(true); setFailedBefore(before ?? null); }
    } finally { if (request === requestEpoch.current) setBusy(false); }
  }

  useEffect(() => {
    setItems([]); setNextBefore(null); setError(false); setBusy(false);
    if (desktop && actorId && ready) void load();
    return () => { requestEpoch.current += 1; };
  }, [desktop, actorId, ready, generation]);

  const firstQuestion = messages.find((item) => item.role === "user");
  const title = firstQuestion?.text.trim() || "Current conversation";
  const previousTitle = previous?.text.trim().replace(/\s+/gu, " ").slice(0, 80);
  const showPrevious = previous && (previousTitle + " " + stamp(previous.createdAt, timezone)).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const filtered = items.filter((item) => (item.title + " " + stamp(item.startedAt, timezone)).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <aside className="coach-chat-sidebar" aria-label="Chats">
    <header><h2>Chats</h2><p>ORBIT conversation history</p></header>
    <button className="coach-new-chat" type="button" disabled={!canStart} onClick={onNew} title="Save this discussion and start a new one"><span aria-hidden="true">＋</span> New chat</button>
    <label className="coach-history-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search loaded previous chats" placeholder="Search previous chats" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    <div className="coach-history-sidebar-scroll" tabIndex={0} aria-label="Conversation history">
      <h3>Current chat</h3>
      <div className="coach-sidebar-row coach-sidebar-row--current" aria-current="true"><ChatIcon /><div><strong title={title}>{title}</strong><time dateTime={firstQuestion?.createdAt}>{firstQuestion ? stamp(firstQuestion.createdAt, timezone) : "New discussion"}</time></div></div>
      {groups.map((group) => {
        const entries = filtered.filter((item) => groupFor(item.startedAt, timezone) === group);
        const recent = showPrevious && previous && groupFor(previous.createdAt, timezone) === group;
        return entries.length || recent ? <section key={group}><h3>{group}</h3><ul>
          {recent && previous ? <li><button type="button" className="coach-sidebar-row" disabled={!canStart} onClick={onResume}><ChatIcon /><span><strong title={previousTitle}>{previousTitle}</strong><time dateTime={previous.createdAt}>{stamp(previous.createdAt, timezone)}</time></span></button></li> : null}{entries.map((archive) => <li key={archive.id}><button className="coach-sidebar-row" type="button" onClick={(event) => onOpen(archive, event.currentTarget)}><ChatIcon /><span><strong title={archive.title}>{archive.title}</strong><time dateTime={archive.startedAt}>{stamp(archive.startedAt, timezone)}</time></span></button></li>)}</ul></section> : null;
      })}
      {busy ? <p role="status">Loading saved chats…</p> : null}
      {!busy && !error && ready && !previous && !items.length ? <p>No previous chats yet.</p> : null}
      {!busy && !error && (previous || items.length > 0) && !showPrevious && !filtered.length ? <p>No matches in loaded chats.</p> : null}
      {error ? <div role="alert"><p>Saved chats could not be loaded.</p><button className="coach-sidebar-secondary" type="button" onClick={() => void load(failedBefore ?? undefined)}>Retry</button></div> : null}
      {nextBefore && !error ? <button className="coach-sidebar-secondary" type="button" disabled={busy} onClick={() => void load(nextBefore)}>Load more chats</button> : null}
    </div>
    <footer>Saved conversations · Read only{search.trim() && nextBefore ? " · Load more to search older chats" : ""}</footer>
  </aside>;
}
