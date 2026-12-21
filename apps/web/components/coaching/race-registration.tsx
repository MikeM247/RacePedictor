"use client";
import { useRef, useState } from "react";
import { formatCoachingDate } from "../../lib/coaching-ui-state";
import { parseRaces, reminderDue, validRaceUrl, type Race } from "../../lib/race-registration";
import { useHomeData } from "../dashboard/home-data";
import "./race-registration.css";

export function RaceRegistration({ race, today }: { race: Race; today: string }) {
  const { registrations, revoke } = useHomeData();
  const [draft, setDraft] = useState<Race | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const edit = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const changed = draft && draft.revision !== race.revision;
  const due = reminderDue(race, today);
  const status = race.registered ? "Registered" : "Not registered";

  function closeEditor() {
    setDraft(null);
    setError("");
    requestAnimationFrame(() => edit.current?.focus());
  }

  async function save(next: Race) {
    if (busy.current) return;
    setNotice("");
    setError("");
    const url = next.url?.trim() || null;
    if (url && !validRaceUrl(url)) return setError("Enter a full http:// or https:// address without a username or password.");
    if (next.opensOn && next.opensOn > race.date) return setError("Registration must open on or before race day.");
    busy.current = true;
    setSaving(true);
    try {
      const { sessionId, planId, registered, revision, opensOn } = next;
      const response = await fetch("/api/v1/coaching/calendar/registrations", {
        method: "PUT", cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, planId, registered, revision, opensOn, url,
          remind: Boolean(next.remind && opensOn && !registered) }),
      });
      if (response.status === 401 || response.status === 403) return revoke();
      if (response.status === 409) {
        registrations.invalidate();
        setDraft(null);
        return setError("This race changed elsewhere. Check the latest details and try again.");
      }
      if (!response.ok) throw new Error();
      const list = parseRaces((await response.json()).data);
      const saved = list.find(item => item.sessionId === sessionId && item.planId === planId);
      if (!saved || saved.revision !== revision + 1) throw new Error();
      const current = registrations.snapshot().data;
      // Do not replace a newer update to a different race or a newer active plan.
      if (current?.some(item => item.planId === planId && item.sessionId === sessionId && item.revision === revision)) {
        registrations.accept(current.map(item => item.sessionId === sessionId ? saved : item));
      } else registrations.invalidate();
      window.dispatchEvent(new Event("registrations-changed"));
      setNotice(draft ? "Race details saved." : saved.registered ? "Marked registered." : "Marked not registered.");
      if (draft) closeEditor();
    } catch {
      setError("Could not confirm the save. Check your connection and try again.");
      registrations.invalidate();
    } finally { busy.current = false; setSaving(false); }
  }

  return <section className="race-entry" aria-label={`Registration for ${race.title}`}>
    <header><span className="eyebrow">Race registration</span><strong className="race-state" data-done={race.registered}>{status}</strong></header>
    <h3>{race.title}</h3>
    {draft ? <form noValidate onSubmit={event => { event.preventDefault(); void save(draft); }}>
      <label>Race link
        <input autoFocus type="url" maxLength={2048} placeholder="https://…" value={draft.url ?? ""}
          onChange={event => setDraft({ ...draft, url: event.target.value })} />
      </label>
      <label>Registration opens (optional)
        <input type="date" max={race.date} value={draft.opensOn ?? ""}
          onChange={event => setDraft({ ...draft, opensOn: event.target.value || null, remind: Boolean(event.target.value && draft.remind) })} />
      </label>
      {!draft.registered && <label className="race-remind">
        <input type="checkbox" checked={draft.remind} disabled={!draft.opensOn}
          onChange={event => setDraft({ ...draft, remind: event.target.checked })} />
        Remind me in Calendar from the opening date
      </label>}
      {changed && <p role="alert">This race changed elsewhere. Cancel and review the latest details.</p>}
      <div className="race-actions">
        <button className="button button-primary" disabled={saving || Boolean(changed)}>Save details</button>
        <button className="button button-secondary" type="button" disabled={saving} onClick={closeEditor}>Cancel</button>
      </div>
    </form> : <>
      {race.url ? <a className="race-url" href={race.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {race.url}<span className="sr-only"> (opens in a new tab)</span> ↗
      </a> : <p>No race link saved.</p>}
      {race.opensOn && !race.registered && <p>{race.opensOn > today ? "Registration opens" : "Opening date"} · {formatCoachingDate(race.opensOn, "UTC")}
        {race.remind && !due && race.date >= today && " · Calendar reminder on"}</p>}
      {due && <p className="race-due">Registration reminder · Check entries for this race.</p>}
      <div className="race-actions">
        <button className="button button-primary" type="button" disabled={saving}
          onClick={() => void save({ ...race, registered: !race.registered })}>
          {race.registered ? "Mark not registered" : "Mark registered"}
        </button>
        <button ref={edit} className="button button-secondary" type="button" disabled={saving}
          onClick={() => { setDraft(race); setNotice(""); setError(""); }}>Edit race details</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
    <span role="status" className="sr-only">{saving ? "Saving race details" : notice}</span>
  </section>;
}
