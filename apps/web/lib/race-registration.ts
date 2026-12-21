// Shared by the editor, the authenticated API, and the isolated fixture server.
export type Registration = {
  organised: boolean;
  raceName: string | null;
  paid: boolean;
  registered: boolean;
  url: string | null;
  opensOn: string | null;
  remind: boolean;
  revision: number;
};
export type Race = Registration & {
  planId: string;
  sessionId: string;
  title: string;
  date: string;
  prescribedDate: string;
};
export type RegistrationInput = Registration & Pick<Race, "planId" | "sessionId">;
export const emptyRegistration: Registration = {
  organised: true, raceName: null, paid: false, registered: false, url: null, opensOn: null, remind: false, revision: 0,
};

export function validRaceUrl(value: string) {
  if (!/^https?:\/\/[^/]/i.test(value) || value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const u = new URL(value);
    return Boolean(u.hostname && !u.username && !u.password);
  } catch { return false; }
}

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === date;
}

export function validRaceName(value: string) {
  return value.length > 0 && value.length <= 120 && value === value.trim() &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
}

export function registrationInput(value: unknown): RegistrationInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as RegistrationInput;
  if (Object.keys(v).length !== 10 ||
    typeof v.organised !== "boolean" || typeof v.paid !== "boolean" ||
    (v.raceName !== null && (typeof v.raceName !== "string" || !validRaceName(v.raceName))) ||
    typeof v.planId !== "string" || !v.planId || typeof v.sessionId !== "string" || !v.sessionId ||
    typeof v.registered !== "boolean" || typeof v.remind !== "boolean" ||
    !Number.isSafeInteger(v.revision) || v.revision < 0 || v.revision >= 2147483647 ||
    (v.url !== null && (typeof v.url !== "string" || !validRaceUrl(v.url))) ||
    (v.opensOn !== null && (typeof v.opensOn !== "string" || !validDate(v.opensOn))) ||
    (v.remind && (v.registered || !v.opensOn))) return null;
  return v;
}

export function parseRaces(value: unknown): Race[] {
  if (!Array.isArray(value)) throw new Error("Registrations unavailable");
  return value.map((race: Race) => {
    const { title, date, prescribedDate, ...input } = race;
    if (!registrationInput(input) || !validDate(date) || !validDate(prescribedDate) || typeof title !== "string")
      throw new Error("Invalid race");
    return race;
  });
}

export function reminderDue(race: Race, today: string) {
  return race.organised && race.remind && !race.registered && race.opensOn !== null && race.opensOn <= today && today <= race.date;
}

type Run = { id: string; kind: string; scheduledDate: string; title: string; distanceMeters?: number };
type Target = { targetDate: string; distanceMeters: number; eventName?: string };

// The immutable prescribed workout is the anchor, even if its effective date changes.
// Match explicit race titles or a single unambiguous milestone run, never a pace drill.
export function raceWorkouts(workouts: Run[], targets: Target[]) {
  const runs = workouts.filter(w => w.kind === "run" &&
    !/\b(?:pace|practice|rehearsal|simulation|recovery|intervals?|taper|training|shakeout|warm.?up|cool.?down)\b/i.test(w.title));
  const result = new Set(runs.filter(w => /\b(?:race(?: day)?|marathon|ultramarathon|parkrun)\b/i.test(w.title)
    && !/\b(?:pre|post)[ -]?(?:race|marathon)\b/i.test(w.title)));
  for (const target of targets) {
    const candidates = runs.filter(w => w.scheduledDate === target.targetDate);
    const named = candidates.filter(w => target.eventName && w.title.toLowerCase().includes(target.eventName.toLowerCase()));
    const matches = named.length ? named : candidates.filter(w => w.distanceMeters && Math.abs(w.distanceMeters - target.distanceMeters) <= 100);
    if (matches.length === 1) result.add(matches[0]);
  }
  return [...result];
}
