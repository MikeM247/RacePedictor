"use client";
import { useRef, useState } from "react";
import { formatCoachingDate } from "../../lib/coaching-ui-state";
import { parseRaces, reminderDue, validRaceName, validRaceUrl, type Race } from "../../lib/race-registration";
import { useHomeData } from "../dashboard/home-data";
import "./race-registration.css";

export function raceStatusLabel(registered: boolean) {
  return registered ? "Registered" : "Planned race";
}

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

  function startEditor() {
    setDraft({ ...race, organised: true, raceName: race.raceName ?? (race.organised ? race.title : "") });
    setError("");
    setNotice("");
  }

  function closeEditor() {
    setDraft(null);
    setError("");
    requestAnimationFrame(() => edit.current?.focus());
  }

  async function save(next: Race) {
    if (busy.current) return;
    setNotice("");
    setError("");
    const { organised, paid } = next;
    const raceName = next.raceName?.trim() ?? null;
    if (draft && (!raceName || !validRaceName(raceName))) return setError("Enter a race name of up to 120 characters.");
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
        body: JSON.stringify({ sessionId, planId, organised, raceName, paid, registered, revision, opensOn, url,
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
      const previous = current?.find(item => item.sessionId === sessionId);
      if (current && current.every(item => item.planId === planId) && (previous?.revision ?? 0) === revision) {
        registrations.accept(previous ? current.map(item => item.sessionId === sessionId ? saved : item) : [...current, saved]);
      } else registrations.invalidate();
      window.dispatchEvent(new Event("registrations-changed"));
      setNotice(!saved.organised ? "Race label removed. Saved details kept." : draft ? "Race details saved."
        : saved.paid !== race.paid ? saved.paid ? "Marked paid." : "Marked not paid."
        : saved.registered ? "Marked registered." : "Marked not registered.");
      if (draft || !saved.organised) closeEditor();
    } catch {
      setError("Could not confirm the save. Check your connection and try again.");
      registrations.invalidate();
    } finally { busy.current = false; setSaving(false); }
  }

  const name = race.raceName ?? race.title;
  const inactive = !draft && !race.organised;
  return <section className={inactive ? "race-option" : "race-entry"} aria-label={`Race details for ${race.title}`}>
    {inactive ? <>
      <span>{race.title}</span>
      <button type="button" className="button button-secondary" ref={edit} onClick={startEditor}>
        {race.revision ? "Restore organised race" : "Mark as organised race"}
      </button>
    </> : draft ? <form noValidate onSubmit={event => { event.preventDefault(); void save(draft); }}>
      <span className="eyebrow">Organised race</span>
      <p>Linked to {race.title}. Your planned workout stays unchanged.</p>
      <label>Race name
        <input autoFocus required type="text" maxLength={120} placeholder="e.g. Riverside 10K" value={draft.raceName ?? ""}
          onChange={event => setDraft({ ...draft, raceName: event.target.value })} />
      </label>
      <label>Race link (optional)
        <input type="url" maxLength={2048} placeholder="https://…" value={draft.url ?? ""}
          onChange={event => setDraft({ ...draft, url: event.target.value })} />
      </label>
      <div className="race-checks">
        <label className="race-remind">
          <input type="checkbox" checked={draft.registered}
            onChange={event => setDraft({ ...draft, registered: event.target.checked })} />
          Registered
        </label>
        <label className="race-remind">
          <input type="checkbox" checked={draft.paid}
            onChange={event => setDraft({ ...draft, paid: event.target.checked })} />
          Paid
        </label>
      </div>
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
      <span className="eyebrow">Organised race</span>
      <h3>{name}</h3>
      {name !== race.title && <p className="race-original">Planned run · {race.title}</p>}
      <header>
        <strong className="race-state" data-done={race.registered}>
          {race.registered && <span aria-hidden="true">✓ </span>}{raceStatusLabel(race.registered)}
        </strong>
        <strong className="race-state" data-done={race.paid}>{race.paid ? "Paid" : "Not paid"}</strong>
      </header>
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
        <button className="button button-secondary" type="button" disabled={saving}
          onClick={() => void save({ ...race, paid: !race.paid })}>
          {race.paid ? "Mark not paid" : "Mark paid"}
        </button>
        <button ref={edit} className="button button-secondary" type="button" disabled={saving}
          onClick={startEditor}>Edit race details</button>
      </div>
      <details className="race-remove">
        <summary>Remove race label</summary>
        <p>This hides the race and pauses reminders. You can restore the saved details on this run.</p>
        <button type="button" className="button button-secondary" disabled={saving}
          onClick={() => void save({ ...race, organised: false })}>Keep as training run</button>
      </details>
    </>}
    {error && <p role="alert">{error}</p>}
    <span role="status" className="sr-only">{saving ? "Saving race details" : notice}</span>
  </section>;
}
