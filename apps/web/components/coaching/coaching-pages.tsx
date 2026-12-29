"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ActivityDetail } from "../../../../packages/core/src/contracts/activity";
import { ActivityApiError, readActivityDetailResponse } from "../../lib/activities-api-client";
import { ActivityRecordContent, ActivitiesShell } from "../activities/activities-shell";
import { calendarItemHref, calendarRecordId, coachItemHref, validCalendarDate } from "../../lib/calendar-item-link";
import { SyncLatest } from "../activities/sync-latest";
import { TrainingTools } from "../dashboard/training-tools";
import { useHomeData, useHomeResource } from "../dashboard/home-data";
import type { CalendarSnapshot } from "../../lib/calendar-cache";
import { DashboardNavigation } from "../dashboard/dashboard-navigation";
import { useDashboardFeatures } from "../dashboard/dashboard-feature-context";
import {
  canAmendFutureSession,
  canRecordPastSessionSkip,
  calendarMonthRange,
  calendarActivitiesReadStatus,
  changeHistoryLabel,
  externalAutomationStatusLabel,
  formatAdjustmentCue,
  formatApiErrorDetails,
  formatCoachingDate,
  formatSessionTarget,
  handoffStatusLabel,
  localDateInTimezone,
  normalizeCalendarActivities,
  normalizeCalendarSessions,
  normalizeReminderExternalStatus,
  outOfPlanRangeWarning,
  sameDayConflictWarning,
  type CalendarSessionView,
  type CalendarActivityView,
  type ReminderExternalStatus,
} from "../../lib/coaching-ui-state";
import "../dashboard/dashboard.css";
import "../activities/activities.css";
import "./coaching-ui.css";
import { ActivePlanOverview } from "./active-plan-overview";
import { DailyWellbeingHistory } from "./daily-wellbeing-history";
import { CalendarRunMatch } from "./calendar-run-match";
import { RaceRegistration, raceStatusLabel } from "./race-registration";
import { emptyRegistration, reminderDue } from "../../lib/race-registration";
import { CalendarDaySummary } from "./calendar-day-summary";
import { calendarDayRecords, compactCalendarMetric } from "../../lib/calendar-display";
import { periodProgress, calculateCalendarTotals } from "../../lib/calendar-totals";
import { useModalKeyboard } from "./use-modal-keyboard";
import { acquireBodyScrollLock } from "../../lib/body-scroll-lock";
import {
  calendarRouteDataSchema,
  activePlanApiResponseSchema,
  currentContextApiResponseSchema,
  latestProposalApiResponseSchema,
  planHistoryApiResponseSchema,
  planActivationApiResponseSchema,
  proposalDecisionApiResponseSchema,
  proposalImportApiResponseSchema,
  contextPublishApiResponseSchema,
  reminderPreferencesApiResponseSchema,
} from "../../../../packages/core/src/contracts/coaching";
import { isActionableProposal, isDocumentedActivePlanAbsence, isPrivacyReadFailure, restorationValues, shouldApplyRead } from "../../lib/plan-workflow-state";
import {
  activationRequestBody,
  canSubmitConfirmation,
  conflictMessage,
  decisionRequestBody,
  isPlanConflict,
  uncertainMessage,
  type PlanConfirmation,
  type PlanConfirmationKind,
  type PlanConfirmationSnapshot,
} from "../../lib/plan-confirmation-state";
import { importUploadResponseSchema, type ImportUploadResponse } from "../../../../packages/core/src/contracts/imports";
import { canStartImport, fileImportPresentation } from "../../lib/import-ui-state";
import { createRecoveryContext, dataQualityHref, readRecoveryContext, recoveryReturnHref, safeRecoveryPath } from "../../lib/recovery-context";
import { DashboardAppearanceSettings } from "../dashboard/dashboard-appearance-settings";
import { MilestoneSettings } from "../dashboard/milestone-settings";
import { MilestonePlanHandoff } from "../dashboard/milestone-plan-update";
import { externalTaskReference, hasUnsavedReminderChanges, reminderStage, settingsReadError, shouldRecoverBeforeRetry, type ReminderDraft, type SettingsReadState } from "../../lib/settings-workflow-state";

type Page = "plan" | "calendar" | "data-quality" | "settings";
type JsonRecord = Record<string, unknown>;
type RequestState = "idle" | "loading" | "success" | "error";
type PlanWorkflowStage = "setup" | "continue" | "import" | "review";
type CalendarDetail =
  | { kind: "session"; id: string; date: string }
  | { kind: "activity"; id: string; date: string }
  | { kind: "day"; date: string };
type ActivityDetailState = { status: "loading" | "success" | "error"; activity?: ActivityDetail; error?: string };
const timezoneDefault = "Africa/Johannesburg";
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" ? value as JsonRecord : {};
}

function unwrap(value: unknown): JsonRecord {
  const record = asRecord(value);
  return record.data && typeof record.data === "object" ? asRecord(record.data) : record;
}

function coachingContentVersion(plan: JsonRecord | null): string | null {
  if (!plan) return null;
  const approval = asRecord(plan.approval);
  const candidates = [plan.contentVersion, approval.summary, approval.rationale, approval.goalRationale, plan.id];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const labelled = candidate.match(/\b(?:coaching\s+)?(?:plan\s+)?version\s+v?(\d+\.\d+(?:\.\d+)?)\b/iu);
    if (labelled) return labelled[1];
    const artifact = candidate.match(/@(\d+\.\d+(?:\.\d+)?)\b/u);
    if (artifact) return artifact[1];
  }
  return null;
}

function coachingPlanLabel(plan: JsonRecord | null) {
  const contentVersion = coachingContentVersion(plan);
  return contentVersion ? `Coaching version ${contentVersion}` : `Approved record ${String(plan?.version ?? 1)}`;
}

async function apiRequest(url: string, init?: RequestInit): Promise<JsonRecord> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = asRecord(asRecord(body).error);
    const message = typeof error.message === "string" ? error.message : "The request could not be completed.";
    const details = formatApiErrorDetails(error.details);
    const requestError = new Error(details.length > 0 ? `${message}: ${details.join("; ")}` : message) as Error & { code?: string; status?: number };
    requestError.code = typeof error.code === "string" ? error.code : undefined;
    requestError.status = response.status;
    throw requestError;
  }
  return unwrap(body);
}

function CoachShell({ page, title, subtitle, meta, children }: {
  page: Page;
  title: string;
  subtitle: string;
  meta?: string;
  children: ReactNode;
}) {
  const titleId = `${page}-page-title`;
  return (
    <div className={`dashboard-layout coaching-layout coaching-layout--${page}`}>
      <DashboardNavigation activePage={page} />
      <main id="dashboard-main-content" className="dashboard-main" tabIndex={-1} aria-labelledby={titleId}>
        <header className="dashboard-toolbar coaching-toolbar">
          <div><p className="eyebrow">Training workspace</p><h1 id={titleId}>{title}</h1><p>{subtitle}</p></div>
          {meta ? <span className="toolbar-context">{meta}</span> : null}
        </header>
        <CoachReturnBanner />
        <section className={`coaching-content coaching-content--${page}`}>{children}</section>
      </main>
    </div>
  );
}

function CoachReturnBanner() {
  const [recovery, setRecovery] = useState<ReturnType<typeof readRecoveryContext>>(null);
  useEffect(() => {
    const context = readRecoveryContext(new URLSearchParams(window.location.search).get("recovery"));
    if (context?.kind === "coach" || context?.kind === "home") setRecovery(context);
  }, []);
  if (!recovery) return null;
  return <div className="coach-return-banner"><span>{recovery.kind === "home" ? "You opened this from Home." : "You opened this from your Coach conversation."}</span><Link className="button button-secondary" prefetch={recovery.kind === "home" ? true : null} href={recoveryReturnHref(recovery, recovery.kind === "home" ? "/dashboard" : "/dashboard/coach")}>{recovery.kind === "home" ? "Return to Home" : "Return to Coach"}</Link></div>;
}

async function planApiRequest<T extends JsonRecord>(url: string, schema: { safeParse(value: unknown): { success: true; data: { data: T } } | { success: false } }, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = asRecord(asRecord(body).error);
    const message = typeof error.message === "string" ? error.message : "The request could not be completed.";
    const details = formatApiErrorDetails(error.details);
    const requestError = new Error(details.length > 0 ? `${message}: ${details.join("; ")}` : message) as Error & { code?: string; status?: number };
    requestError.code = typeof error.code === "string" ? error.code : undefined;
    requestError.status = response.status;
    throw requestError;
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const error = new Error("Plan data was received in an unsupported format. Retry this read; no empty plan state was assumed.") as Error & { code?: string; status?: number };
    error.code = "MALFORMED_RESPONSE";
    error.status = response.status;
    throw error;
  }
  return parsed.data.data;
}

function StatusLine({ state, message }: { state: RequestState; message?: string }) {
  if (state === "idle" && !message) return null;
  return <p className={`coach-status coach-status--${state}`} role={state === "error" ? "alert" : "status"} aria-live="polite">
    {message ?? (state === "loading" ? "Working…" : state === "success" ? "Saved." : "Something went wrong.")}
  </p>;
}

export function DataQualityPage() {
  const [returnTo, setReturnTo] = useState("/dashboard/calendar?view=history");
  const [source, setSource] = useState<"file" | "strava">("file");
  const [file, setFile] = useState<File | null>(null);
  const [fileState, setFileState] = useState<RequestState>("idle");
  const [fileMessage, setFileMessage] = useState<string>();
  const [fileResult, setFileResult] = useState<ImportUploadResponse | null>(null);
  const [replacingFile, setReplacingFile] = useState(false);
  const [strava, setStrava] = useState<JsonRecord | null>(null);
  const [stravaState, setStravaState] = useState<RequestState>("loading");
  const [stravaMessage, setStravaMessage] = useState<string>();
  const [backfillAcknowledgement, setBackfillAcknowledgement] = useState<{ reused: boolean; jobId?: string } | null>(null);
  const [athleteId, setAthleteId] = useState<string>();
  const fileSubmitGuard = useRef(false);
  const [recovery, setRecovery] = useState<ReturnType<typeof readRecoveryContext>>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("source") === "strava") setSource("strava");
    const context = readRecoveryContext(params.get("recovery"));
    setRecovery(context);
    setReturnTo(recoveryReturnHref(context, safeRecoveryPath(params.get("returnTo"), "/dashboard/calendar?view=history")));
    void loadStrava();
  }, []);

  async function loadStrava() {
    setStravaState("loading");
    try {
      const [session, status] = await Promise.all([
        apiRequest("/api/v1/auth/session"),
        apiRequest("/api/v1/providers/strava/status"),
      ]);
      const activeAthleteId = asRecord(asRecord(session).actor).activeAthleteId;
      if (typeof activeAthleteId !== "string" || !activeAthleteId) throw new Error("Your athlete session is unavailable.");
      setAthleteId(activeAthleteId);
      setStrava(asRecord(status.connection));
      setStravaState("success");
    } catch (error) {
      setStravaState("error");
      setStravaMessage(error instanceof Error ? error.message : "Strava import is unavailable right now.");
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) { setFileState("error"); setFileMessage("Choose one CSV or GPX file first."); return; }
    if (fileSubmitGuard.current || !canStartImport(fileState === "loading", Boolean(file))) return;
    const filename = file.name.toLowerCase();
    if (!filename.endsWith(".gpx") && !filename.endsWith(".csv")) {
      setFileState("error"); setFileMessage("This file type is not supported. Choose a CSV export or one GPX activity."); return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFileState("error"); setFileMessage("This file is larger than the 15 MiB import limit. Choose a smaller CSV batch or one GPX activity."); return;
    }
    fileSubmitGuard.current = true;
    setFileState("loading"); setFileMessage("Validating and importing the selected file…");
    try {
      const imported = await uploadActivityFile(file);
      window.dispatchEvent(new Event("activities-changed"));
      setFileResult(imported); setReplacingFile(false); setFileState("success");
      setFileMessage(imported.reused ? "Existing import outcome retained. No duplicate activities were added by this request." : "The server recorded this import outcome. Your approved plan was not changed.");
    } catch (error) {
      setFileState("error"); setFileMessage(error instanceof Error ? error.message : "The file could not be imported.");
    } finally { fileSubmitGuard.current = false; }
  }

  async function connectStrava() {
    if (!athleteId) return;
    setStravaState("loading"); setStravaMessage("Preparing a secure Strava connection…");
    try {
      const connected = await apiRequest("/api/v1/providers/strava/connect", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ athleteId, returnTo: "/dashboard/data-quality?source=strava" }),
      });
      const authorizationUrl = String(connected.authorizationUrl ?? "");
      if (!authorizationUrl) throw new Error("Strava authorization is unavailable.");
      window.location.assign(authorizationUrl);
    } catch (error) {
      setStravaState("error"); setStravaMessage(error instanceof Error ? error.message : "Strava could not be connected.");
    }
  }

  async function importStrava() {
    if (stravaState === "loading" || strava?.displayStatus !== "connected") return;
    const now = new Date();
    setStravaState("loading"); setStravaMessage("Queueing the last 90 days of Strava workouts…");
    try {
      const queued = await apiRequest("/api/v1/providers/strava/backfill", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ after: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1_000).toISOString(), before: now.toISOString(), pageSize: 30, maxPages: 5, maxActivities: 150 }),
      });
      setBackfillAcknowledgement({ reused: queued.reused === true, jobId: typeof queued.jobId === "string" ? queued.jobId : undefined });
      setStravaState("success");
      setStravaMessage(queued.reused === true ? "An existing Strava backfill is already queued. Connection and queue acknowledgement do not confirm imported activities, review, or readiness." : "Recent Strava history is queued. Check Calendar when records become available; readiness has not been recomputed by this acknowledgement.");
    } catch (error) {
      setStravaState("error"); setStravaMessage(error instanceof Error ? error.message : "Strava history could not be queued.");
    }
  }

  const presentation = fileResult ? fileImportPresentation(fileResult) : null;
  const stravaConnected = strava?.displayStatus === "connected";
  const returnLabel = recovery?.kind === "home" ? "Return to readiness" : recovery?.activityId ? "Return to session" : returnTo === "/dashboard" ? "Return to Home" : "Return to Calendar history";
  const startFileReplacement = () => { setFile(null); setFileMessage(undefined); setFileState("idle"); setReplacingFile(true); };

  return <CoachShell page="data-quality" title="Data Quality" subtitle="Add training and verify your running history" meta="File or Strava">
    <section className="coach-panel data-quality-panel data-quality-panel--import" aria-labelledby="activity-import-heading">
      <div className="coach-panel-heading"><div><p className="eyebrow">Add training</p><h2 id="activity-import-heading">Choose one source</h2></div></div>
      <fieldset className="source-choice" disabled={fileState === "loading" || (source === "strava" && stravaState === "loading")}><legend className="sr-only">Training source</legend>
        <label><input type="radio" name="activity-source" checked={source === "file"} onChange={() => setSource("file")} /> <span>Upload a file</span></label>
        <label><input type="radio" name="activity-source" checked={source === "strava"} onChange={() => setSource("strava")} /> <span>Import from Strava</span></label>
      </fieldset>
      {source === "file" ? <section className="coach-form" aria-label="File import">
        {!fileResult || replacingFile ? <form className="coach-form" onSubmit={upload}>
        <label className="file-field"><span>CSV or GPX file</span><input disabled={fileState === "loading"} type="file" accept=".csv,.gpx,text/csv,application/gpx+xml" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setFileState("idle"); setFileMessage(undefined); }} /></label>
        <p className="field-help">CSV uploads are limited to 15 MiB. GPX accepts one activity per file. Re-importing the same data is safe and is reported as a duplicate.</p>
        <button className="button button-primary" disabled={!canStartImport(fileState === "loading", Boolean(file))} type="submit">{fileState === "loading" ? "Validating and importing…" : "Import selected file"}</button>
        <StatusLine state={fileState} message={fileMessage} />
        </form> : <div className="coach-form"><p className="quiet-copy">The File source remains selected. Its result is retained while you decide what to do next.</p><button className="button button-secondary" type="button" onClick={startFileReplacement}>Import another file</button></div>}
      </section> : <div className="coach-form" aria-label="Strava import">
        <p className="field-help">Authorization and history import are separate. Connecting does not import or change your plan. Recent history is queued only after you request it.</p>
        {stravaState === "loading" ? <StatusLine state="loading" message="Checking Strava connection…" /> : null}
        {stravaState === "error" ? <><StatusLine state="error" message={stravaMessage} /><button className="button button-secondary" type="button" onClick={() => void loadStrava()}>Try Strava again</button></> : null}
        {stravaState === "success" && stravaConnected ? <><p className="quiet-copy">Strava is connected. Importing the last 90 days can queue up to 150 completed workouts.</p><button className="button button-primary" type="button" onClick={() => void importStrava()}>Import last 90 days</button></> : null}
        {stravaState === "success" && !stravaConnected ? <><p className="quiet-copy">Strava is not connected. Existing activities are not changed when you connect.</p><Link className="button button-primary" href={`/dashboard/settings?section=connections&returnTo=${encodeURIComponent(`/dashboard/data-quality?source=strava&returnTo=${encodeURIComponent(returnTo)}${recovery ? `&recovery=${encodeURIComponent(recovery.id)}` : ""}`)}`}>Connect Strava in Settings</Link></> : null}
        {stravaMessage && stravaState === "success" ? <StatusLine state="success" message={stravaMessage} /> : null}
      </div>}
    </section>
    {source === "file" && presentation ? <section className="coach-panel data-quality-panel data-quality-panel--result" aria-labelledby="import-result-heading">
      <div className="coach-panel-heading"><div><p className="eyebrow">File import result</p><h2 id="import-result-heading">Validation summary</h2></div><span className="status-chip">{presentation.statusLabel}</span></div>
      <dl className="result-grid">{presentation.counts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <p><strong>Practical consequence:</strong> {presentation.consequence}</p>
      {presentation.warnings.length > 0 ? <div className="issue-list"><h3>Recorded limitation</h3><ul>{presentation.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div> : null}
      <div className="coach-actions"><Link className="button button-primary" href={returnTo}>{presentation.action === "check" ? "Check Calendar" : returnLabel}</Link>{presentation.action === "correct" ? <button className="button button-secondary" type="button" onClick={startFileReplacement}>Correct file</button> : null}</div>
    </section> : source === "strava" && backfillAcknowledgement ? <section className="coach-panel data-quality-panel data-quality-panel--result" aria-labelledby="backfill-result-heading"><div className="coach-panel-heading"><div><p className="eyebrow">Strava recovery</p><h2 id="backfill-result-heading">Backfill acknowledged</h2></div><span className="status-chip">Queued</span></div><p><strong>Practical consequence:</strong> {backfillAcknowledgement.reused ? "An existing backfill remains queued." : "The requested history was queued."} This does not confirm imported activities, a completed review, or a recomputed readiness assessment.</p><div className="coach-actions"><Link className="button button-primary" href={returnTo}>{returnLabel}</Link></div></section> : <section className="coach-panel coach-empty"><h2>No {source === "file" ? "file import" : "Strava queue"} result yet</h2><p>Select the active source above to see its validation, queued status, and any data-quality limitations. No new import or readiness assessment has been confirmed here.</p><div className="coach-actions"><Link className="button button-secondary" href={returnTo}>{returnLabel}</Link></div></section>}
  </CoachShell>;
}

async function uploadActivityFile(file: File) {
  const bytes = await file.arrayBuffer();
  const checksum = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((value) => value.toString(16).padStart(2, "0")).join("");
  try {
    const initiated = await apiRequest("/api/v1/imports/upload/initiate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: file.name, type: file.type || "application/octet-stream", size: file.size, checksumSha256: checksum }),
    });
    const uploadResponse = await fetch(String(initiated.url), { method: "PUT", headers: asRecord(initiated.headers) as Record<string, string>, body: bytes });
    if (!uploadResponse.ok) throw new Error("The private upload could not be stored.");
    return importUploadResponseSchema.parse(await apiRequest("/api/v1/imports/upload/complete", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ importId: initiated.importId, name: file.name, type: file.type || "application/octet-stream", size: file.size, checksumSha256: checksum }),
    }));
  } catch (error) {
    const typed = error as Error & { code?: string };
    if (typed.code !== "CONFIGURATION_ERROR" && typed.code !== "UNAVAILABLE") throw error;
    const form = new FormData();
    form.set("file", file);
    return importUploadResponseSchema.parse(await apiRequest("/api/v1/imports/upload", { method: "POST", body: form }));
  }
}

export function PlanPage({ onlineMode = false }: { onlineMode?: boolean }) {
  const [displayName, setDisplayName] = useState("Athlete");
  const [why, setWhy] = useState("");
  const [goalTitle, setGoalTitle] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [distanceKm, setDistanceKm] = useState("21.1");
  const [targetTime, setTargetTime] = useState("");
  const [timezone, setTimezone] = useState(timezoneDefault);
  const [units, setUnits] = useState<"metric" | "imperial">("metric");
  const [preferredLongRunDay, setPreferredLongRunDay] = useState("sunday");
  const [desiredSessionsPerWeek, setDesiredSessionsPerWeek] = useState("3");
  const [availableDays, setAvailableDays] = useState(() => new Set(["Tuesday", "Thursday", "Sunday"]));
  const [creationOpen, setCreationOpen] = useState(false);
  const [contextState, setContextState] = useState<RequestState>("idle");
  const [contextMessage, setContextMessage] = useState<string>();
  const [publishedContext, setPublishedContext] = useState<JsonRecord | null>(null);
  const [publicationMetadata, setPublicationMetadata] = useState<JsonRecord | null>(null);
  const [contextReadState, setContextReadState] = useState<RequestState>("loading");
  const [contextReadMessage, setContextReadMessage] = useState<string>();
  const [proposal, setProposal] = useState<JsonRecord | null>(null);
  const [proposalState, setProposalState] = useState<RequestState>("idle");
  const [proposalMessage, setProposalMessage] = useState<string>();
  const [proposalReadState, setProposalReadState] = useState<RequestState>("loading");
  const [proposalReadMessage, setProposalReadMessage] = useState<string>();
  const [activePlan, setActivePlan] = useState<JsonRecord | null>(null);
  const [planHistory, setPlanHistory] = useState<JsonRecord[]>([]);
  const [historyState, setHistoryState] = useState<RequestState>("loading");
  const [historyMessage, setHistoryMessage] = useState<string>();
  const [confirmation, setConfirmation] = useState<PlanConfirmation | null>(null);
  const [confirmationHistoryWarning, setConfirmationHistoryWarning] = useState<string>();
  const [confirmationRecoveryReady, setConfirmationRecoveryReady] = useState(false);
  const [planLoadState, setPlanLoadState] = useState<RequestState>("loading");
  const [planLoadMessage, setPlanLoadMessage] = useState<string>();
  const [workflowStage, setWorkflowStage] = useState<PlanWorkflowStage>("setup");
  const [selectedProposalFile, setSelectedProposalFile] = useState<File | null>(null);
  const [copyMessage, setCopyMessage] = useState<string>();
  const [downloadMessage, setDownloadMessage] = useState<string>();
  const [lastReadAt, setLastReadAt] = useState<Record<"active" | "history" | "proposal" | "context", string | undefined>>({ active: undefined, history: undefined, proposal: undefined, context: undefined });
  const workflowHeadingRef = useRef<HTMLHeadingElement>(null);
  const activePlanHeadingRef = useRef<HTMLHeadingElement>(null);
  const historyHeadingRef = useRef<HTMLHeadingElement>(null);
  const activationLauncherRef = useRef<HTMLElement | null>(null);
  const decisionLauncherRef = useRef<HTMLElement | null>(null);
  const confirmationSubmitGuard = useRef(false);
  const confirmationReadGeneration = useRef(0);
  const shouldFocusCreation = useRef(false);
  const formIsDirty = useRef(false);
  const contextWasRestored = useRef(false);
  const readGeneration = useRef({ active: 0, history: 0, proposal: 0, context: 0 });
  const readControllers = useRef<{ active?: AbortController; history?: AbortController; proposal?: AbortController; context?: AbortController }>({});
  const confirmationLauncherRef = useRef<HTMLElement | null>(null);
  const confirmationModal = useModalKeyboard<HTMLElement>(Boolean(confirmation), () => {
    if (confirmation?.phase !== "pending") { confirmationSubmitGuard.current = false; setConfirmation(null); setConfirmationHistoryWarning(undefined); setConfirmationRecoveryReady(false); }
  }, confirmationLauncherRef, () => confirmation?.snapshot.kind === "activate"
    ? activePlanHeadingRef.current ?? historyHeadingRef.current
    : workflowHeadingRef.current ?? activePlanHeadingRef.current);

  useEffect(() => {
    const open = Boolean(confirmation);
    const content = document.querySelector<HTMLElement>(".coaching-content--plan");
    const navigation = Array.from(document.querySelectorAll<HTMLElement>(".dashboard-nav, .shared-topnav, .shared-mobile-nav, .dashboard-skip-link"));
    if (!open || !content) return;
    const background = Array.from(content.children).filter((element) => !element.classList.contains("coach-dialog-backdrop")) as HTMLElement[];
    const priorInert = new Map<HTMLElement, boolean>([...background, ...navigation].map((element) => [element, element.inert]));
    background.forEach((element) => { element.inert = true; });
    navigation.forEach((element) => { element.inert = true; });
    return () => { priorInert.forEach((wasInert, element) => { element.inert = wasInert; }); };
  }, [confirmation]);

  useEffect(() => {
    void loadPlanPage();
    return () => { Object.values(readControllers.current).forEach((controller) => controller?.abort()); };
  }, []);

  async function loadPlanPage() {
    await Promise.all([
      loadActivePlan(),
      loadPlanHistory(),
      ...(onlineMode ? [] : [loadLatestProposal(), loadCurrentContext()]),
    ]);
  }

  function invalidateRead(resource: "active" | "history" | "proposal" | "context") { readGeneration.current[resource] += 1; readControllers.current[resource]?.abort(); }
  function clearPrivateReadState() {
    setActivePlan(null); setPlanHistory([]); setProposal(null); setPublishedContext(null); setPublicationMetadata(null);
  }
  function startRead(resource: "active" | "history" | "proposal" | "context") {
    readControllers.current[resource]?.abort();
    const controller = new AbortController();
    readControllers.current[resource] = controller;
    const generation = ++readGeneration.current[resource];
    return { controller, generation };
  }
  function completeRead(resource: "active" | "history" | "proposal" | "context", generation: number) {
    return shouldApplyRead(readGeneration.current[resource], generation);
  }

  async function loadActivePlan() {
    const { controller, generation } = startRead("active");
    setPlanLoadState("loading"); setPlanLoadMessage(undefined);
    try {
      const currentActivePlan = await planApiRequest("/api/v1/coaching/plans/active", activePlanApiResponseSchema, { signal: controller.signal });
      if (!completeRead("active", generation)) return;
      setActivePlan(currentActivePlan);
      setPlanLoadState("success"); setLastReadAt((current) => ({ ...current, active: new Date().toLocaleString() }));
    } catch (error) {
      if (controller.signal.aborted || !completeRead("active", generation)) return;
      const requestError = error as Error & { code?: string; status?: number };
      if (isPrivacyReadFailure(requestError)) clearPrivateReadState();
      if (isDocumentedActivePlanAbsence(requestError)) {
        setActivePlan(null);
        setPlanLoadState("success"); setLastReadAt((current) => ({ ...current, active: new Date().toLocaleString() }));
        return;
      }
      setPlanLoadState("error");
      setPlanLoadMessage(error instanceof Error ? error.message : "The active plan could not be loaded.");
    }
  }

  async function loadLatestProposal() {
    const { controller, generation } = startRead("proposal");
    setProposalReadState("loading"); setProposalReadMessage("Loading your latest saved draft…");
    try {
      const response = await planApiRequest("/api/v1/coaching/proposals/latest", latestProposalApiResponseSchema, { signal: controller.signal });
      if (!completeRead("proposal", generation)) return;
      const latest = response.proposal ? asRecord(response.proposal) : null;
      if (latest?.status === "proposed" && typeof latest.id === "string") {
        setProposal(latest);
        setProposalReadState("success");
        setProposalReadMessage("Saved draft loaded for review. Nothing is active until you approve it.");
        setLastReadAt((current) => ({ ...current, proposal: new Date().toLocaleString() }));
        return;
      }
      setProposal(null); setProposalReadState("success"); setProposalReadMessage(undefined);
      setLastReadAt((current) => ({ ...current, proposal: new Date().toLocaleString() }));
    } catch (error) {
      if (controller.signal.aborted || !completeRead("proposal", generation)) return;
      if (isPrivacyReadFailure(error as { status?: number })) clearPrivateReadState();
      setProposalReadState("error");
      setProposalReadMessage(error instanceof Error ? `Saved draft could not be loaded: ${error.message}` : "Saved draft could not be loaded.");
    }
  }

  async function loadCurrentContext() {
    const { controller, generation } = startRead("context");
    setContextReadState("loading"); setContextReadMessage("Loading your published planning context…");
    try {
      const response = await planApiRequest("/api/v1/coaching/context/current", currentContextApiResponseSchema, { signal: controller.signal });
      if (!completeRead("context", generation)) return;
      const context = response.context ? asRecord(response.context) : null;
      setPublishedContext(context);
      setContextReadState("success"); setContextReadMessage(context ? "Published context is available to continue in Codex." : undefined); setLastReadAt((current) => ({ ...current, context: new Date().toLocaleString() }));
    } catch (error) {
      if (controller.signal.aborted || !completeRead("context", generation)) return;
      if (isPrivacyReadFailure(error as { status?: number })) clearPrivateReadState();
      setContextReadState("error");
      setContextReadMessage(error instanceof Error ? `Published context could not be loaded: ${error.message}` : "Published context could not be loaded.");
    }
  }

  async function loadPlanHistory() {
    const { controller, generation } = startRead("history");
    setHistoryState("loading"); setHistoryMessage("Loading approved plan versions…");
    try {
      const response = await planApiRequest("/api/v1/coaching/plans/history", planHistoryApiResponseSchema, { signal: controller.signal });
      if (!completeRead("history", generation)) return;
      setPlanHistory(response.plans.map(asRecord));
      setHistoryState("success"); setHistoryMessage(undefined); setLastReadAt((current) => ({ ...current, history: new Date().toLocaleString() }));
    } catch (error) {
      if (controller.signal.aborted || !completeRead("history", generation)) return;
      if (isPrivacyReadFailure(error as { status?: number })) clearPrivateReadState();
      setHistoryState("error"); setHistoryMessage(error instanceof Error ? error.message : "Plan history could not be loaded.");
    }
  }

  function validRevision(value: unknown) { return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null; }

  function openConfirmation(kind: PlanConfirmationKind, target: JsonRecord, launcher: HTMLElement) {
    const targetId = typeof target.id === "string" ? target.id : typeof target.proposalId === "string" ? target.proposalId : "";
    const targetRevision = validRevision(target.revision);
    if (!targetId || (kind !== "activate" && !targetRevision)) {
      setProposalState("error"); setProposalMessage("This reviewed item is incomplete and cannot be confirmed. Reload it before trying again."); return;
    }
    confirmationSubmitGuard.current = false;
    confirmationLauncherRef.current = launcher;
    setConfirmationHistoryWarning(undefined); setConfirmationRecoveryReady(false);
    setConfirmation({
      snapshot: {
        kind, targetId, targetRevision,
        targetLabel: kind === "activate" ? coachingPlanLabel(target) : `draft version ${String(target.version ?? targetRevision)}`,
        replacingPlanId: kind === "approve" && typeof activePlan?.id === "string" ? activePlan.id : null,
        expectedActivePlanId: typeof activePlan?.id === "string" ? activePlan.id : null,
        historyWasStale: kind === "approve" && asRecord(target.review).historyStatus === "stale",
      },
      phase: "ready", acknowledgement: false,
    });
  }

  function closeConfirmation() {
    if (confirmation?.phase === "pending") return;
    confirmationSubmitGuard.current = false;
    setConfirmation(null); setConfirmationHistoryWarning(undefined); setConfirmationRecoveryReady(false);
  }

  async function refreshHistoryAfterConfirmedWrite() {
    try {
      const response = await planApiRequest("/api/v1/coaching/plans/history", planHistoryApiResponseSchema);
      setPlanHistory(response.plans.map(asRecord)); setHistoryState("success"); setHistoryMessage(undefined);
    } catch {
      setConfirmationHistoryWarning("The change is confirmed, but version history could not be refreshed. You can retry that read without repeating the decision.");
    }
  }

  async function confirmPlanAction() {
    const current = confirmation;
    if (!current || !canSubmitConfirmation(current) || confirmationSubmitGuard.current) return;
    const snapshot = current.snapshot;
    const body = snapshot.kind === "activate" ? activationRequestBody(snapshot) : decisionRequestBody(snapshot, current.acknowledgement);
    if (!body) { setConfirmation({ ...current, phase: "failure", message: "The reviewed identity is incomplete. Reload and review it before confirming." }); return; }
    confirmationSubmitGuard.current = true;
    setConfirmation({ ...current, phase: "pending", message: snapshot.kind === "activate" ? `Making ${snapshot.targetLabel.toLowerCase()} active…` : "Saving your decision…" });
    try {
      if (snapshot.kind === "activate") {
        const response = await planApiRequest(`/api/v1/coaching/plans/${encodeURIComponent(snapshot.targetId)}/activate`, planActivationApiResponseSchema, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const selected = asRecord(response.activePlan);
        invalidateRead("active"); invalidateRead("history");
        setActivePlan(selected);
        setConfirmation({ snapshot, acknowledgement: current.acknowledgement, phase: "success", message: `${coachingPlanLabel(selected)} is now active. Home and Calendar use this approved version.` });
      } else {
        const response = await planApiRequest(`/api/v1/coaching/proposals/${encodeURIComponent(snapshot.targetId)}/decision`, proposalDecisionApiResponseSchema, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (response.decision !== snapshot.kind) throw Object.assign(new Error("The response did not match the confirmed action."), { code: "MALFORMED_RESPONSE" });
        invalidateRead("active"); invalidateRead("history"); invalidateRead("proposal");
        setActivePlan(response.plan ? asRecord(response.plan) : null);
        setProposal(null);
        setConfirmation({ snapshot, acknowledgement: current.acknowledgement, phase: "success", message: snapshot.kind === "approve" ? "Plan activated after explicit approval. Home and Calendar now use this immutable version." : "Draft rejected. The active plan was not changed." });
      }
      confirmationSubmitGuard.current = false;
      if (snapshot.kind === "activate" || snapshot.kind === "approve") window.dispatchEvent(new Event("plan-changed"));
      void refreshHistoryAfterConfirmedWrite();
    } catch (error) {
      confirmationSubmitGuard.current = false;
      const requestError = error as Error & { code?: string; status?: number };
      if (isPlanConflict(requestError)) setConfirmation({ snapshot, acknowledgement: false, phase: "conflict", message: conflictMessage(requestError) });
      else if (requestError.status && requestError.status < 500 && requestError.code !== "MALFORMED_RESPONSE") setConfirmation({ snapshot, acknowledgement: current.acknowledgement, phase: "failure", message: "This decision could not be saved. Check the reviewed information and try again." });
      else setConfirmation({ snapshot, acknowledgement: false, phase: "uncertain", message: uncertainMessage(snapshot) });
    }
  }

  async function reconcileConfirmation() {
    const current = confirmation;
    if (!current || current.phase === "pending") return;
    const generation = ++confirmationReadGeneration.current;
    const { snapshot } = current;
    setConfirmationRecoveryReady(false);
    setConfirmation({ ...current, phase: current.phase === "conflict" ? "conflict" : "uncertain", message: `${current.message ?? uncertainMessage(snapshot)} Checking the current Plan state…` });
    const reads = await Promise.allSettled([
      planApiRequest("/api/v1/coaching/plans/active", activePlanApiResponseSchema).catch((error) => isDocumentedActivePlanAbsence(error as { status?: number; code?: string }) ? null : Promise.reject(error)),
      planApiRequest("/api/v1/coaching/plans/history", planHistoryApiResponseSchema),
      ...(snapshot.kind === "activate" ? [] : [planApiRequest("/api/v1/coaching/proposals/latest", latestProposalApiResponseSchema)]),
    ]);
    if (generation !== confirmationReadGeneration.current) return;
    if (reads[0].status !== "fulfilled" || reads[1].status !== "fulfilled") {
      setConfirmation({ ...current, phase: current.phase === "conflict" ? "conflict" : "uncertain", message: `${current.message ?? uncertainMessage(snapshot)} Current Plan details could not be fully loaded. Retry this read; no new decision was sent.` }); return;
    }
    const refreshedActive = reads[0].value ? asRecord(reads[0].value) : null;
    setActivePlan(refreshedActive); setPlanHistory(reads[1].value.plans.map(asRecord)); setPlanLoadState("success"); setHistoryState("success");
    if ((snapshot.kind === "activate" || snapshot.kind === "approve") && refreshedActive?.id === snapshot.targetId) {
      if (snapshot.kind === "approve") setProposal(null);
      window.dispatchEvent(new Event("plan-changed"));
      setConfirmation({ snapshot, acknowledgement: false, phase: "success", message: `${snapshot.kind === "activate" ? snapshot.targetLabel : "The reviewed plan"} is currently active. This observed state is not attributed to the earlier request.` }); return;
    }
    if (snapshot.kind !== "activate") {
      const proposalRead = reads[2];
      if (proposalRead?.status !== "fulfilled") { setConfirmation({ ...current, phase: "uncertain", message: `${uncertainMessage(snapshot)} The current draft could not be loaded, so no result is assumed.` }); return; }
      const latest = proposalRead.value.proposal ? asRecord(proposalRead.value.proposal) : null;
      setProposal(latest);
      if (!latest || latest.id !== snapshot.targetId) { setConfirmation({ snapshot, acknowledgement: false, phase: "uncertain", message: "The attempted draft is no longer available through this read. That does not establish whether it was rejected; its old confirmation remains disabled." }); return; }
    }
    setConfirmationRecoveryReady(true);
    setConfirmation({ snapshot, acknowledgement: false, phase: "conflict", message: "Current Plan information was reloaded. Review the current consequences and open a new confirmation before sending another decision." });
  }

  function returnToReview() {
    if (!confirmationRecoveryReady) return;
    const kind = confirmation?.snapshot.kind;
    if (kind === "activate") {
      confirmationModal.requestCloseFocus(() => historyHeadingRef.current ?? activePlanHeadingRef.current ?? workflowHeadingRef.current);
      closeConfirmation();
      return;
    }
    confirmationModal.requestCloseFocus(() => workflowHeadingRef.current ?? activePlanHeadingRef.current);
    setWorkflowStage("review"); shouldFocusCreation.current = true; setCreationOpen(true);
    closeConfirmation();
  }

  function toggleDay(day: string) {
    formIsDirty.current = true;
    setAvailableDays((current) => {
      const next = new Set(current);
      if (next.has(day)) next.delete(day); else next.add(day);
      return next;
    });
  }

  function openPlanCreation() {
    const savedPlanningGoal = asRecord(publishedContext?.planningGoal);
    const hasUnfinishedPlanningGoal = savedPlanningGoal.status === "draft";
    setWorkflowStage(actionableProposal ? "review" : publishedContext && hasUnfinishedPlanningGoal ? "continue" : "setup");
    shouldFocusCreation.current = true;
    setCreationOpen(true);
  }

  useEffect(() => {
    if (!creationOpen || !shouldFocusCreation.current) return;
    workflowHeadingRef.current?.focus();
    shouldFocusCreation.current = false;
  }, [creationOpen, workflowStage]);

  useEffect(() => {
    if (!publishedContext || formIsDirty.current || contextWasRestored.current) return;
    const restored = restorationValues(publishedContext);
    // The local publication form is deliberately a performance-race form. A
    // validated consistency target remains available in the envelope, but is
    // never silently fabricated into a distance/time race target.
    if (restored.goalKind && restored.goalKind !== "performance") {
      contextWasRestored.current = true;
      return;
    }
    if (restored.displayName) setDisplayName(restored.displayName);
    if (restored.why) setWhy(restored.why);
    if (restored.title) setGoalTitle(restored.title);
    if (restored.targetDate) setTargetDate(restored.targetDate);
    if (restored.distanceKm) setDistanceKm(restored.distanceKm);
    if (restored.targetTime) setTargetTime(restored.targetTime);
    if (restored.timezone) setTimezone(restored.timezone);
    if (restored.units === "metric" || restored.units === "imperial") setUnits(restored.units);
    if (restored.preferredLongRunDay) setPreferredLongRunDay(restored.preferredLongRunDay);
    if (restored.desiredSessionsPerWeek) setDesiredSessionsPerWeek(String(restored.desiredSessionsPerWeek));
    if (restored.days.length > 0) setAvailableDays(new Set(restored.days.map((day) => day[0].toUpperCase() + day.slice(1))));
    contextWasRestored.current = true;
  }, [publishedContext]);

  async function publishContext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetTimeParts = targetTime.split(":").map(Number);
    const targetTimeSeconds = targetTime.trim() === "" ? undefined : targetTimeParts.length === 3 && targetTimeParts.every(Number.isFinite)
      ? targetTimeParts[0] * 3600 + targetTimeParts[1] * 60 + targetTimeParts[2]
      : NaN;
    const desiredSessions = Number(desiredSessionsPerWeek);
    if (!why.trim() || !goalTitle.trim() || !targetDate || availableDays.size === 0 || !Number.isFinite(Number(distanceKm)) || Number(distanceKm) <= 0 || !Number.isInteger(desiredSessions) || desiredSessions < 1 || desiredSessions > availableDays.size || (targetTime.trim() !== "" && (!Number.isFinite(targetTimeSeconds ?? NaN) || (targetTimeSeconds ?? 0) <= 0))) {
      setContextState("error"); setContextMessage("Enter a race outcome, date, distance, and enough available days for the desired weekly sessions. Target time must use HH:MM:SS when supplied."); return;
    }
    setContextState("loading"); setContextMessage("Publishing a versioned coaching context…");
    try {
      const body = {
        profile: { displayName, why, timezone, units },
        goalDraft: { title: goalTitle, targetDate, distanceMeters: Number(distanceKm) * 1000, ...(targetTimeSeconds === undefined ? {} : { targetTimeSeconds }) },
        weeklyRoutine: { timezone, availableDays: [...availableDays].map((day) => day.toLowerCase()), preferredLongRunDay, desiredSessionsPerWeek: desiredSessions },
      };
      const response = await planApiRequest("/api/v1/coaching/context/publish", contextPublishApiResponseSchema, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      invalidateRead("context"); invalidateRead("proposal");
      setPublicationMetadata(asRecord(response));
      setContextState("success");
      setContextMessage(`Context ${String(response.artifactId)} is saved. Continue in Codex with this context, then return here and import its proposal. Your saved draft will reappear here for review.`);
      setWorkflowStage("continue");
      shouldFocusCreation.current = true;
      void loadCurrentContext();
    } catch (error) { setContextState("error"); setContextMessage(error instanceof Error ? error.message : "Context could not be published."); }
  }

  async function importProposal(file: File | null) {
    if (!file) { setProposalState("error"); setProposalMessage("Choose the proposal JSON file before importing it."); return; }
    setProposalState("loading"); setProposalMessage("Validating the selected proposal…");
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const response = await planApiRequest("/api/v1/coaching/proposals/import", proposalImportApiResponseSchema, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed) });
      invalidateRead("proposal");
      setProposal(asRecord(response.proposal)); setSelectedProposalFile(null); setProposalState("success"); setProposalMessage("Draft imported for review. Nothing is active yet.");
      setWorkflowStage("review"); shouldFocusCreation.current = true;
    } catch (error) { setProposalState("error"); setProposalMessage(error instanceof Error ? error.message : "Proposal could not be imported."); }
  }

  async function copyCodexInstructions() {
    const artifactId = String(contextArtifact.id ?? publicationMetadata?.artifactId ?? "the published context artifact");
    const instructions = `Before preparing any new or changed goal, read and follow RacePredictor's docs/GOAL_UPDATE_PROCESS.md. Use the validated coaching-context.v1.json for ${artifactId}, the active approved plan, and the selected Second Brain context. Ask for one complete coaching-plan-proposal.v2 JSON file compatible with that context and routine. Include every supported intermediate race target as a structured milestone, and omit values unsupported by owner decisions or source evidence. Return to Plan, import the proposal explicitly, review the goal, milestones, full plan and freshness, then leave approval and confirmation to the owner. After approval, publish the approved plan and verified goal context to online Home. Publishing, copying, downloading, or importing never approves or activates a plan.`;
    try { await navigator.clipboard.writeText(instructions); setCopyMessage("Instructions copied. Paste them into Codex with the downloaded context JSON."); }
    catch { setCopyMessage("Copy is unavailable in this browser. Select and copy the readable instructions above manually."); }
  }

  function downloadContext() {
    if (!publishedContext) { setDownloadMessage("The validated context envelope is not available yet. Retry published context; no new context was published."); return; }
    try {
      const blob = new Blob([JSON.stringify(publishedContext, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "coaching-context.v1.json"; anchor.click(); URL.revokeObjectURL(url);
      setDownloadMessage("Context JSON download started from the validated saved envelope.");
    } catch { setDownloadMessage("The context JSON could not be downloaded. Copy the visible instructions and retry the context read; no plan was changed."); }
  }

  const proposalWorkouts = proposal && (Array.isArray(proposal.workouts) ? proposal.workouts : Array.isArray(proposal.sessions) ? proposal.sessions : []);
  const proposalReview = asRecord(proposal?.review);
  const proposalWeeks = proposal && Array.isArray(proposal.weeklyStructure) ? proposal.weeklyStructure : [];
  const proposalAssumptions = proposal && Array.isArray(proposal.assumptions) ? proposal.assumptions : [];
  const proposalCautions = proposal && Array.isArray(proposal.cautions) ? proposal.cautions : [];
  const proposalMilestones = proposal && Array.isArray(proposal.milestones) ? proposal.milestones : [];
  const materialDifferences = Array.isArray(proposalReview.materialDifferences) ? proposalReview.materialDifferences : [];
  const historyIsStale = proposalReview.historyStatus === "stale";
  const activeWorkouts = activePlan && Array.isArray(activePlan.workouts) ? activePlan.workouts : [];
  const goalTarget = asRecord(proposalReview.goalTarget);
  const goalTargetSummary = goalTarget.kind === "performance"
    ? `${Number(goalTarget.distanceMeters ?? 0) / 1000} km by ${String(goalTarget.targetDate ?? "unspecified date")}${goalTarget.targetTimeSeconds ? ` in ${String(goalTarget.targetTimeSeconds)} seconds` : ""}`
    : `${String(goalTarget.metric ?? "consistency")} ${String(goalTarget.threshold ?? "")} from ${String(goalTarget.startsOn ?? "—")} to ${String(goalTarget.endsOn ?? "—")}`;
  // Immediately after publication the response is the authoritative new
  // metadata while the independently retried context GET is still in flight.
  // After a reload metadata is absent and the validated envelope is used.
  const contextArtifact = asRecord(publicationMetadata?.artifact ?? publishedContext?.artifact);
  const contextPath = typeof publicationMetadata?.jsonPath === "string" ? publicationMetadata.jsonPath : undefined;
  const contextArtifactId = typeof contextArtifact.id === "string" ? contextArtifact.id : undefined;
  const restoredPlanningGoal = asRecord(publishedContext?.planningGoal);
  const restoredSettledGoal = asRecord(publishedContext?.settledGoal);
  const restoredGoalTarget = asRecord(restoredPlanningGoal.target);
  const completedPlanningContext = !restoredPlanningGoal.id && restoredSettledGoal.status === "settled";
  const unsupportedRestorationGoal = restoredPlanningGoal.status === "draft" && restoredGoalTarget.kind !== "performance";
  const proposalIsNewer = !activePlan || Number(proposal?.version ?? 0) > Number(activePlan.version ?? 0);
  const actionableProposal = isActionableProposal({ proposal, activePlan, activePlanStatus: planLoadState === "idle" ? "loading" : planLoadState, contextArtifactId });
  const proposalContextMismatch = Boolean(proposal && contextArtifactId && proposal.contextArtifactId !== contextArtifactId);
  const contextAvailable = Boolean(publishedContext || publicationMetadata);
  const creationActionLabel = actionableProposal ? "Review saved draft" : contextAvailable && !completedPlanningContext ? "Resume with Codex" : activePlan ? "Create a new plan with Codex" : "Create a plan with Codex";
  const currentStage = confirmation && confirmation.snapshot.kind !== "activate" ? "Confirm" : workflowStage === "continue" ? "Continue in Codex" : workflowStage === "import" ? "Import proposal" : workflowStage === "review" ? "Review" : "Goal & context";
  const activeContentVersion = coachingContentVersion(activePlan);
  const activePlanToday = activePlan ? localDateInTimezone(String(activePlan.timezone ?? timezoneDefault)) : "";
  return <CoachShell page="plan" title="Plan" subtitle={onlineMode ? "Choose which explicitly approved structured plan is active" : "Set your goal and explicitly approve each plan version"} meta={planLoadState === "error" ? "Plan unavailable" : planLoadState === "loading" ? "Loading plan…" : activePlan ? `Active · ${activeContentVersion ?? `record ${String(activePlan.version ?? 1)}`}` : "No active plan"}>
    <MilestonePlanHandoff onlineMode={onlineMode} onContinue={openPlanCreation} />
    <section className="coach-panel coach-panel--plan-focus" aria-labelledby="active-plan-heading">
      <div className="coach-panel-heading plan-focus-heading"><div><p className="eyebrow">Your training focus</p><h2 id="active-plan-heading" ref={activePlanHeadingRef} tabIndex={-1}>Active plan</h2></div>{onlineMode ? <span className="status-chip">Online plan control</span> : !creationOpen ? <button className="button button-primary" type="button" aria-controls="plan-creation-workflow" aria-expanded={creationOpen} onClick={openPlanCreation}>{creationActionLabel}</button> : <span className="status-chip">Workflow open</span>}</div>
      <nav className="local-plan-switch" aria-label="Plan views"><Link aria-current="page" href="/dashboard/plan">Overview</Link><Link href="/dashboard/calendar">Calendar</Link></nav>
      {planLoadState === "loading" ? <p className="coach-status coach-status--loading" role="status">{activePlan ? "Refreshing the active approved plan; the last successful read remains below." : "Loading the active approved plan…"}</p> : null}
      {planLoadState === "error" ? <div className="coach-status coach-status--error" role="alert"><p>Active-plan status could not be checked. {planLoadMessage}</p>{activePlan ? <p>The last loaded approved plan remains visible below while you retry.</p> : null}<button className="button button-secondary" type="button" onClick={() => void loadActivePlan()}>Retry active plan</button></div> : null}
      {activePlan ? <><dl className="summary-list active-plan-summary"><div><dt>Status</dt><dd>Active approved version</dd></div><div><dt>Coaching version</dt><dd>{activeContentVersion ?? "Not supplied"}</dd></div><div><dt>Approval record</dt><dd>{String(activePlan.version ?? 1)}</dd></div><div><dt>Date range</dt><dd>{String(activePlan.startsOn ?? "—")} to {String(activePlan.endsOn ?? "—")}</dd></div><div><dt>Sessions</dt><dd>{activeWorkouts.length}</dd></div><div><dt>Timezone</dt><dd>{String(activePlan.timezone ?? timezoneDefault)}</dd></div></dl><p>{onlineMode ? "This plan was explicitly approved before publication. Selecting another approved version changes Home and Calendar, but does not alter any workout prescription." : "Follow this approved version in Calendar. Creating a replacement never changes it until you review and approve the new draft."}</p><Link className="text-link" href="/dashboard/calendar">Open active plan in Calendar</Link><ActivePlanOverview plan={activePlan} today={activePlanToday} /></> : null}
      {lastReadAt.active ? <p className="field-help">Last successful active-plan read: {lastReadAt.active}. This is a client read time, not plan or training-data freshness.</p> : null}
      {planLoadState === "success" && !activePlan ? <div className="plan-focus-empty"><p>{onlineMode ? "No approved plan has been synced yet. Your local coaching workflow remains the authority for creating and approving plans." : "No plan is active yet. Start with Codex, then return here to review and approve the proposal before it affects Home or Calendar."}</p></div> : null}
      {actionableProposal ? <p className="plan-draft-note" role="status">A newer saved draft is ready for review. Your active plan remains unchanged until you explicitly approve it.</p> : null}
      {!onlineMode && proposalReadState === "error" ? <div className="history-error" role="alert"><p>{proposalReadMessage}</p><button className="button button-secondary" type="button" onClick={() => void loadLatestProposal()}>Retry saved draft</button></div> : null}
      {!onlineMode && contextReadState === "error" ? <div className="history-error" role="alert"><p>{contextReadMessage}</p><button className="button button-secondary" type="button" onClick={() => void loadCurrentContext()}>Retry published context</button></div> : null}
    </section>
    {!onlineMode && creationOpen ? <div className="plan-creation-workflow" id="plan-creation-workflow">
    <ol className="plan-stage-list" aria-label="Plan setup stages">{["Goal & context", "Continue in Codex", "Import proposal", "Review", "Confirm"].map((stage) => <li key={stage} className={currentStage === stage ? "plan-stage-list--active" : undefined}>{stage}</li>)}</ol>
    {workflowStage === "setup" ? <section className="coach-panel" aria-labelledby="coach-setup-heading">
      <div className="coach-panel-heading"><div><p className="eyebrow">Step 1 of 5 · Goal &amp; context</p><h2 id="coach-setup-heading" ref={workflowHeadingRef} tabIndex={-1}>Set your race goal</h2></div><span className="status-chip">Draft inputs</span></div>
      <p>Tell us the race outcome and routine Codex should plan from. Publishing saves context only; it does not create or activate a plan.</p>
      <div className="plan-data-needed" role="note"><strong>What is needed</strong><p>Race distance, date, optional target time, why it matters, and the days you can train. Recent training is used when available; missing history limits what can be assessed.</p></div>
      <form className="coach-form coach-form-grid" onSubmit={publishContext}>
        {completedPlanningContext ? <p className="coach-status coach-status--idle field-wide" role="status">This restored context records a completed planning decision, not an unfinished workflow. Starting here preserves that record and publishes a new context only when you choose Publish context for Codex.</p> : null}
        {unsupportedRestorationGoal ? <p className="coach-status coach-status--error field-wide" role="alert">This published context has a {String(restoredGoalTarget.kind)} target. It remains available in the context JSON, but it cannot be silently converted into this race-distance form. Continue with it in Codex or enter a new race goal deliberately.</p> : null}
        <label><span>Name</span><input value={displayName} onChange={(event) => { formIsDirty.current = true; setDisplayName(event.target.value); }} /></label>
        <label><span>Target outcome</span><input required value={goalTitle} onChange={(event) => { formIsDirty.current = true; setGoalTitle(event.target.value); }} placeholder="Finish my first half marathon" /></label>
        <label><span>Target date</span><input required type="date" value={targetDate} onChange={(event) => { formIsDirty.current = true; setTargetDate(event.target.value); }} /></label>
        <label><span>Target distance (km)</span><input required min="1" step="0.1" type="number" value={distanceKm} onChange={(event) => { formIsDirty.current = true; setDistanceKm(event.target.value); }} /></label>
        <label><span>Target time (optional)</span><input inputMode="numeric" pattern="[0-9]{1,2}:[0-5][0-9]:[0-5][0-9]" placeholder="02:00:00" value={targetTime} onChange={(event) => { formIsDirty.current = true; setTargetTime(event.target.value); }} aria-describedby="target-time-help" /><span className="field-help" id="target-time-help">Use HH:MM:SS. Leave blank if you only want to track the race outcome.</span></label>
        <label><span>Timezone</span><input value={timezone} onChange={(event) => { formIsDirty.current = true; setTimezone(event.target.value); }} /></label>
        <label><span>Units</span><select value={units} onChange={(event) => { formIsDirty.current = true; setUnits(event.target.value as "metric" | "imperial"); }}><option value="metric">Metric</option><option value="imperial">Imperial</option></select></label>
        <label className="field-wide"><span>Why this matters</span><textarea required rows={3} value={why} onChange={(event) => { formIsDirty.current = true; setWhy(event.target.value); }} placeholder="The personal reason you want to keep showing up" /></label>
        <fieldset className="field-wide routine-fieldset"><legend>Available training days</legend><div className="weekday-options">{weekdays.map((day) => <label key={day}><input type="checkbox" checked={availableDays.has(day)} onChange={() => toggleDay(day)} /><span>{day.slice(0, 3)}</span></label>)}</div><label><span>Preferred long-run day</span><select value={preferredLongRunDay} onChange={(event) => { formIsDirty.current = true; setPreferredLongRunDay(event.target.value); }}>{weekdays.map((day) => <option key={day} value={day.toLowerCase()}>{day}</option>)}</select></label><label><span>Desired sessions each week</span><input required type="number" min="1" max={availableDays.size} value={desiredSessionsPerWeek} onChange={(event) => { formIsDirty.current = true; setDesiredSessionsPerWeek(event.target.value); }} /></label><p className="field-help">These supported routine preferences are included in the published context; Codex can discuss a different routine before you import a plan.</p></fieldset>
        <button className="button button-primary field-wide" disabled={contextState === "loading"} type="submit">{contextState === "loading" ? "Publishing…" : "Publish context for Codex"}</button>
      </form>
      <details className="plan-assumptions"><summary>Prediction assumptions</summary><p>Any outlook uses the supported prediction data already available in Race Predictor. It is an estimate, not a race-day guarantee. Freshness, missing activities, and optional evidence can limit the assessment; they are shown alongside the result.</p></details>
      <StatusLine state={contextState} message={contextMessage} />
      <div className="coach-actions"><button className="button button-secondary" type="button" onClick={() => { setWorkflowStage("import"); shouldFocusCreation.current = true; }}>I already have a proposal</button><button className="button button-secondary" type="button" onClick={() => setCreationOpen(false)}>Return to overview</button></div>
    </section> : null}
    {workflowStage === "continue" ? <section className="coach-panel" aria-labelledby="codex-continuation-heading">
      <div className="coach-panel-heading"><div><p className="eyebrow">Step 2 of 5 · Continue in Codex</p><h2 id="codex-continuation-heading" ref={workflowHeadingRef} tabIndex={-1}>Continue with your published context</h2></div><span className="status-chip">Context saved</span></div>
      <p>Before setting or changing a goal, have Codex read and follow <strong>docs/GOAL_UPDATE_PROCESS.md</strong>. Provide the validated <strong>coaching-context.v1.json</strong>, active approved plan, and selected Second Brain context. Ask for a complete <strong>coaching-plan-proposal.v2</strong> with supported race milestones. Import and review the goal, milestones, complete plan, and freshness here. Only the owner approves and confirms; after approval, publish the plan and verified goal context to online Home. Importing does not activate a plan.</p>
      {contextPath ? <p className="field-help">Published context: <code>{contextPath}</code></p> : null}
      {typeof contextArtifact.id === "string" ? <p className="field-help">Context artifact: {contextArtifact.id} · captured {String(contextArtifact.capturedAt ?? "time not returned")}</p> : null}
      {Array.isArray(contextArtifact.warnings) && contextArtifact.warnings.length > 0 ? <div className="today-warnings" role="note"><strong>Context warnings</strong><ul>{contextArtifact.warnings.map((warning, index) => <li key={index}>{String(asRecord(warning).message ?? warning)}</li>)}</ul></div> : null}
      <div className="coach-actions"><button className="button button-secondary" type="button" disabled={!publishedContext} onClick={downloadContext}>Download context JSON</button><button className="button button-secondary" type="button" onClick={() => void copyCodexInstructions()}>Copy Codex instructions</button></div>
      {downloadMessage ? <p className="field-help" role="status">{downloadMessage}</p> : null}{copyMessage ? <p className="field-help" role="status">{copyMessage}</p> : null}
      {contextReadState === "error" ? <div className="history-error" role="alert"><p>{contextReadMessage}</p><button className="button button-secondary" type="button" onClick={() => void loadCurrentContext()}>Retry published context</button></div> : null}
      <div className="coach-actions"><button className="button button-primary" type="button" onClick={() => { setWorkflowStage("import"); shouldFocusCreation.current = true; }}>I have a proposal</button><button className="button button-secondary" type="button" onClick={() => { setWorkflowStage("setup"); shouldFocusCreation.current = true; }}>Edit goal and context</button><button className="button button-secondary" type="button" onClick={() => setCreationOpen(false)}>Return to overview</button></div>
    </section> : null}
    {workflowStage === "import" || workflowStage === "review" ? <section className="coach-panel" aria-labelledby="proposal-import-heading">
      <div className="coach-panel-heading"><div><p className="eyebrow">Step {workflowStage === "import" ? "3" : "4"} of 5 · {workflowStage === "import" ? "Import proposal" : "Review"}</p><h2 id="proposal-import-heading" ref={workflowHeadingRef} tabIndex={-1}>{workflowStage === "import" ? "Import your Codex proposal" : "Review proposal"}</h2></div><span className={`status-chip ${proposal ? "status-chip--draft" : ""}`}>{proposal ? "Draft · not active" : "Waiting for file"}</span></div>
      {workflowStage === "import" ? <><label className="file-field"><span>Codex proposal JSON</span><input disabled={proposalState === "loading"} type="file" accept=".json,application/json" onChange={(event) => { setSelectedProposalFile(event.target.files?.[0] ?? null); setProposalState("idle"); setProposalMessage(undefined); }} /></label>
      <p className="field-help">{selectedProposalFile ? `Selected: ${selectedProposalFile.name}. Review the selection, then explicitly import it.` : "Bring back the proposal JSON from Codex. Select a file before importing it."} The app reads only the file you select. Importing or leaving this page never activates a plan.</p><div className="coach-actions"><button className="button button-primary" type="button" disabled={!selectedProposalFile || proposalState === "loading"} onClick={() => void importProposal(selectedProposalFile)}>{proposalState === "loading" ? "Importing…" : "Import selected proposal"}</button></div></> : null}
      <StatusLine state={proposalState} message={proposalMessage} />
      {workflowStage === "review" ? <StatusLine state={proposalReadState} message={proposalReadMessage} /> : null}
      {workflowStage === "review" && proposal ? <div className="proposal-review">
        <dl className="summary-list"><div><dt>Status</dt><dd>Draft proposal</dd></div><div><dt>Version</dt><dd>{String(proposal.version ?? 1)}</dd></div><div><dt>Date range</dt><dd>{String(proposal.startsOn ?? "—")} to {String(proposal.endsOn ?? "—")}</dd></div><div><dt>Sessions</dt><dd>{proposalWorkouts ? proposalWorkouts.length : 0}</dd></div><div><dt>History freshness</dt><dd>{historyIsStale ? "Stale — acknowledgement required" : "Current"}</dd></div></dl>
        {historyIsStale ? <div className="today-warnings" role="alert"><strong>History changed after this proposal was generated.</strong><p>{String(proposalReview.historyWarning ?? "Review the newly imported activity history before approving this plan.")}</p></div> : null}
        <div><h4>Goal and outcome</h4><p><strong>{String(proposalReview.goalTitle ?? "Settled goal")}</strong> · {goalTargetSummary}</p></div>
        <div className="issue-list"><h4>Approved milestone relationship</h4>{proposalMilestones.length > 0 ? <ul>{proposalMilestones.map((value, index) => { const milestone = asRecord(value); return <li key={String(milestone.id ?? index)}><strong>{String(milestone.title ?? "Milestone")}</strong> · {Number(milestone.distanceMeters ?? 0) / 1000} km by {String(milestone.targetDate ?? "—")} in {String(milestone.targetTimeSeconds ?? "—")} seconds</li>; })}</ul> : <p className="quiet-copy">No intermediate race milestone is proposed.</p>}</div>
        <div><h4>Plan summary</h4><p>{String(proposal.summary ?? "No proposal summary supplied.")}</p><p><strong>Rationale:</strong> {String(proposal.rationale ?? "Review the full proposal content before approval.")}</p></div>
        <div className="issue-list"><h4>Weekly structure</h4><ul>{proposalWeeks.map((value, index) => { const week = asRecord(value); return <li key={String(week.weekStartsOn ?? index)}><strong>Week of {String(week.weekStartsOn ?? "—")}:</strong> {String(week.focus ?? "No focus supplied")} ({Array.isArray(week.sessionIds) ? week.sessionIds.length : 0} sessions)</li>; })}</ul></div>
        <div className="issue-list"><h4>Assumptions and cautions</h4>{proposalAssumptions.length > 0 ? <><strong>Assumptions</strong><ul>{proposalAssumptions.map((item, index) => <li key={`assumption-${index}`}>{String(item)}</li>)}</ul></> : <p className="quiet-copy">No assumptions were supplied.</p>}{proposalCautions.length > 0 ? <><strong>Cautions</strong><ul>{proposalCautions.map((item, index) => <li key={`caution-${index}`}>{String(item)}</li>)}</ul></> : <p className="quiet-copy">No plan-level cautions were supplied.</p>}</div>
        <div className="issue-list"><h4>Prescription details</h4><div className="session-grid session-grid--agenda">{proposalWorkouts?.map((value, index) => { const workout = asRecord(value); const cautions = Array.isArray(workout.cautions) ? workout.cautions : []; return <article className="session-card" key={String(workout.id ?? index)}><div className="session-card-top"><div><p className="eyebrow">{String(workout.kind ?? "session")} · {String(workout.scheduledDate ?? "—")}</p><h4>{String(workout.title ?? "Planned session")}</h4></div><span className="status-chip">{String(workout.durationMinutes ?? 0)} min</span></div><p><strong>Purpose:</strong> {String(workout.purpose ?? "—")}</p><p><strong>Prescription:</strong> {String(workout.prescription ?? "—")}</p><dl><div><dt>Start</dt><dd>{String(workout.startTime ?? "Flexible")}</dd></div><div><dt>Intensity</dt><dd>{workout.intensityRpe ? `RPE ${String(workout.intensityRpe)}` : "Not specified"}</dd></div><div><dt>Distance</dt><dd>{workout.distanceMeters ? `${Number(workout.distanceMeters) / 1000} km` : "Not specified"}</dd></div><div><dt>Cautions</dt><dd>{cautions.length > 0 ? cautions.map(String).join("; ") : "None supplied"}</dd></div></dl></article>; })}</div></div>
        <div className="issue-list"><h4>{proposalReview.comparedActivePlanId ? `Changes from active plan v${String(proposalReview.comparedActivePlanVersion ?? "")}` : "Activation impact"}</h4><ul>{materialDifferences.map((value, index) => { const difference = asRecord(value); return <li key={`${String(difference.field ?? "difference")}-${index}`}><strong>{String(difference.change ?? "changed")}:</strong> {String(difference.summary ?? "Review this material difference.")}</li>; })}</ul></div>
        {planLoadState !== "success" ? <p className="coach-status coach-status--error" role="alert">Wait for or retry the authoritative active-plan read before deciding on this saved draft.</p> : null}
        {proposalContextMismatch ? <p className="coach-status coach-status--error" role="alert">This saved proposal refers to a different published context artifact. It can be inspected, but cannot be confirmed as this context’s proposal.</p> : null}
        <div className="coach-actions"><button className="button button-primary" type="button" disabled={proposalState === "loading" || !actionableProposal} onClick={(event) => proposal && openConfirmation("approve", proposal, event.currentTarget)}>Review and approve</button><button className="button button-secondary" type="button" disabled={proposalState === "loading" || !actionableProposal} onClick={(event) => proposal && openConfirmation("reject", proposal, event.currentTarget)}>Reject draft</button><button className="button button-secondary" type="button" onClick={() => { setWorkflowStage("import"); shouldFocusCreation.current = true; }}>Import another proposal</button><button className="button button-secondary" type="button" onClick={() => setCreationOpen(false)}>Return to overview</button></div>
      </div> : null}
      {workflowStage === "import" ? <div className="coach-actions"><button className="button button-secondary" type="button" disabled={proposalState === "loading"} onClick={() => { setWorkflowStage(contextAvailable ? "continue" : "setup"); shouldFocusCreation.current = true; }}>Back</button><button className="button button-secondary" type="button" disabled={proposalState === "loading"} onClick={() => setCreationOpen(false)}>Return to overview</button></div> : null}
    </section> : null}
    </div> : null}
    <section className="coach-panel" aria-labelledby="plan-history-heading"><div className="coach-panel-heading"><div><p className="eyebrow">Immutable record</p><h2 id="plan-history-heading" ref={historyHeadingRef} tabIndex={-1}>Approved plan version history</h2></div><span className="status-chip">{planHistory.length} version{planHistory.length === 1 ? "" : "s"}</span></div>
      {onlineMode ? <p className="quiet-copy">Open any inactive approved version below and choose <strong>Make this approved plan active</strong>. A new coaching version appears here only after its normal approval and publication.</p> : null}
      {historyState === "loading" ? <StatusLine state="loading" message={planHistory.length > 0 ? "Refreshing approved plan versions; the last successful history remains below." : historyMessage} /> : null}
      {historyState === "error" ? <div className="history-error" role="alert"><p>{historyMessage}</p>{planHistory.length > 0 ? <p>The last successful approved history remains below.</p> : null}<button className="button button-secondary" type="button" onClick={() => void loadPlanHistory()}>Retry version history</button></div> : null}
      {lastReadAt.history ? <p className="field-help">Last successful history read: {lastReadAt.history}. This is a client read time, not plan freshness.</p> : null}
      {historyState === "success" && planHistory.length === 0 ? <p className="quiet-copy">No approved plan versions yet. Imported drafts never appear here before approval.</p> : null}
      {planHistory.length > 0 ? <div className="plan-history-list">{planHistory.map((plan, index) => {
        const approval = asRecord(plan.approval);
        const workouts = Array.isArray(plan.workouts) ? plan.workouts : [];
        const isActive = plan.status === "active" || plan.id === activePlan?.id;
        const isLatestApproved = index === 0;
        const contentVersion = coachingContentVersion(plan);
        return <details className="plan-version" key={String(plan.id)} open={false}>
          <summary><span><strong>{contentVersion ? `Coaching version ${contentVersion}` : `Approved record ${String(plan.version ?? 1)}`}</strong><small>Approval record {String(plan.version ?? 1)} · {String(plan.startsOn ?? "—")} to {String(plan.endsOn ?? "—")}</small></span><span className={`status-chip${isActive ? " status-chip--active" : ""}`}>{isActive ? "Active" : isLatestApproved ? "Latest approved" : "Retired"}</span></summary>
          <div className="plan-version-details"><dl className="summary-list"><div><dt>Status</dt><dd>{isActive ? "Active approved version" : "Available approved version"}</dd></div><div><dt>Coaching version</dt><dd>{contentVersion ?? "Not supplied"}</dd></div><div><dt>Approval record</dt><dd>{String(plan.version ?? 1)}</dd></div><div><dt>Goal snapshot</dt><dd>{String(plan.goalId ?? "—")}</dd></div><div><dt>Sessions</dt><dd>{workouts.length}</dd></div></dl>
            <p><strong>Approved rationale:</strong> {String(approval.rationale ?? "No rationale supplied.")}</p>
            {onlineMode && !isActive ? <div className="coach-actions"><button className="button button-secondary" type="button" disabled={confirmation?.phase === "pending"} onClick={(event) => openConfirmation("activate", plan, event.currentTarget)}>Make this approved plan active</button><span className="quiet-copy">No session prescription will be changed.</span></div> : null}
            <div className="plan-history-sessions">{workouts.map((value, index) => { const workout = asRecord(value); return <article key={String(workout.id ?? index)}><h3>{String(workout.title ?? "Approved session")}</h3><p>{String(workout.prescription ?? "No prescription supplied.")}</p><small>{String(workout.scheduledDate ?? "—")} · {String(workout.durationMinutes ?? "—")} min</small></article>; })}</div>
          </div>
        </details>;
      })}</div> : null}
    </section>
    {confirmation ? <div className="coach-dialog-backdrop"><section ref={confirmationModal.dialogRef} onKeyDown={confirmationModal.onKeyDown} tabIndex={-1} className="coach-dialog" role="alertdialog" aria-modal="true" aria-labelledby="plan-confirmation-title" aria-describedby="plan-confirmation-description plan-confirmation-status">
      <h2 id="plan-confirmation-title">{confirmation.snapshot.kind === "activate" ? `Make ${confirmation.snapshot.targetLabel.toLowerCase()} active?` : confirmation.snapshot.kind === "approve" ? "Activate this plan version?" : "Reject this draft?"}</h2>
      <p id="plan-confirmation-description">{confirmation.snapshot.kind === "activate" ? confirmation.snapshot.replacingPlanId ? "This will retire the reviewed active plan and make the selected approved plan the source for Home and Calendar. The approved workouts will not be edited or adapted." : "This will make the selected approved plan the source for Home and Calendar. The approved workouts will not be edited or adapted." : confirmation.snapshot.kind === "approve" ? confirmation.snapshot.replacingPlanId ? "This explicitly settles the reviewed proposed goal, retires the reviewed active plan, and activates the new immutable version for Home and Calendar." : "This explicitly settles the reviewed proposed goal and makes this immutable plan version active for Home and Calendar." : "The reviewed draft will be durably rejected. Your current active goal and plan, if any, will not change."}</p>
      {confirmation.snapshot.kind === "approve" && confirmation.snapshot.historyWasStale ? <label className="checkbox-field"><input autoFocus type="checkbox" checked={confirmation.acknowledgement} disabled={confirmation.phase !== "ready"} onChange={(event) => setConfirmation({ ...confirmation, acknowledgement: event.target.checked })} /><span>I reviewed the stale-history warning and explicitly approve using this proposal.</span></label> : null}
      {confirmation.message ? <p id="plan-confirmation-status" className={`coach-status coach-status--${confirmation.phase === "success" ? "success" : confirmation.phase === "pending" ? "loading" : confirmation.phase === "ready" ? "idle" : "error"}`} role={confirmation.phase === "pending" || confirmation.phase === "success" ? "status" : "alert"} aria-live={confirmation.phase === "pending" || confirmation.phase === "success" ? "polite" : "assertive"}>{confirmation.message}</p> : <span id="plan-confirmation-status" className="sr-only" />}
      {confirmationHistoryWarning ? <p className="coach-status coach-status--error" role="alert">{confirmationHistoryWarning}</p> : null}
      <div className="coach-actions">
        {(confirmation.phase === "ready" || confirmation.phase === "failure") ? <button autoFocus={!confirmation.snapshot.historyWasStale} className="button button-primary" type="button" disabled={!canSubmitConfirmation(confirmation)} onClick={() => void confirmPlanAction()}>Confirm {confirmation.snapshot.kind === "activate" ? "activation" : confirmation.snapshot.kind}</button> : null}
        {(confirmation.phase === "conflict" || confirmation.phase === "uncertain") ? <button className="button button-secondary" type="button" onClick={() => void reconcileConfirmation()}>Check current Plan</button> : null}
        {confirmationRecoveryReady ? <button className="button button-primary" type="button" onClick={returnToReview}>Return to review</button> : null}
        {confirmationHistoryWarning ? <button className="button button-secondary" type="button" onClick={() => void refreshHistoryAfterConfirmedWrite()}>Retry version history</button> : null}
        {confirmation.phase !== "pending" ? <button className="button button-secondary" type="button" onClick={closeConfirmation}>{confirmation.phase === "success" ? "Close" : "Cancel"}</button> : null}
      </div>
    </section></div> : null}
  </CoachShell>;
}

type SessionAmendDraft = {
  session: CalendarSessionView;
  title: string;
  purpose: string;
  prescription: string;
  durationMinutes: string;
  distanceMeters: string;
  intensityRpe: string;
  startTime: string;
  cautions: string;
  reason: string;
};

function amendmentDraft(session: CalendarSessionView): SessionAmendDraft {
  return {
    session,
    title: session.title,
    purpose: session.purpose,
    prescription: session.prescription,
    durationMinutes: String(session.durationMinutes),
    distanceMeters: session.distanceMeters === undefined ? "" : String(session.distanceMeters),
    intensityRpe: session.intensityRpe === undefined ? "" : String(session.intensityRpe),
    startTime: session.startTime ?? "",
    cautions: session.cautions.join("\n"),
    reason: "",
  };
}

function sessionAmendmentChanges(draft: SessionAmendDraft): JsonRecord {
  const current = draft.session;
  const cautions = draft.cautions.split("\n").map((value) => value.trim()).filter(Boolean);
  const durationMinutes = Number(draft.durationMinutes);
  const distanceMeters = draft.distanceMeters === "" ? null : Number(draft.distanceMeters);
  const intensityRpe = draft.intensityRpe === "" ? null : Number(draft.intensityRpe);
  const changes: JsonRecord = {};
  if (draft.title.trim() !== current.title) changes.title = draft.title.trim();
  if (draft.purpose.trim() !== current.purpose) changes.purpose = draft.purpose.trim();
  if (draft.prescription.trim() !== current.prescription) changes.prescription = draft.prescription.trim();
  if (durationMinutes !== current.durationMinutes) changes.durationMinutes = durationMinutes;
  if (distanceMeters !== (current.distanceMeters ?? null)) changes.distanceMeters = distanceMeters;
  if (intensityRpe !== (current.intensityRpe ?? null)) changes.intensityRpe = intensityRpe;
  if ((draft.startTime || null) !== (current.startTime ?? null)) changes.startTime = draft.startTime || null;
  if (JSON.stringify(cautions) !== JSON.stringify(current.cautions)) changes.cautions = cautions;
  return changes;
}

function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatPace(secondsPerKm: number) {
  const minutes = Math.floor(secondsPerKm / 60);
  const seconds = Math.round(secondsPerKm % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

const pickerMonth = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const noSessions: CalendarSessionView[] = [];
const noActivities: CalendarActivityView[] = [];

function parseMonth(value: unknown, range: { from: string; to: string }): CalendarSnapshot {
  const data = calendarRouteDataSchema.parse(value);
  if (data.from !== range.from || data.to !== range.to) throw new Error("Unexpected date range");
  const timezone = data.timezone ?? timezoneDefault;
  localDateInTimezone(timezone); // Reject invalid zones before replacing a usable snapshot.
  return {
    timezone,
    planVersion: data.planVersion,
    monthContext: data.monthContext,
    weekPurposes: data.weekPurposes,
    planId: data.planId,
    sessions: normalizeCalendarSessions(data),
    activities: normalizeCalendarActivities(data),
    activitiesReadStatus: calendarActivitiesReadStatus(data),
    planReadStatus: data.planReadStatus,
    scheduleReadStatus: data.scheduleReadStatus,
  };
}

function PeriodPurpose({ entry, planId, planVersion }: {
  entry: NonNullable<CalendarSnapshot["weekPurposes"]>[number] |
    { month: string; purpose: string | null; revision: number; editable: boolean };
  planId: string;
  planVersion: number;
}) {
  const monthly = "month" in entry;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(purpose: string | null) {
    setSaving(true);
    setError("");
    try {
      await apiRequest("/api/v1/coaching/calendar", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId, planVersion, ...(monthly ? { month: entry.month } : { monday: entry.monday }), revision: entry.revision, purpose }),
      });
      setDraft(null);
      window.dispatchEvent(new Event("plan-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save purpose.");
    } finally { setSaving(false); }
  }
  return <div className="week-purpose">
    {draft === null ? <>
      <b>{monthly ? "Month focus" : entry.purpose ? "Your purpose · " : "Plan focus · "}</b>{monthly && " "}{entry.purpose ?? (monthly ? "Not set" : entry.focus)}
      {entry.editable && <button type="button" onClick={() => { setError(""); setDraft(entry.purpose ?? ""); }}>Edit purpose</button>}
    </> : <form onSubmit={event => { event.preventDefault(); if (draft.trim()) void save(draft.trim()); }}>
      <input aria-label={monthly ? "Month purpose" : "Week purpose"} autoFocus value={draft} maxLength={120} required disabled={saving} onChange={event => setDraft(event.target.value)} />
      <button disabled={saving || !draft.trim()}>Save</button>
      {entry.purpose && <button type="button" disabled={saving} onClick={() => void save(null)}>{monthly ? "Clear purpose" : "Use plan focus"}</button>}
      <button type="button" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
      {error && <div role="alert">{error}</div>}
    </form>}
  </div>;
}

function PeriodProgress({ monthly = false, progress, totals, planLabel, comparable, missingPlan }: {
  monthly?: boolean;
  progress: ReturnType<typeof periodProgress>;
  totals: ReturnType<typeof calculateCalendarTotals>;
  planLabel: string;
  comparable: boolean;
  missingPlan: string;
}) {
  const { matched, due, planned, extra, recorded } = progress;
  const ascent = (row: typeof matched) => !row.coverage ? "Unknown" :
    `${Math.round(row.ascent)} m${row.coverage < row.count ? ` (partial, ${row.coverage}/${row.count})` : ""}`;
  const km = (meters: number) => Number((meters / 1000).toFixed(2));
  function metric(label: string, unit: string, total: number, value: number, goal: number | null, full: number | null) {
    const show = (n: number) => String(unit === " km" ? km(n) : Number(n.toFixed(1)));
    const comparison = comparable && goal !== null && goal > 0
      ? `${show(value)}/${show(goal)}${unit || " due"} · ${Math.round(100 * value / goal)}%` : null;
    return <tr>
      <th scope="row"><b>{label}</b>
        {comparison && goal !== null && <>
          <progress
            aria-label={`${label} matched against due`}
            aria-valuetext={comparison}
            max={goal}
            value={Math.min(goal, value)}
            className={value > goal ? "over-target" : undefined}
            style={value > goal ? { "--target-share": `${100 * goal / value}%` } as React.CSSProperties : undefined}
          />
          <small>{comparison}</small>
        </>}
      </th>
      <td>{totals.recorded.complete ? show(total) + unit : "Unavailable"}
        {comparable && <small>{show(value)}{unit} matched</small>}
      </td>
      <td data-plan={planLabel}>{missingPlan || (full === null ? "Incomplete" : show(full) + unit)}
        {comparable && <small>{goal === null ? "Due target incomplete" : show(goal) + unit + " due so far"}</small>}
      </td>
    </tr>;
  }
  return <details className="week-details">
    <summary>Details</summary>
    <table aria-label={monthly ? "Monthly training details" : "Weekly training details"}>
      <thead><tr><th scope="col">Metric</th><th scope="col">Recorded</th><th scope="col">{planLabel} · Full {monthly ? "month" : "week"}</th></tr></thead>
      <tbody>
        {metric("Activities", "", totals.recorded.activityCount, matched.count, due.count, planned.count)}
        {metric("Duration", " min", totals.recorded.durationSeconds / 60, matched.minutes, due.minutes, planned.minutes)}
        {metric("Distance", " km", totals.recorded.distanceMeters, matched.meters, due.meters, planned.meters)}
        <tr><th scope="row"><b>Elevation</b></th>
          <td>{totals.recorded.complete ? ascent(recorded) : "Unavailable"}
            {comparable && <small>{ascent(matched)} matched</small>}
          </td>
          <td data-plan={planLabel}>{missingPlan || "Not set"}{!missingPlan && <small>No planned target</small>}</td>
        </tr>
      </tbody>
    </table>
    {comparable && extra.count > 0 && <p><b>Extra activity</b> · {extra.count} {extra.count === 1 ? "run" : "runs"} · {km(extra.meters)} km · {Number(extra.minutes.toFixed(1))} min · {ascent(extra)} ascent</p>}
    {comparable && <p>Progress compares matched activity with {monthly ? "this month’s" : "the"} plan due so far.</p>}
    {planLabel === "Approved source" && <p>Approved source for reference only. Effective schedule unavailable.</p>}
  </details>;
}

export function CalendarPage({ initialDate, focusSessionId, focusActivityId, focusPlanId, invalidReference = false, initialHistory = false, onlineMode = false }: { initialDate?: string; focusSessionId?: string; focusActivityId?: string; focusPlanId?: string; invalidReference?: boolean; initialHistory?: boolean; onlineMode?: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<"month" | "history">(initialHistory ? "history" : "month");
  const [returnPath, setReturnPath] = useState<string | null>(null);
  const localItemEntry = useRef(false);
  const openHistory = useRef(initialHistory);
  const historyRecoveryId = useRef<string | undefined>();
  const sourceRecoveryId = useRef<string | undefined>();
  const selectedPlanId = useRef(focusPlanId);
  const sourceReturnTo = useRef<string | undefined>();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const recovery = readRecoveryContext(params.get("recovery"));
    if (recovery?.kind === "training") historyRecoveryId.current = recovery.id;
    else if (recovery?.kind === "home" || recovery?.kind === "coach") sourceRecoveryId.current = recovery.id;
    const explicit = params.get("returnTo");
    const validated = explicit ? safeRecoveryPath(explicit, "") : "";
    if (validated === "/dashboard" || validated === "/dashboard/coach") sourceReturnTo.current = validated;
    if (recovery?.kind === "home" || recovery?.kind === "coach") setReturnPath(recoveryReturnHref(recovery, recovery.kind === "home" ? "/dashboard" : "/dashboard/coach"));
    else if (validated && validated.split("?")[0] !== "/dashboard/calendar") setReturnPath(validated);
  }, []);

  const { calendarMonthSummaryEnabled } = useDashboardFeatures();
  const [compactCalendar, setCompactCalendar] = useState(false);
  const { calendar, registrations } = useHomeData();
  const [restored] = useState(() => !initialDate && !focusSessionId && !focusActivityId ? calendar.view : undefined);
  const [anchorDate, setAnchorDate] = useState(() => initialDate ?? restored?.anchor ?? localDateInTimezone(calendar.view?.timezone ?? timezoneDefault));
  const [selectedDate, setSelectedDate] = useState(restored?.selected ?? anchorDate);
  const initialDateResolved = useRef(Boolean(initialDate || restored || focusActivityId || focusSessionId));
  const month = anchorDate.slice(0, 7);
  const resource = useMemo(() => calendar.month(calendarMonthRange(month + "-01"), parseMonth), [calendar, month]);
  const { data, error, refresh } = useHomeResource(resource);
  const registration = useHomeResource(registrations, onlineMode);
  const races = (registration.data ?? []).filter(r => r.planId === data?.planId);
  const matchingRace = (session: CalendarSessionView) => races.find(r =>
    r.sessionId === session.id && r.prescribedDate === session.prescribedDate &&
    r.date === session.effectiveDate && session.kind === "run" && session.status !== "skipped");
  const { data: plan, error: planError } = useHomeResource(calendar.plan);
  const { data: staleMessage } = useHomeResource(calendar.context);
  const planRange = planError ? null : plan;
  const planTimezone = data?.timezone ?? calendar.view?.timezone ?? timezoneDefault;
  const today = localDateInTimezone(planTimezone);
  const range = useMemo(() => calendarMonthRange(month + "-01", planTimezone), [month, planTimezone]);
  const state = data ? "success" : error ? "error" : "loading";
  const message = !error ? "Loading the approved schedule…" : data
    ? "Could not refresh the calendar. Showing the previous schedule."
    : "The approved schedule is temporarily unavailable.";
  const [, setDateTick] = useState(0);
  const [activityDetailRetry, setActivityDetailRetry] = useState(0);
  const focusedRecordRef = useRef<string | null>(null);
  const focusedActivityRef = useRef<string | null>(null);
  const entryPositioned = useRef(false);
  const entryPositioningCancelled = useRef(false);
  const requestedPositionDate = useRef<string | null>(restored?.selected ?? initialDate ?? null);
  const sessions = data?.sessions ?? noSessions;
  const activities = data?.activities ?? noActivities;
  const activitiesReadStatus = data?.activitiesReadStatus ?? "unavailable";
  const planReadStatus = data?.planReadStatus ?? "unavailable";
  const scheduleReadStatus = data?.scheduleReadStatus ?? "unavailable";
  const rangeAnnouncement = data ? `${range.monthLabel}, ${formatCoachingDate(range.from, planTimezone)} to ${formatCoachingDate(range.to, planTimezone)}` : "";
  const [recordDisclosures, setRecordDisclosures] = useState<Record<string, { telemetry: boolean; splits: boolean; route: boolean }>>({});
  useEffect(() => {
    const prior = readRecoveryContext(new URLSearchParams(window.location.search).get("recovery"));
    if (prior?.activityId && prior.optionalDisclosures) setRecordDisclosures(current => ({ ...current, [prior.activityId!]: { telemetry: prior.optionalDisclosures!.telemetry === true, splits: prior.optionalDisclosures!.splits !== false, route: prior.optionalDisclosures!.route === true } }));
  }, []);
  const [activityDetails, setActivityDetails] = useState<Record<string, ActivityDetailState>>({});
  const activityDetailsRef = useRef(activityDetails);
  activityDetailsRef.current = activityDetails;
  const [selectedDetail, setSelectedDetail] = useState<CalendarDetail | null>(focusActivityId ? { kind: "activity", id: focusActivityId, date: anchorDate } : focusSessionId ? { kind: "session", id: focusSessionId, date: anchorDate } : null);
  const [selectedCalendarActivity, setSelectedCalendarActivity] = useState<string | null>(focusActivityId ?? null);
  const [sessionLookupError, setSessionLookupError] = useState<string | null>(null);
  const [sessionLookupRetry, setSessionLookupRetry] = useState(0);
  const [focusMessage, setFocusMessage] = useState<string | undefined>();
  const [actionState, setActionState] = useState<RequestState>("idle");
  const [actionMessage, setActionMessage] = useState<string>();
  const [amendDraft, setAmendDraft] = useState<SessionAmendDraft | null>(null);
  const [pending, setPending] = useState<{
    session: CalendarSessionView;
    operation: "reschedule" | "skip" | "restore";
    date?: string;
    reason: string;
    warnings: string[];
    blocksConfirmation?: boolean;
  } | null>(null);
  const pendingLauncherRef = useRef<HTMLElement | null>(null);
  const amendmentLauncherRef = useRef<HTMLElement | null>(null);
  const detailLauncherRef = useRef<HTMLElement | null>(null);
  const lastCalendarActivityId = useRef<string | null>(null);
  const activityLauncherRef = useRef<HTMLButtonElement | null>(null);
  const dayDialogScroll = useRef(0);
  const activityBackRef = useRef<HTMLButtonElement | null>(null);
  const pendingModal = useModalKeyboard<HTMLFormElement>(Boolean(pending), () => {
    if (actionState !== "loading") setPending(null);
  }, pendingLauncherRef);
  const amendmentModal = useModalKeyboard<HTMLElement>(Boolean(amendDraft), () => {
    if (actionState !== "loading") setAmendDraft(null);
  }, amendmentLauncherRef);
  const detailModal = useModalKeyboard<HTMLElement>(Boolean(selectedDetail), closeItem, detailLauncherRef, () => document.getElementById(`calendar-day-${selectedDate}`) ?? document.getElementById("calendar-page-title"), true);
  function closeItem() {
    // Let popstate close a pushed detail entry. Clearing state first would let
    // the URL synchronization effect erase that entry before browser Forward.
    if (localItemEntry.current) { localItemEntry.current = false; window.history.back(); return; }
    setSelectedCalendarActivity(null);
    setSelectedDetail(null);
    if (returnPath) { router.push(returnPath); return; }
    const url = new URL(window.location.href);
    for (const key of ["activityId", "plannedSessionId", "session", "planId", "returnTo", "recovery"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url.pathname + (url.search ? url.search : ""));
  }
  useEffect(() => {
    const handleBack = () => {
      const params = new URLSearchParams(window.location.search);
      const activity = params.get("activityId");
      const session = params.get("plannedSessionId") ?? params.get("session");
      selectedPlanId.current = params.get("planId") ?? undefined;
      const date = params.get("date");
      if (date && validCalendarDate(date)) { setAnchorDate(date); setSelectedDate(date); }
      localItemEntry.current = Boolean(window.history.state?.calendarItem);
      if (activity && calendarRecordId.test(activity)) { setSelectedCalendarActivity(activity); setSelectedDetail({ kind: "activity", id: activity, date: date ?? selectedDate }); }
      else if (session && calendarRecordId.test(session)) { setSelectedCalendarActivity(null); setSelectedDetail({ kind: "session", id: session, date: date ?? selectedDate }); }
      else { localItemEntry.current = false; setSelectedCalendarActivity(null); setSelectedDetail(null); }
      const nextView = params.get("view") === "history" ? "history" : "month";
      openHistory.current = nextView === "history"; setView(nextView);
    };
    window.addEventListener("popstate", handleBack);
    return () => window.removeEventListener("popstate", handleBack);
  }, [selectedDate]);
  function switchView(nextView: "month" | "history") {
    openHistory.current = nextView === "history"; setView(nextView);
    const url = new URL(window.location.href);
    if (nextView === "history") url.searchParams.set("view", "history"); else url.searchParams.delete("view");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }
  useEffect(() => {
    // Correct the initial guess only once, after the plan's timezone is known.
    if (data && !initialDateResolved.current) {
      initialDateResolved.current = true;
      if (today !== anchorDate) {
        setAnchorDate(today);
        setSelectedDate(today);
        return;
      }
    }
    if (data || initialDateResolved.current) {
      calendar.remember({ anchor: anchorDate, selected: selectedDate, timezone: planTimezone }, resource);
    }
  }, [calendar, resource, data, today, anchorDate, selectedDate, planTimezone]);

  useEffect(() => {
    const cancelEntryPositioning = () => { entryPositioningCancelled.current = true; };
    window.addEventListener("wheel", cancelEntryPositioning, { passive: true });
    window.addEventListener("touchstart", cancelEntryPositioning, { passive: true });
    window.addEventListener("pointerdown", cancelEntryPositioning, { passive: true });
    window.addEventListener("keydown", cancelEntryPositioning);
    return () => {
      window.removeEventListener("wheel", cancelEntryPositioning);
      window.removeEventListener("touchstart", cancelEntryPositioning);
      window.removeEventListener("pointerdown", cancelEntryPositioning);
      window.removeEventListener("keydown", cancelEntryPositioning);
    };
  }, []);

  useEffect(() => {
    const updateStickyHeights = () => {
      const topnav = document.querySelector<HTMLElement>(".shared-topnav");
      const controls = document.querySelector<HTMLElement>(".calendar-controls");
      const style = document.documentElement.style;
      style.setProperty("--calendar-nav-height", `${topnav?.getBoundingClientRect().height ?? 0}px`);
      style.setProperty("--calendar-controls-height", `${controls?.getBoundingClientRect().height ?? 0}px`);
    };
    updateStickyHeights();
    const observer = new ResizeObserver(updateStickyHeights);
    const topnav = document.querySelector<HTMLElement>(".shared-topnav");
    const controls = document.querySelector<HTMLElement>(".calendar-controls");
    if (topnav) observer.observe(topnav);
    if (controls) observer.observe(controls);
    window.addEventListener("resize", updateStickyHeights);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateStickyHeights);
      document.documentElement.style.removeProperty("--calendar-nav-height");
      document.documentElement.style.removeProperty("--calendar-controls-height");
    };
  }, [view]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1199px)");
    const update = () => {
      setCompactCalendar(media.matches);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!data || !initialDateResolved.current) return;
    const params = new URLSearchParams(window.location.search);
    if (selectedDate !== today || initialDate || params.has("date")) params.set("date", selectedDate);
    if (!selectedDetail) { params.delete("session"); params.delete("plannedSessionId"); params.delete("activityId"); params.delete("planId"); }
    else if (selectedCalendarActivity) { params.set("activityId", selectedCalendarActivity); params.delete("session"); params.delete("plannedSessionId"); params.delete("planId"); }
    else if (selectedDetail.kind === "session") { params.set("plannedSessionId", selectedDetail.id); if (selectedPlanId.current) params.set("planId", selectedPlanId.current); params.delete("session"); params.delete("activityId"); }
    else { params.delete("activityId"); params.delete("plannedSessionId"); params.delete("session"); params.delete("planId"); }
    const query = params.toString();
    if (query !== window.location.search.slice(1)) {
      window.history.replaceState(window.history.state, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
    }
  }, [data, selectedDate, selectedDetail, selectedCalendarActivity, today, initialDate]);

  useEffect(() => {
    const refresh = () => setDateTick((value) => value + 1);
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => {
    if (!selectedDetail) return;
    const releaseScrollLock = acquireBodyScrollLock();
    // A successful retry can remove the focused control. Escape must still close
    // the active details when focus temporarily falls back to the document.
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeItem();
      }
    };
    window.addEventListener("keydown", escape);
    return () => { releaseScrollLock(); window.removeEventListener("keydown", escape); };
  }, [selectedDetail, returnPath]);

  useEffect(() => {
    const open = Boolean(selectedDetail || pending || amendDraft);
    const content = document.querySelector<HTMLElement>(".coaching-content--calendar");
    const navigation = Array.from(document.querySelectorAll<HTMLElement>(".dashboard-nav, .shared-topnav, .shared-mobile-nav, .dashboard-skip-link"));
    if (!open || !content) return;
    const background = Array.from(content.children).filter((element) => !element.classList.contains("coach-dialog-backdrop")) as HTMLElement[];
    const priorInert = new Map<HTMLElement, boolean>([...background, ...navigation].map((element) => [element, element.inert]));
    background.forEach((element) => { element.inert = true; });
    navigation.forEach((element) => { element.inert = true; });
    return () => {
      priorInert.forEach((wasInert, element) => { element.inert = wasInert; });
    };
  }, [selectedDetail, pending, amendDraft]);

  useEffect(() => {
    if (state !== "success" || selectedDetail?.kind !== "session") return;
    const requestedId = selectedDetail.id;
    if (selectedPlanId.current && data && data.planId !== selectedPlanId.current) {
      setSessionLookupError("This session belongs to a different approved plan. No replacement session was selected."); return;
    }
    const session = sessions.find((candidate) => candidate.id === requestedId);
    if (session) {
      setSessionLookupError(null);
      if (selectedDetail.date !== session.effectiveDate) {
        setSelectedDetail({ kind: "session", id: requestedId, date: session.effectiveDate });
        setSelectedDate(session.effectiveDate); setAnchorDate(session.effectiveDate);
      }
      return;
    }
    const request = new AbortController();
    setSessionLookupError(null);
    void (async () => {
      try {
        const response = await fetch(`/api/v1/coaching/calendar/sessions/${encodeURIComponent(requestedId)}${selectedPlanId.current ? "?planId=" + encodeURIComponent(selectedPlanId.current) : ""}`, { signal: request.signal, cache: "no-store" });
        const value = unwrap(await response.json());
        if (!response.ok || value.id !== requestedId || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
          throw new Error(response.status === 404 ? "This planned session is no longer available in the active plan." : "The planned session could not be loaded. Retry to check its current date.");
        }
        if (request.signal.aborted) return;
        if (value.date.slice(0, 7) === month) throw new Error("This planned session could not be verified in the calendar.");
        setSelectedDetail({ kind: "session", id: requestedId, date: value.date });
        setSelectedDate(value.date); setAnchorDate(value.date);
      } catch (error) {
        if (!request.signal.aborted) setSessionLookupError(error instanceof Error ? error.message : "The planned session could not be loaded.");
      }
    })();
    return () => request.abort();
  }, [state, data?.planId, selectedDetail, sessions, month, sessionLookupRetry]);

  useEffect(() => {
    if (state !== "success" || (entryPositioned.current && !requestedPositionDate.current) || entryPositioningCancelled.current) return;
    const requestedDate = requestedPositionDate.current;
    const explicitDate = initialDate;
    if (!requestedDate && !explicitDate && (planReadStatus === "unavailable" || focusSessionId)) return;
    const positionDate = requestedDate ?? (explicitDate ? initialDate : today);
    if (!positionDate.startsWith(range.month)) return;
    const frame = window.requestAnimationFrame(() => {
      const day = document.getElementById(`calendar-day-${positionDate}`);
      const week = day?.closest<HTMLElement>(".calendar-week-row");
      if (week) {
        const dateCell = document.getElementById(`calendar-day-${positionDate}`);
        const navHeight = document.querySelector<HTMLElement>(".shared-topnav")?.getBoundingClientRect().height ?? 0;
        const controlsHeight = document.querySelector<HTMLElement>(".calendar-controls")?.getBoundingClientRect().height ?? 0;
        const weekdayHeight = document.querySelector<HTMLElement>(".calendar-weekday-headings")?.getBoundingClientRect().height ?? 0;
        const bottomNavHeight = document.querySelector<HTMLElement>(".shared-mobile-nav")?.getBoundingClientRect().height ?? 0;
        const topInset = navHeight + controlsHeight + weekdayHeight;
        const bottomInset = bottomNavHeight + 12;
        const rowRect = week.getBoundingClientRect();
        const dateRect = dateCell?.getBoundingClientRect();
        let delta = 0;
        if (rowRect.top < topInset || rowRect.bottom > window.innerHeight - bottomInset) {
          if (rowRect.height <= window.innerHeight - topInset - bottomInset) delta = rowRect.top - topInset;
          else if (dateRect && dateRect.top < topInset) delta = dateRect.top - topInset;
          else if (dateRect && dateRect.bottom > window.innerHeight - bottomInset) delta = dateRect.bottom - (window.innerHeight - bottomInset);
        }
        if (delta !== 0) window.scrollBy({ top: delta, behavior: "instant" });
        entryPositioned.current = true;
        requestedPositionDate.current = null;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [state, planReadStatus, focusSessionId, initialDate, today, range.month, selectedDate]);

  useEffect(() => {
    if (!selectedCalendarActivity) return;
    const invalidate = () => {
      setActivityDetails(current => { const next = { ...current }; delete next[selectedCalendarActivity]; return next; });
      setActivityDetailRetry(value => value + 1);
    };
    window.addEventListener("activity-sync-complete", invalidate);
    window.addEventListener("activities-changed", invalidate);
    return () => { window.removeEventListener("activity-sync-complete", invalidate); window.removeEventListener("activities-changed", invalidate); };
  }, [selectedCalendarActivity]);

  useEffect(() => {
    if (!selectedCalendarActivity) return;
    const activityId = selectedCalendarActivity;
    if (activityDetailsRef.current[activityId]?.status === "success") return;
    const request = new AbortController();
    setActivityDetails((current) => ({ ...current, [activityId]: { status: "loading" } }));
    void (async () => {
      try {
        const response = await fetch(`/api/v1/activities/${encodeURIComponent(activityId)}`, { signal: request.signal });
        const data = await readActivityDetailResponse(response);
        if (data.activity.id !== activityId) throw new Error("The activity could not be loaded safely.");
        if (!request.signal.aborted) setActivityDetails((current) => ({ ...current, [activityId]: { status: "success", activity: data.activity } }));
      } catch (error) {
        if (!request.signal.aborted) setActivityDetails((current) => ({ ...current, [activityId]: { status: "error", error: error instanceof ActivityApiError && error.status === 404 ? "This activity is no longer available. It was not replaced with another record." : error instanceof ActivityApiError && error.status === 503 ? "Activity details are temporarily unavailable. Try again without losing your place." : error instanceof ActivityApiError && error.code === "MALFORMED_RESPONSE" ? "Activity details could not be read safely. Try again." : "The activity could not be loaded safely." } }));
      }
    })();
    return () => request.abort();
  }, [selectedCalendarActivity, activityDetailRetry]);

  useEffect(() => {
    if (!selectedCalendarActivity || selectedDetail?.kind !== "activity") return;
    const activity = activityDetails[selectedCalendarActivity]?.activity;
    if (!activity) return;
    const date = localDateInTimezone(planTimezone, new Date(activity.occurredAt));
    if (selectedDetail.date !== date || selectedDate !== date) { setSelectedDetail({ kind: "activity", id: selectedCalendarActivity, date }); setSelectedDate(date); setAnchorDate(date); }
  }, [selectedCalendarActivity, selectedDetail, activityDetails, planTimezone, selectedDate]);

  useEffect(() => {
    if (!selectedDetail || selectedDetail.kind === "day") { focusedRecordRef.current = null; return; }
    const key = `${selectedDetail.kind}:${selectedDetail.id}`;
    if (focusedRecordRef.current === key) return;
    const target = document.getElementById(selectedDetail.kind === "session" ? `session-${selectedDetail.id}` : `calendar-record-${selectedDetail.id}`);
    if (!target) return;
    const frame = window.requestAnimationFrame(() => { focusedRecordRef.current = key; target.focus({ preventScroll: true }); });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedDetail, activityDetails, sessions]);

  useEffect(() => {
    if (!selectedCalendarActivity) { focusedActivityRef.current = null; return; }
    if (activityDetails[selectedCalendarActivity]?.status !== "success" || focusedActivityRef.current === selectedCalendarActivity || selectedDetail?.kind === "day") return;
    focusedActivityRef.current = selectedCalendarActivity;
    requestAnimationFrame(() => document.getElementById("calendar-activity-detail-title")?.focus({ preventScroll: true }));
  }, [selectedCalendarActivity, selectedDetail, activityDetails]);

  function chooseDate(date: string, positionWeek = false) {
    initialDateResolved.current = true;
    if (positionWeek) {
      requestedPositionDate.current = date;
      entryPositioningCancelled.current = false;
    }
    setSelectedDate(date);
    setAnchorDate(date);
    setFocusMessage(undefined);
  }

  function openRecord(kind: "session" | "activity", id: string, date: string, launcher: HTMLButtonElement, recoveryId?: string) {
    detailLauncherRef.current = launcher;
    focusedRecordRef.current = null;
    setSelectedDate(date);
    if (recoveryId) historyRecoveryId.current = recoveryId;
    selectedPlanId.current = kind === "session" ? data?.planId : undefined;
    const url = calendarItemHref({ type: kind, id, planId: selectedPlanId.current }, { date, view: openHistory.current ? "history" : undefined, recovery: recoveryId });
    window.history.pushState({ ...window.history.state, calendarItem: true }, "", url);
    localItemEntry.current = true;
    if (kind === "activity") { lastCalendarActivityId.current = id; activityLauncherRef.current = null; dayDialogScroll.current = 0; setSelectedDetail(openHistory.current ? { kind: "activity", id, date } : { kind: "day", date }); setSelectedCalendarActivity(id); }
    else setSelectedDetail({ kind, id, date });
    if (date.slice(0, 7) !== month) setAnchorDate(date);
  }

  function handleCalendarKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.currentTarget !== event.target || selectedDetail) return;
    if (event.key === "PageUp") { event.preventDefault(); moveMonth(-1); }
    if (event.key === "PageDown") { event.preventDefault(); moveMonth(1); }
  }

  function moveMonth(offset: number) {
    if (selectedDetail) return;
    initialDateResolved.current = true;
    const date = new Date(Date.UTC(Number(anchorDate.slice(0, 4)), Number(anchorDate.slice(5, 7)) - 1 + offset, 1));
    const firstDate = date.toISOString().slice(0, 10);
    requestedPositionDate.current = firstDate;
    entryPositioningCancelled.current = false;
    setAnchorDate(firstDate);
    setSelectedDate(firstDate);
    setFocusMessage(undefined);
    setSelectedDetail(null);
  }

  async function confirmEdit() {
    if (!pending) return;
    const reason = pending.reason.trim();
    if (!reason) { setActionState("error"); setActionMessage("Give a reason before confirming this change."); return; }
    setActionState("loading"); setActionMessage(`Saving ${pending.operation}…`);
    try {
      await apiRequest(`/api/v1/coaching/calendar/sessions/${encodeURIComponent(pending.session.id)}/edits`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          operation: pending.operation, expectedRevision: pending.session.revision,
          reason,
          ...(pending.operation === "reschedule" ? { date: pending.date } : {}),
        }),
      });
      window.dispatchEvent(new Event("plan-changed"));
      setPending(null); setActionState("success"); setActionMessage("Change saved with its reason. The approved source remains unchanged.");
    } catch (error) {
      const code = (error as Error & { code?: string }).code;
      setPending(null); setActionState("error");
      setActionMessage(code === "REVISION_CONFLICT" || code === "CONFLICT"
        ? "This session changed elsewhere. Reload the calendar and review its latest values before trying again."
        : error instanceof Error ? error.message : "Calendar edit could not be saved.");
    }
  }

  async function confirmAmendment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!amendDraft) return;
    const reason = amendDraft.reason.trim();
    if (!reason) { setActionState("error"); setActionMessage("Give a reason before saving this amendment."); return; }
    const current = amendDraft.session;
    const changes = sessionAmendmentChanges(amendDraft);
    if (Object.keys(changes).length === 0) {
      setActionState("error"); setActionMessage("Change at least one session detail before saving."); return;
    }
    setActionState("loading"); setActionMessage("Saving the reasoned session amendment…");
    try {
      await apiRequest(`/api/v1/coaching/calendar/sessions/${encodeURIComponent(current.id)}/edits`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "amend", expectedRevision: current.revision, reason, changes }),
      });
      window.dispatchEvent(new Event("plan-changed"));
      setAmendDraft(null); setActionState("success");
      setActionMessage("Session amended. The approved source and your reason are preserved for later coaching review.");
    } catch (error) {
      const code = (error as Error & { code?: string }).code;
      setAmendDraft(null); setActionState("error");
      setActionMessage(code === "REVISION_CONFLICT" || code === "CONFLICT"
        ? "This session changed elsewhere. Reload the calendar and review its latest values before trying again."
        : error instanceof Error ? error.message : "The session amendment could not be saved.");
    }
  }

  const firstEditableDate = (() => {
    const date = new Date(`${today}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  })();

  function modalReturnTarget(fallback: HTMLElement) {
    return selectedDetail ? detailLauncherRef.current ?? fallback : fallback;
  }

  function reviewMove(session: CalendarSessionView, launcher: HTMLElement) {
    const input = document.getElementById(`move-${session.id}`) as HTMLInputElement | null;
    const date = input?.value || session.effectiveDate;
    const rangeWarning = planRange
      ? outOfPlanRangeWarning(date, planRange)
      : "The approved plan range could not be verified. Retry the calendar before moving this session.";
    const warnings = [sameDayConflictWarning(sessions, session.id, date), rangeWarning]
      .filter((warning): warning is string => Boolean(warning));
    pendingLauncherRef.current = modalReturnTarget(launcher);
    localItemEntry.current = false; setSelectedDetail(null);
    setPending({ session, operation: "reschedule", date, reason: "", warnings, blocksConfirmation: Boolean(rangeWarning) });
  }

  function renderSessionCard(session: CalendarSessionView, includeId = true) {
    const isToday = session.effectiveDate === today;
    const verifiedOverlay = !session.warnings.some((warning) => /projection.*unavailable|approved plan source/i.test(warning));
    const isFuture = !session.completion && verifiedOverlay && canAmendFutureSession(session, today);
    const canRecordPastSkip = !session.completion && verifiedOverlay && canRecordPastSessionSkip(session, today);
    const original = session.original;
    const originalTarget = [
      original.distanceMeters ? `${Number((original.distanceMeters / 1000).toFixed(2))} km` : null,
      original.durationMinutes ? `${original.durationMinutes} min` : null,
      original.intensityRpe ? `RPE ${original.intensityRpe}` : null,
    ].filter(Boolean).join(" · ") || "Follow the approved prescription";
    return <article className={`session-card${isToday ? " session-card--today" : ""}`} id={includeId ? `session-${session.id}` : undefined} tabIndex={-1} key={session.id}>
      <div className="session-card-top"><div><p className="eyebrow">{session.kind.replace("_", " ")} · {session.completion ? "Completed" : session.status}</p>{isToday ? <span className="today-marker">Today</span> : null}</div><time dateTime={session.effectiveDate}>{formatCoachingDate(session.effectiveDate)}</time></div>
      <h3>{session.title}</h3><p><strong>Current purpose:</strong> {session.purpose}</p>
      <p className="session-prescription"><strong>Current prescription:</strong> {session.prescription}</p>
      <p><strong>Current target:</strong> {formatSessionTarget(session)}</p>
      <p className="adjustment-cue">{formatAdjustmentCue(session)}</p>{onlineMode ? <Link className="button button-secondary calendar-coach-action" href={coachItemHref({ type: "session", id: session.id, planId: data?.planId }, calendarItemHref({ type: "session", id: session.id, planId: data?.planId }, { date: session.effectiveDate, view: view === "history" ? "history" : undefined, recovery: view === "history" ? historyRecoveryId.current : sourceRecoveryId.current, returnTo: sourceReturnTo.current }))}>Ask AI Coach about this planned session</Link> : null}
      <dl>
        <div><dt>Start</dt><dd>{session.startTime ?? "Flexible"}</dd></div>
        <div><dt>Prescribed date</dt><dd>{formatCoachingDate(session.prescribedDate)}</dd></div>
        <div><dt>Effective date</dt><dd>{formatCoachingDate(session.effectiveDate)}</dd></div>
        <div><dt>Cautions</dt><dd>{session.cautions.length > 0 ? session.cautions.join("; ") : "None supplied"}</dd></div>
      </dl>
      <details className="session-source"><summary>Approved source prescription</summary><div><strong>{original.title}</strong><p>{original.purpose}</p><p>{original.prescription}</p><small>{originalTarget} · prescribed {formatCoachingDate(original.scheduledDate, planTimezone)}</small></div></details>
      {session.amendments.length > 0 ? <details className="session-history"><summary>Change history ({session.amendments.length})</summary><ol>{session.amendments.map((amendment) => <li key={amendment.id}><strong>{changeHistoryLabel(amendment)}</strong><span>{amendment.reason}</span>{amendment.changedAt ? <time dateTime={amendment.changedAt}>{new Date(amendment.changedAt).toLocaleString("en-ZA", { timeZone: planTimezone })}</time> : null}</li>)}</ol><p>No AI review is claimed; this history will be available in the next coaching context.</p></details> : null}
      {session.warnings.map((warning) => <p className="coach-status coach-status--error" role="alert" key={warning}>{warning}</p>)}
      {isFuture ? <div className="session-actions">
        <label><span>Move to date</span><input type="date" min={firstEditableDate} defaultValue={session.effectiveDate} id={`move-${session.id}`} /></label>
        <button className="button button-secondary" type="button" onClick={(event) => reviewMove(session, event.currentTarget)}>Review move</button>
        <button className="button button-secondary" type="button" onClick={(event) => { amendmentLauncherRef.current = modalReturnTarget(event.currentTarget); localItemEntry.current = false; setSelectedDetail(null); setActionState("idle"); setActionMessage(undefined); setAmendDraft(amendmentDraft(session)); }}>Amend session</button>
        {session.status === "skipped"
          ? <button className="button button-secondary" type="button" onClick={(event) => { pendingLauncherRef.current = modalReturnTarget(event.currentTarget); localItemEntry.current = false; setSelectedDetail(null); setPending({ session, operation: "restore", reason: "", warnings: [] }); }}>Restore</button>
          : <button className="button button-secondary" type="button" onClick={(event) => { pendingLauncherRef.current = modalReturnTarget(event.currentTarget); localItemEntry.current = false; setSelectedDetail(null); setPending({ session, operation: "skip", reason: "", warnings: [] }); }}>Skip</button>}
      </div> : canRecordPastSkip ? <div className="session-actions">
        <p className="adjustment-cue">Past sessions can only be recorded as skipped. The approved source remains unchanged.</p>
        <button className="button button-secondary" type="button" onClick={(event) => { pendingLauncherRef.current = modalReturnTarget(event.currentTarget); localItemEntry.current = false; setSelectedDetail(null); setPending({ session, operation: "skip", reason: "", warnings: [] }); }}>Record skipped</button>
      </div> : <p className="adjustment-cue">Past and current-day sessions are read-only. Future changes belong in Calendar.</p>}
    </article>;
  }

  function renderCalendarDay(date: string, month: string) {
    const { planned: daySessions, recorded: dayActivities, hiddenCount: extraCount } = calendarDayRecords(date, sessions, activities);
    const isToday = date === today;
    const inMonth = date.startsWith(`${month}-`);
    const primarySession = daySessions[0];
    const dayRaces = daySessions.map(matchingRace).filter(r => r !== undefined).filter(r => r.organised);
    const completed = daySessions.filter(s => s.completion).map(s => s.title).join(", ");
    const raceLabel = dayRaces.map(r => (r.raceName ?? r.title) + " · " + raceStatusLabel(r.registered) + (r.paid ? " · Paid" : " · Not paid")).join(", ");
    const allRegistered = dayRaces.every(r => r.registered);
    const openDay = (event: ReactMouseEvent<HTMLButtonElement>) => {
      initialDateResolved.current = true;
      setSelectedDate(date);
      setFocusMessage(undefined);
      detailLauncherRef.current = event.currentTarget;
      focusedRecordRef.current = null;
      setSelectedDetail({ kind: "day", date });
    };
    const compactActivity = dayActivities[0];
    const activityMetrics = compactActivity ? [
      compactActivity.distanceMeters > 0 ? `${Number((compactActivity.distanceMeters / 1000).toFixed(1))} km` : null,
      compactActivity.elapsedTimeSeconds > 0 ? formatDuration(compactActivity.elapsedTimeSeconds) : null,
    ].filter(Boolean).join(" · ") : "";
    const plannedLabel = primarySession?.kind === "rest" ? "Rest" : primarySession ? dayRaces.find(r => r.sessionId === primarySession.id)?.raceName ?? primarySession.title : "";
    const plannedMetrics = primarySession && primarySession.kind !== "rest" ? formatSessionTarget(primarySession) : "";
    const plannedCompact = primarySession?.kind === "rest" ? "Rest" : primarySession ? compactCalendarMetric(primarySession.distanceMeters, primarySession.durationMinutes * 60) : "";
    const recordedCompact = compactActivity ? compactCalendarMetric(compactActivity.distanceMeters, compactActivity.elapsedTimeSeconds) : "";
    const metricLabel = compactCalendar ? `${primarySession ? `; planned ${plannedCompact}${primarySession.status === "skipped" ? ", skipped" : ""}` : ""}${compactActivity ? `; recorded ${recordedCompact}` : ""}` : "";
    return <div className="calendar-day-cell" key={date}>
      <button id={`calendar-day-${date}`} className={`calendar-day${isToday ? " calendar-day--today" : ""}${inMonth ? "" : " calendar-day--outside"}`} type="button" onClick={openDay} aria-pressed={selectedDate === date} aria-current={isToday ? "date" : undefined} aria-haspopup="dialog" aria-label={`Select ${formatCoachingDate(date, "UTC")}${isToday ? ", today" : ""}; ${daySessions.length} planned, ${dayActivities.length} recorded${metricLabel}${completed ? "; Completed " + completed : ""}${raceLabel ? "; " + raceLabel : ""}`}>
        <span className="calendar-day-heading"><time dateTime={date}>{Number(date.slice(-2))}</time>{isToday ? <span className="today-marker">Today</span> : null}
          {raceLabel && <span className="race-symbol" title={raceLabel} aria-hidden="true" data-done={allRegistered}>{allRegistered ? "✓" : "○"}</span>}</span>
        <span className="calendar-day-entries calendar-day-entries--full">
          {primarySession ? <span className={`calendar-entry calendar-entry--planned${primarySession.kind === "rest" ? " calendar-entry--rest" : ""}`}><b>{primarySession.completion ? "✓ COMPLETED" : "PLANNED"}</b><strong>{plannedLabel}</strong>{plannedMetrics ? <small>{plannedMetrics}</small> : null}</span> : null}
          {extraCount > 0 ? <span className="calendar-entry-more">+{extraCount} more</span> : null}
        </span>
        <span className="calendar-day-entries calendar-day-entries--compact" aria-hidden="true">
          {primarySession ? <span className={`calendar-compact-metric calendar-compact-metric--planned${primarySession.status === "skipped" ? " calendar-compact-metric--skipped" : ""}`}><span>{primarySession.completion ? "✓" : "P"}</span><strong>{plannedCompact}</strong>{primarySession.status === "skipped" ? <span className="calendar-compact-status">Skipped</span> : null}</span> : null}
          {extraCount > 0 ? <span className="calendar-compact-more">+{extraCount} more</span> : null}
        </span>
        {compactActivity ? <span className="sr-only">{compactActivity.title} · {activityMetrics}</span> : null}
      </button>
      {compactActivity ? <button type="button" className="calendar-activity-launcher calendar-entry calendar-entry--actual" aria-label={`Open activity: ${compactActivity.title}`} aria-haspopup="dialog" onClick={(event) => openRecord("activity", compactActivity.id, date, event.currentTarget)}>
        <span className="calendar-activity-full"><b>RECORDED</b><strong>{compactActivity.title}</strong><small>{activityMetrics}</small></span>
        <span className="calendar-activity-compact calendar-compact-metric calendar-compact-metric--recorded" aria-hidden="true"><span>R</span><strong>{recordedCompact || "N/A"}</strong></span>
      </button> : null}
    </div>;
  }

  function renderActivityCard(activity: CalendarActivityView) {
    const metrics = [
      activity.distanceMeters > 0 ? `${Number((activity.distanceMeters / 1000).toFixed(2))} km` : null,
      activity.elapsedTimeSeconds > 0 ? formatDuration(activity.elapsedTimeSeconds) : null,
      activity.averagePaceSecondsPerKm > 0 ? `${formatPace(activity.averagePaceSecondsPerKm)}/km` : null,
      activity.elevationGainMeters > 0 ? `+${Math.round(activity.elevationGainMeters)} m` : null,
    ].filter(Boolean).join(" · ");
    return <article className="session-card session-card--actual" id={`activity-${activity.id}`} tabIndex={-1} key={`activity-${activity.id}`}>
      <div className="session-card-top"><p className="eyebrow">{activity.sport.replace("_", " ")} · recorded</p><time dateTime={activity.localDate}>{formatCoachingDate(activity.localDate)}</time></div>
      <h3>{activity.title}</h3>
      <p><strong>Actual workout:</strong> {metrics || "Recorded run"}</p>
      <Link className="text-link" href={`/dashboard/calendar?activityId=${encodeURIComponent(activity.id)}#coach-review-${encodeURIComponent(activity.id)}`}>View activity and review</Link>
    </article>;
  }

  function renderCalendarDetail() {
    if (!selectedDetail) return null;
    const date = selectedDetail.date;
    const dayActivities = activities.filter((activity) => activity.localDate === date);
    const daySessions = sessions.filter((session) => session.effectiveDate === date);
    const selectedSession = selectedDetail.kind === "session" && (!selectedPlanId.current || data?.planId === selectedPlanId.current)
      ? daySessions.find((session) => session.id === selectedDetail.id) ?? null
      : null;
    const displayedSessions = selectedDetail.kind === "session" ? daySessions.filter(session => session.id === selectedDetail.id) : daySessions;
    const displayedActivities = selectedDetail.kind === "session" ? dayActivities.filter(activity => selectedSession?.completion?.activityId === activity.id) : dayActivities;
    const hasRecords = displayedActivities.length > 0;
    const title = selectedDetail.kind === "day" ? `Day details — ${formatCoachingDate(date, "UTC")}` : selectedDetail.kind === "activity" || hasRecords ? "Run details" : selectedSession ? "Plan details" : "Calendar details";

    const activityRecord = selectedCalendarActivity ? activityDetails[selectedCalendarActivity] : null;
    const activitySummary = activities.find((activity) => activity.id === selectedCalendarActivity);
    return <div className="coach-dialog-backdrop"><section ref={detailModal.dialogRef} onKeyDown={detailModal.onKeyDown} className="coach-dialog coach-dialog--calendar-detail" role="dialog" aria-modal="true" aria-labelledby="calendar-detail-title">
      <div className="calendar-detail-heading"><div><p className="eyebrow">{formatCoachingDate(date, planTimezone)}</p><h2 id="calendar-detail-title">{title}</h2></div><button autoFocus className="sync-close" type="button" aria-label="Close details" onClick={closeItem}>×</button></div>
      {selectedDetail.kind === "session" && !selectedSession && !selectedCalendarActivity ? <div className="calendar-plan-context">{sessionLookupError || state === "error" ? <div role="alert"><p>{sessionLookupError ?? "Calendar is temporarily unavailable. Retry to load the selected planned session."}</p><button type="button" className="button button-secondary" onClick={() => { setSessionLookupRetry(value => value + 1); refresh(); }}>Retry session</button></div> : <p role="status">Loading the selected planned session…</p>}</div> : selectedCalendarActivity ? <div className="calendar-dialog-activity">
        <button ref={activityBackRef} type="button" className="calendar-dialog-back" onClick={() => { if (selectedDetail.kind === "activity") { closeItem(); return; } setSelectedCalendarActivity(null); requestAnimationFrame(() => { if (detailModal.dialogRef.current) detailModal.dialogRef.current.scrollTop = dayDialogScroll.current; activityLauncherRef.current?.focus({ preventScroll: true }); }); }}>← {selectedDetail.kind !== "activity" ? "Back to day details" : returnPath?.startsWith("/dashboard/coach") ? "Back to Coach" : returnPath?.split("?")[0] === "/dashboard" ? "Back to Home" : view === "history" ? "Back to activity history" : "Back to Calendar"}</button>
        <h3 id="calendar-activity-detail-title" tabIndex={-1}>{activityRecord?.activity?.title || activitySummary?.title || "Activity details"}</h3>
        {!activityRecord || activityRecord.status === "loading" ? <p role="status">Loading activity details…</p> : activityRecord.status === "error" ? <div role="alert"><p>{activityRecord.error || "Activity details are temporarily unavailable."}</p><button className="button button-secondary" type="button" onClick={() => { setActivityDetails(current => { const next = { ...current }; delete next[selectedCalendarActivity]; return next; }); setActivityDetailRetry(value => value + 1); }}>Try again</button></div> : activityRecord.activity ? <>
          <div className="calendar-detail-actions">          <Link className="button button-secondary calendar-coach-action" href="/dashboard/data-quality" onClick={event => {
            event.preventDefault();
            const prior = readRecoveryContext(historyRecoveryId.current);
            const context = createRecoveryContext({ kind: "training", path: calendarItemHref({ type: "activity", id: activityRecord.activity!.id }, { date, view: view === "history" ? "history" : undefined, recovery: sourceRecoveryId.current, returnTo: sourceReturnTo.current }), activityId: activityRecord.activity!.id,
              filters: prior?.filters, draftFilters: prior?.draftFilters, loadedCursors: prior?.loadedCursors,
              disclosure: prior?.disclosure, scrollY: prior?.scrollY ?? window.scrollY, focusKey: prior?.focusKey,
              optionalDisclosures: recordDisclosures[activityRecord.activity!.id], issue: "Review imported activity data or add training" });
            router.push(dataQualityHref(context));
          }}>Add training</Link>
          {onlineMode ? <Link className="button button-primary calendar-coach-action" href={coachItemHref({ type: "activity", id: activityRecord.activity.id }, calendarItemHref({ type: "activity", id: activityRecord.activity.id }, { date, view: view === "history" ? "history" : undefined, recovery: view === "history" ? historyRecoveryId.current : sourceRecoveryId.current, returnTo: sourceReturnTo.current }))}>Ask AI Coach about this recorded activity</Link> : null}
</div>
          <ActivityRecordContent activity={activityRecord.activity} onlineMode={onlineMode} headingId="calendar-activity-dialog-heading" headingLevel={2} showTitle={false} disclosures={recordDisclosures[selectedCalendarActivity] ?? { telemetry: false, splits: true, route: false }} onDisclosureChange={(name, open) => setRecordDisclosures(current => { const prior = current[selectedCalendarActivity] ?? { telemetry: false, splits: true, route: false }; return prior[name] === open ? current : { ...current, [selectedCalendarActivity]: { ...prior, [name]: open } }; })} afterCore={data && date.startsWith(month) && scheduleReadStatus === "effective" ? <section className="calendar-plan-context" aria-label="Matched planned session">
            {daySessions.filter(session => session.completion?.activityId === selectedCalendarActivity).map(session => renderSessionCard(session))}
            {!daySessions.some(session => session.completion?.activityId === selectedCalendarActivity) ? <p className="adjustment-cue">No confirmed planned-session match in the active plan. Recorded metrics remain separate.</p> : null}
            {onlineMode && data.planId ? <CalendarRunMatch planId={data.planId} sessions={daySessions} activityId={activityRecord.activity.id} /> : null}
          </section> : <p role="status">The planned-session match could not be verified while the calendar loads.</p>} />
        </> : null}
      </div> : <>
      {displayedSessions.map(session => {
        if (!onlineMode || !registration.data || !data?.planId || session.kind !== "run" || session.status === "skipped") return null;
        const race = matchingRace(session);
        // A stale month must never show an existing registration as a new entry.
        if (!race && races.some(row => row.sessionId === session.id)) return null;
        const entry = race ?? { ...emptyRegistration, organised: false, planId: data.planId,
          sessionId: session.id, date: session.effectiveDate, prescribedDate: session.prescribedDate, title: session.title };
        return <RaceRegistration key={entry.planId + "/" + session.id} race={entry} today={today} />;
      })}
      {selectedDetail.kind === "day" && activitiesReadStatus === "unavailable" ? <div className="coach-status coach-status--error" role="alert"><p>Recorded activities could not be loaded. Retry the calendar to check this date.</p><button className="button button-secondary" type="button" onClick={refresh}>Retry calendar</button></div> : null}
      {hasRecords ? <section className="calendar-detail-records" aria-label="Activity records">
        {displayedActivities.map((activity) => {
          const metrics = [activity.distanceMeters > 0 ? formatDistance(activity.distanceMeters) : null, activity.elapsedTimeSeconds > 0 ? formatDuration(activity.elapsedTimeSeconds) : null, activity.averagePaceSecondsPerKm > 0 ? `${formatPace(activity.averagePaceSecondsPerKm)}/km` : null].filter(Boolean).join(" · ");
          return <article className="calendar-activity-summary" key={activity.id}><p className="eyebrow">Recorded activity</p><h3>{activity.title}</h3><p>{metrics || "Recorded metrics unavailable"}</p>
            {onlineMode && data?.planId && scheduleReadStatus === "effective" &&
              <CalendarRunMatch planId={data.planId} sessions={daySessions} activityId={activity.id} />}
            <button ref={(node) => { if (activity.id === lastCalendarActivityId.current) activityLauncherRef.current = node; }} className="text-link" type="button" aria-haspopup="dialog" aria-label={`View activity: ${activity.title}`} onClick={(event) => { lastCalendarActivityId.current = activity.id; activityLauncherRef.current = event.currentTarget; dayDialogScroll.current = detailModal.dialogRef.current?.scrollTop ?? 0; setSelectedCalendarActivity(activity.id); requestAnimationFrame(() => { if (detailModal.dialogRef.current) detailModal.dialogRef.current.scrollTop = 0; activityBackRef.current?.focus({ preventScroll: true }); }); }}>Open activity details →</button></article>;
        })}
      </section> : selectedDetail.kind === "day" ? activitiesReadStatus === "available" ? <p className="adjustment-cue">No recorded activity.</p> : null : date <= today ? <p className="adjustment-cue">{activitiesReadStatus === "unavailable" ? "Activity records could not be loaded. Retry the calendar to check recorded runs." : "No run recorded."}</p> : null}
      <DailyWellbeingHistory localDate={date} timezone={planTimezone} />
      <section className="calendar-plan-context" aria-label="Active plan session details">
        <p className="eyebrow">Active plan · session scheduled for this date</p>
        {displayedSessions.length > 0
          ? <>{hasRecords && daySessions.some(s => !s.completion) ? <p className="adjustment-cue">Only workouts you match to a recorded run are marked completed.</p> : null}{displayedSessions.map((session) => renderSessionCard(session, true))}</>
          : <p className="adjustment-cue">{planRange ? "No session scheduled in the active plan for this date." : planReadStatus === "none" ? "No active plan." : "No scheduled session details available for this date."}</p>}
      </section>
      </>}
    </section></div>;
  }

  function periodTotals(period: { from: string; to: string }) {
    return calculateCalendarTotals({ from: period.from, to: period.to, sessions, activities, planReadStatus, scheduleReadStatus, activitiesReadStatus });
  }

  const lastMonthDay = new Date(Date.UTC(Number(range.month.slice(0, 4)), Number(range.month.slice(5, 7)), 0)).getUTCDate();
  const monthFrom = `${range.month}-01`;
  const monthTo = `${range.month}-${lastMonthDay}`;
  const monthTotals = periodTotals({ from: monthFrom, to: monthTo });
  const context = data?.monthContext;
  const outsidePlan = context && (context.startsOn > monthTo || context.endsOn < monthFrom);
  const savedMonth = context?.purposes.find(item => item.month === range.month);
  const planLabel = scheduleReadStatus === "approved_fallback" ? "Approved source" : "Planned";
  const missingPlan = planReadStatus === "none" ? "No active plan" :
    planReadStatus === "unavailable" || scheduleReadStatus === "unavailable" ? "Unavailable" : "";
  const missingMonth = missingPlan || (outsidePlan && !monthTotals.planned.sessionCount ? "No plan this month" : "");
  const formatDistance = (meters: number) => `${Number((meters / 1000).toFixed(1))} km`;

  const renderWeekTotal = (week: { from: string; to: string }) => {
    const totals = periodTotals(week);
    const purpose = data?.weekPurposes?.find(item => item.monday === week.from);
    const progress = periodProgress(week.from, week.to, today, sessions, activities);
    const comparable = !missingPlan && scheduleReadStatus === "effective" && totals.recorded.complete && week.from <= today;
    return <aside className="calendar-week-total" aria-label={`Totals for week of ${formatCoachingDate(week.from, planTimezone)}`}>
      <time>Week of {new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${week.from}T12:00:00.000Z`))}</time>
      {purpose && data?.planId && data.planVersion !== undefined && <PeriodPurpose
        key={JSON.stringify([data.planId, data.planVersion, week.from, purpose.revision])}
        entry={purpose} planId={data.planId} planVersion={data.planVersion} />}
      <div className="calendar-week-total-fact calendar-week-total-fact--recorded">
        <span>Recorded</span><strong>{totals.recorded.complete ? formatDistance(totals.recorded.distanceMeters) : "Unavailable"}</strong>
      </div>
      <div className="calendar-week-total-fact calendar-week-total-fact--planned">
        <span>{planLabel}</span><strong>{missingPlan || (totals.planned.missingRecordCount > 0 ? "Incomplete" : formatDistance(totals.planned.distanceMeters))}</strong>
      </div>
      <PeriodProgress progress={progress} totals={totals} planLabel={planLabel} comparable={comparable} missingPlan={missingPlan} />
    </aside>;
  };

  const daySummary = (date: string) => {
    const records = calendarDayRecords(date, sessions, activities);
    return <CalendarDaySummary key={date} date={date} today={today} planned={records.planned} recorded={records.recorded} activitiesUnavailable={activitiesReadStatus === "unavailable"} onOpen={openRecord} />;
  };

  return <CoachShell page="calendar" title="Calendar" subtitle="Your planned sessions and recorded activities" meta={planTimezone}>
    <nav className="calendar-workspace-views" aria-label="Calendar views"><button className="button button-secondary" type="button" aria-pressed={view === "month"} onClick={() => switchView("month")}>Month calendar</button><button className="button button-secondary" type="button" aria-pressed={view === "history"} onClick={() => switchView("history")}>Activity history</button></nav>
    {invalidReference ? <p role="alert" className="coach-status coach-status--error">This calendar item is not available.</p> : null}
    {view === "history" ? <ActivitiesShell embedded initialData={{ items: [] }} onlineMode={onlineMode} onOpenActivity={(activity, launcher, recoveryId) => openRecord("activity", activity.id, localDateInTimezone(planTimezone, new Date(activity.occurredAt)), launcher, recoveryId)} /> : null}
    {view === "month" ? <>
      <section className="coach-panel calendar-controls" aria-label="Calendar controls"><div className="calendar-month-toolbar"><button className="button button-secondary" type="button" onClick={() => moveMonth(-1)} aria-label="Previous month">‹</button><label className="calendar-month-picker"><span className="sr-only">Choose month</span><select value={range.month} onChange={(event) => chooseDate(`${event.target.value}-01`, true)} aria-label="Choose month and year">{Array.from({ length: 36 }, (_, index) => { const year = Number(range.month.slice(0, 4)) - 1 + Math.floor(index / 12); const month = String((index % 12) + 1).padStart(2, "0"); return <option value={`${year}-${month}`} key={`${year}-${month}`}>{pickerMonth.format(new Date(`${year}-${month}-01T12:00:00.000Z`))}</option>; })}</select></label><button className="button button-secondary" type="button" onClick={() => moveMonth(1)} aria-label="Next month">›</button><button className="button button-secondary" type="button" onClick={() => { entryPositioned.current = false; entryPositioningCancelled.current = false; chooseDate(today, true); }}>Today</button></div><div className="calendar-utilities"><div className="calendar-legend"><span>● Planned</span><span>● Recorded</span></div>{onlineMode && <SyncLatest />}</div>{races.some(r => r.organised) && <div className="race-key" aria-label="Race registration key">
        <span><b className="race-symbol" aria-hidden="true">○</b> {raceStatusLabel(false)}</span>
        <span><b className="race-symbol" data-done="true" aria-hidden="true">✓</b> {raceStatusLabel(true)}</span>
      </div>}
      {races.filter(r => reminderDue(r, today)).map(race =>
        <div className="race-alert" key={race.sessionId}>
          <span>Registration reminder · {race.raceName ?? race.title}</span>
          <button type="button" className="text-link" onClick={event => {
            chooseDate(race.date, true);
            detailLauncherRef.current = event.currentTarget;
            setSelectedDetail({ kind: "day", date: race.date });
          }}>View race</button>
        </div>)}
      {data?.planId && registration.error && <div className="race-alert" role="status">Registration details could not be refreshed.
        <button className="text-link" type="button" onClick={registration.refresh}>Retry registrations</button>
      </div>}
      <p id="calendar-scroll-help" className="sr-only">Select a date, then open any planned session or recorded activity.</p></section>
    {state === "loading" ? <StatusLine state="loading" message={message} /> : null}
    {state === "error" ? <section className="coach-panel calendar-state-panel calendar-state-panel--error" role="alert"><h2>Calendar could not be loaded</h2><p>{message ?? "The approved schedule is temporarily unavailable."}</p><button className="button button-primary" type="button" onClick={refresh}>Retry calendar</button></section> : null}
    {data && error ? <div className="coach-status coach-status--error" role="status">{message} <button className="button button-secondary" onClick={refresh}>Retry calendar</button></div> : null}
    <StatusLine state={actionState} message={actionMessage} />
    {state === "success" && staleMessage ? <section className="coach-panel calendar-state-panel calendar-state-panel--stale" role="status"><strong>Schedule context needs review</strong><span>{staleMessage} The approved plan has not been changed.</span><Link className="text-link" href="/dashboard/plan">Review plan</Link></section> : null}
    {state === "success" && focusMessage ? <p className="coach-status coach-status--error" role="alert">{focusMessage}</p> : null}
    <p className="calendar-range-announcement" aria-live="polite">{rangeAnnouncement}</p>
    {state === "success" ? <><div className="calendar-presentation"><section className="calendar-month-region" aria-label={`${range.monthLabel} training calendar`} aria-describedby="calendar-scroll-help" tabIndex={0} onKeyDown={handleCalendarKeyDown}>
    <section className="calendar-weeks">
      <div className="calendar-weekday-headings">{weekdays.map((weekday) => <strong key={weekday}>{weekday.slice(0, 3)}</strong>)}</div>
      {range.weeks.map((week) => <Fragment key={week.from}><section className="calendar-week-row" aria-label={`Week of ${formatCoachingDate(week.from, planTimezone)}`}>
        {Array.from({ length: 7 }, (_, index) => {
          const day = new Date(`${week.from}T00:00:00.000Z`);
          day.setUTCDate(day.getUTCDate() + index);
          return day.toISOString().slice(0, 10);
        }).map((date) => renderCalendarDay(date, range.month))}
      </section>{calendarMonthSummaryEnabled ? renderWeekTotal(week) : null}</Fragment>)}
    </section>
    </section>{calendarMonthSummaryEnabled ? null : <aside className="calendar-selected-day" aria-label="Selected day">{daySummary(selectedDate)}</aside>}</div>
    {calendarMonthSummaryEnabled ? <section key={range.month} className="calendar-month-summary-option-08 month-overview" aria-label={`${range.monthLabel} whole-month totals`}>
      <div className="month-heading">
        <p className="eyebrow">Whole-month totals</p>
        <h2>{range.monthLabel}</h2>
        <p>1–{lastMonthDay} {range.monthLabel} · {planTimezone === "Africa/Johannesburg" ? "SAST" : planTimezone}</p>
        {context && data?.planId && data.planVersion !== undefined && !outsidePlan && !missingPlan &&
          <PeriodPurpose key={JSON.stringify([data.planId, data.planVersion, range.month, savedMonth?.revision])}
            entry={{ month: range.month, editable: context.editable, purpose: savedMonth?.purpose ?? null, revision: savedMonth?.revision ?? 0 }}
            planId={data.planId} planVersion={data.planVersion} />}
      </div>
      <div className="month-distance"><span>Recorded</span>
        <strong>{monthTotals.recorded.complete ? formatDistance(monthTotals.recorded.distanceMeters) : "Unavailable"}</strong>
      </div>
      <div className="month-distance"><span>{planLabel}</span>
        <strong>{missingMonth || (monthTotals.planned.missingRecordCount ? "Incomplete" : formatDistance(monthTotals.planned.distanceMeters))}</strong>
      </div>
      <PeriodProgress monthly progress={periodProgress(monthFrom, monthTo, today, sessions, activities)}
        totals={monthTotals} planLabel={planLabel} missingPlan={missingMonth}
        comparable={!missingMonth && scheduleReadStatus === "effective" && monthTotals.recorded.complete && monthFrom <= today} />
    </section> : <details className="calendar-totals"><summary>Training totals and timezone</summary><p className="quiet-copy">Dates use {planTimezone}. Planned totals and recorded totals are separate.</p><div className="calendar-week-totals-list">{range.weeks.map((week) => <div key={week.from}>{renderWeekTotal(week)}</div>)}</div></details>}</> : null}
    </> : null}
    {renderCalendarDetail()}
    {pending ? <div className="coach-dialog-backdrop"><form ref={pendingModal.dialogRef} onKeyDown={pendingModal.onKeyDown} onSubmit={(event) => { event.preventDefault(); void confirmEdit(); }} className="coach-dialog" role="alertdialog" aria-modal="true" aria-labelledby="calendar-edit-title">
      <h2 id="calendar-edit-title">Confirm {pending.operation}</h2>
      <p><strong>{pending.session.title}</strong>{pending.date ? ` will move from ${pending.session.effectiveDate} to ${pending.date}.` : ` will be marked ${pending.operation === "skip" ? "skipped" : "upcoming"}.`} Its prescribed date remains {pending.session.prescribedDate}.</p>
      {pending.warnings.length > 0 ? <div className="coach-status coach-status--error" role="alert"><strong>Review before confirming</strong><ul>{pending.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div> : null}
      <label className="reason-field" htmlFor="calendar-change-reason"><span>Reason for this change</span><textarea autoFocus id="calendar-change-reason" required maxLength={500} rows={3} value={pending.reason} onChange={(event) => setPending({ ...pending, reason: event.target.value })} aria-describedby="calendar-change-reason-help" /><small id="calendar-change-reason-help">Required · 1–500 characters · saved for later coaching review</small></label>
      <div className="coach-actions"><button disabled={pending.blocksConfirmation || actionState === "loading"} className="button button-primary" type="submit">{actionState === "loading" ? "Saving…" : "Confirm change"}</button><button className="button button-secondary" type="button" disabled={actionState === "loading"} onClick={() => setPending(null)}>Cancel</button></div>
    </form></div> : null}
    {amendDraft ? <div className="coach-dialog-backdrop"><section ref={amendmentModal.dialogRef} onKeyDown={amendmentModal.onKeyDown} className="coach-dialog coach-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="session-amend-title"><form className="coach-form coach-form-grid" onSubmit={(event) => void confirmAmendment(event)}>
      <div className="field-wide"><h2 id="session-amend-title">Amend future session</h2><p>Update the working session for <strong>{amendDraft.session.title}</strong>. Its approved source prescription remains unchanged.</p></div>
      <label><span>Title</span><input autoFocus required maxLength={200} value={amendDraft.title} onChange={(event) => setAmendDraft({ ...amendDraft, title: event.target.value })} /></label>
      <label><span>Start time</span><input type="time" value={amendDraft.startTime} onChange={(event) => setAmendDraft({ ...amendDraft, startTime: event.target.value })} /></label>
      <label className="field-wide"><span>Purpose</span><textarea required maxLength={1000} rows={2} value={amendDraft.purpose} onChange={(event) => setAmendDraft({ ...amendDraft, purpose: event.target.value })} /></label>
      <label className="field-wide"><span>Prescription</span><textarea required maxLength={4000} rows={4} value={amendDraft.prescription} onChange={(event) => setAmendDraft({ ...amendDraft, prescription: event.target.value })} /></label>
      <label><span>Duration (minutes)</span><input required type="number" min={amendDraft.session.kind === "rest" ? 0 : 1} max={1440} value={amendDraft.durationMinutes} onChange={(event) => setAmendDraft({ ...amendDraft, durationMinutes: event.target.value })} /></label>
      <label><span>Distance (metres, optional)</span><input type="number" min={1} max={500000} value={amendDraft.distanceMeters} onChange={(event) => setAmendDraft({ ...amendDraft, distanceMeters: event.target.value })} /></label>
      <label><span>RPE (optional)</span><input type="number" min={1} max={10} value={amendDraft.intensityRpe} onChange={(event) => setAmendDraft({ ...amendDraft, intensityRpe: event.target.value })} /></label>
      <label className="field-wide"><span>Cautions (one per line)</span><textarea rows={3} value={amendDraft.cautions} onChange={(event) => setAmendDraft({ ...amendDraft, cautions: event.target.value })} /></label>
      <label className="field-wide" htmlFor="session-amend-reason"><span>Reason for this amendment</span><textarea id="session-amend-reason" required maxLength={500} rows={3} value={amendDraft.reason} onChange={(event) => setAmendDraft({ ...amendDraft, reason: event.target.value })} aria-describedby="session-amend-reason-help" /><small id="session-amend-reason-help">Required · saved with the before and after values for later coaching review</small></label>
      <div className="coach-actions field-wide"><button className="button button-primary" disabled={actionState === "loading" || amendDraft.reason.trim().length === 0 || Object.keys(sessionAmendmentChanges(amendDraft)).length === 0} type="submit">{actionState === "loading" ? "Saving…" : "Save reasoned amendment"}</button><button className="button button-secondary" disabled={actionState === "loading"} type="button" onClick={() => setAmendDraft(null)}>Cancel</button></div>
    </form></section></div> : null}
  </CoachShell>;
}

export function SettingsPage() {
  const [baseline, setBaseline] = useState<ReminderDraft | null>(null);
  const [draft, setDraft] = useState<ReminderDraft>({ enabled: false, localTime: "", timezone: "" });
  const [preferencesRead, setPreferencesRead] = useState<SettingsReadState<JsonRecord>>({ status: "loading" });
  const [contextRead, setContextRead] = useState<SettingsReadState<string | null>>({ status: "loading" });
  const [saveState, setSaveState] = useState<RequestState>("idle");
  const [saveMessage, setSaveMessage] = useState<string>();
  const [handoff, setHandoff] = useState("");
  const [externalStatus, setExternalStatus] = useState<ReminderExternalStatus>("not_configured");
  const [artifactReference, setArtifactReference] = useState<string | null>(null);
  const [externalTaskRef, setExternalTaskRef] = useState("");
  const [continuing, setContinuing] = useState(false);
  const [automationState, setAutomationState] = useState<RequestState>("idle");
  const [automationMessage, setAutomationMessage] = useState<string>();
  const [needsAuthoritativeRecovery, setNeedsAuthoritativeRecovery] = useState(false);
  const [settingsGroup, setSettingsGroup] = useState<"preferences" | "reminders" | "privacy" | "milestones">("preferences");
  const [returnTo, setReturnTo] = useState("/dashboard/settings");
  const mutationRef = useRef(false);
  const preferencesGeneration = useRef(0);
  const contextGeneration = useRef(0);
  const dirty = hasUnsavedReminderChanges(baseline, draft);
  const stage = reminderStage({ preferencesAvailable: preferencesRead.status === "ready" || Boolean(preferencesRead.data), dirty, enabled: draft.enabled, externalStatus, generatedHandoff: Boolean(handoff), continuing });

  useEffect(() => {
    setReturnTo(safeRecoveryPath(new URLSearchParams(window.location.search).get("returnTo"), "/dashboard/settings"));
    if (new URLSearchParams(window.location.search).get("section") === "milestones") setSettingsGroup("milestones");
    void loadPreferences();
    void loadContext();
  }, []);

  async function loadPreferences() {
    const generation = ++preferencesGeneration.current;
    setPreferencesRead((current) => current.data ? { status: "refreshing", data: current.data, checkedAt: current.checkedAt ?? Date.now() } : { status: "loading" });
    try {
      const response = await fetch("/api/v1/coaching/reminder-preferences");
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error("Preferences could not be loaded.");
      const parsed = reminderPreferencesApiResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("Preferences could not be loaded because the response was unsupported.");
      if (generation !== preferencesGeneration.current) return;
      const value = parsed.data.data;
      const next = { enabled: value.enabled, localTime: value.localTime, timezone: value.timezone };
      setBaseline(next);
      setDraft((current) => baseline && hasUnsavedReminderChanges(baseline, current) ? current : next);
      setExternalStatus(value.externalStatus);
      setArtifactReference(value.externalStatus === "prepared" ? value.externalReference : null);
      setExternalTaskRef(externalTaskReference(value.externalStatus, value.externalReference));
      setPreferencesRead({ status: "ready", data: value as unknown as JsonRecord, checkedAt: Date.now() });
      setNeedsAuthoritativeRecovery(false);
    } catch (error) {
      if (generation === preferencesGeneration.current) setPreferencesRead((current) => settingsReadError(current, error instanceof Error ? error.message : "Preferences could not be loaded."));
    }
  }

  async function loadContext() {
    const generation = ++contextGeneration.current;
    setContextRead((current) => current.data !== undefined ? { status: "refreshing", data: current.data, checkedAt: current.checkedAt ?? Date.now() } : { status: "loading" });
    try {
      const response = await fetch("/api/v1/coaching/context/current");
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error("Coaching context could not be checked.");
      const parsed = currentContextApiResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("Coaching context could not be checked because the response was unsupported.");
      if (generation !== contextGeneration.current) return;
      const context = parsed.data.data.context;
      const reference = context ? "Published coaching context" : null;
      setContextRead({ status: "ready", data: reference, checkedAt: Date.now() });
    } catch (error) {
      if (generation === contextGeneration.current) setContextRead((current) => settingsReadError(current, error instanceof Error ? error.message : "Coaching context could not be checked."));
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutationRef.current || !baseline || needsAuthoritativeRecovery) return;
    mutationRef.current = true; setSaveState("loading"); setSaveMessage("Saving app preferences…");
    try {
      const response = await apiRequest("/api/v1/coaching/reminder-preferences", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...draft, days: weekdays.map((day) => day.toLowerCase()), channel: "codex_task", motivationalContext: true }) });
      const next = { enabled: Boolean(response.enabled), localTime: String(response.localTime), timezone: String(response.timezone) };
      setBaseline(next); setDraft(next); setExternalStatus(normalizeReminderExternalStatus(response.externalStatus)); setArtifactReference(null); setHandoff(""); setContinuing(false);
      setSaveState("success"); setSaveMessage("App reminder preference saved. Changing it does not create, update, or cancel a Codex task.");
    } catch (error) {
      const unknown = shouldRecoverBeforeRetry(!(error as Error & { status?: number }).status);
      if (unknown) setNeedsAuthoritativeRecovery(true);
      setSaveState("error"); setSaveMessage(unknown ? "The save outcome is unknown. Your edits are still here; reread saved preferences before trying again." : error instanceof Error ? error.message : "Preferences could not be saved. Your edits are still here.");
    }
    finally { mutationRef.current = false; }
  }

  async function generateHandoff() {
    if (mutationRef.current || needsAuthoritativeRecovery || stage !== "ready") return;
    mutationRef.current = true; setAutomationState("loading"); setAutomationMessage("Preparing a versioned reminder handoff…");
    try {
      const response = await apiRequest("/api/v1/coaching/reminder-handoffs", { method: "POST", headers: { "content-type": "application/json" } });
      setHandoff(String(response.handoff ?? response.instructions ?? response.content ?? "Handoff generated."));
      setExternalStatus(normalizeReminderExternalStatus(response.externalStatus)); setArtifactReference(typeof response.path === "string" ? response.path : null);
      setAutomationState("success"); setAutomationMessage("Handoff prepared. It is not scheduled and delivery has not been verified.");
    } catch (error) {
      const unknown = shouldRecoverBeforeRetry(!(error as Error & { status?: number }).status);
      if (unknown) setNeedsAuthoritativeRecovery(true);
      setAutomationState("error"); setAutomationMessage(unknown ? "Preparation outcome is unknown. Reread saved preferences before preparing again." : error instanceof Error ? error.message : "Handoff could not be prepared.");
    }
    finally { mutationRef.current = false; }
  }

  async function copyHandoff() {
    if (!handoff) return;
    try { await navigator.clipboard.writeText(handoff); setAutomationMessage("Instructions copied. Copying does not create or verify a recurring task."); }
    catch { setAutomationMessage("Copy is unavailable; select the instructions manually. No external task has been created."); }
  }

  async function confirmExternalAutomation(status: "scheduled" | "attention") {
    if (mutationRef.current || needsAuthoritativeRecovery || (status === "scheduled" && !externalTaskRef.trim())) return;
    mutationRef.current = true; setAutomationState("loading"); setAutomationMessage(status === "scheduled" ? "Recording your external scheduling confirmation…" : "Recording that external setup needs attention…");
    try {
      const response = await apiRequest("/api/v1/coaching/reminder-handoffs/status", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ externalStatus: status, externalReference: status === "scheduled" ? externalTaskRef.trim() : null }),
      });
      const persistedExternalStatus = normalizeReminderExternalStatus(response.externalStatus);
      setExternalStatus(persistedExternalStatus);
      setExternalTaskRef(externalTaskReference(persistedExternalStatus, typeof response.externalReference === "string" ? response.externalReference : null));
      setAutomationState("success");
      setAutomationMessage(status === "scheduled"
        ? "Recorded as scheduled from your confirmation. The app does not infer or verify external delivery."
        : "External setup is marked as needing attention.");
    } catch (error) {
      const unknown = shouldRecoverBeforeRetry(!(error as Error & { status?: number }).status);
      if (unknown) setNeedsAuthoritativeRecovery(true);
      setAutomationState("error"); setAutomationMessage(unknown ? "Confirmation outcome is unknown. Reread saved preferences before trying again." : error instanceof Error ? error.message : "External status could not be saved.");
    } finally { mutationRef.current = false; }
  }

  return <CoachShell page="settings" title="Settings" subtitle="Local coaching preferences and Codex reminder handoff" meta={baseline ? `${baseline.localTime} · ${baseline.timezone}` : "Checking preferences"}>
    <TrainingTools />
    <h2 className="sr-only">Settings sections</h2>
    <details className="settings-group" open={settingsGroup === "milestones"} onToggle={(event) => { if (event.currentTarget.open) setSettingsGroup("milestones"); }}><summary>Milestones</summary><MilestoneSettings /></details>
    <details className="settings-group"><summary>Appearance</summary><DashboardAppearanceSettings /></details>
    {returnTo !== "/dashboard/settings" ? <section className="coach-panel"><p>Return to the import recovery without changing a preference or connection.</p><Link className="button button-secondary" href={returnTo}>Return to import recovery</Link></section> : null}
    <details className="settings-group" open={settingsGroup === "preferences"} onToggle={(event) => { if (event.currentTarget.open) setSettingsGroup("preferences"); }}><summary>Preferences <span className="status-chip">{baseline ? (baseline.enabled ? "Enabled" : "Disabled") : "Unavailable"}</span></summary><section className="coach-panel settings-panel settings-panel--preference" aria-labelledby="reminder-settings-heading"><div className="coach-panel-heading"><div><p className="eyebrow">Reminder preference</p><h3 id="reminder-settings-heading">Daily coaching reminder</h3></div></div>{preferencesRead.status === "error" && !preferencesRead.data ? <><p className="quiet-copy">Preferences could not be loaded. No editable defaults are shown until the saved preference is read.</p><button className="button button-primary" type="button" onClick={() => void loadPreferences()}>Retry preferences</button><StatusLine state="error" message={preferencesRead.message} /></> : <form className="coach-form coach-form-grid" onSubmit={save}><label className="checkbox-field field-wide"><input disabled={saveState === "loading" || preferencesRead.status === "refreshing"} type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /><span>Enable the daily reminder preference</span></label><label><span>Local time</span><input disabled={saveState === "loading"} type="time" value={draft.localTime} onChange={(event) => setDraft({ ...draft, localTime: event.target.value })} /></label><label><span>IANA timezone</span><input disabled={saveState === "loading"} value={draft.timezone} onChange={(event) => setDraft({ ...draft, timezone: event.target.value })} /></label><button className="button button-primary field-wide" disabled={saveState === "loading" || !dirty || needsAuthoritativeRecovery} type="submit">{saveState === "loading" ? "Saving…" : "Save preferences"}</button></form>} {needsAuthoritativeRecovery ? <button className="button button-secondary" type="button" onClick={() => void loadPreferences()}>Reread saved preferences</button> : null}{preferencesRead.status === "error" && preferencesRead.data ? <><StatusLine state="error" message={`${preferencesRead.message} Showing the last confirmed settings.`} /><button className="button button-secondary" type="button" onClick={() => void loadPreferences()}>Retry preferences</button></> : null}<StatusLine state={saveState} message={saveMessage} /></section></details>
    <details className="settings-group" open={settingsGroup === "privacy"} onToggle={(event) => { if (event.currentTarget.open) setSettingsGroup("privacy"); }}><summary>Privacy <span className="status-chip">Local control</span></summary><section className="coach-panel settings-panel settings-panel--privacy" aria-labelledby="settings-privacy-heading"><div className="coach-panel-heading"><div><p className="eyebrow">Privacy boundary</p><h3 id="settings-privacy-heading">Structured coaching context only</h3></div></div><p>The app shares only the selected structured coaching context used for the handoff. Reminder preferences never scan notes or change an approved plan.</p></section></details>
    <details className="settings-group" open={settingsGroup === "reminders"} onToggle={(event) => { if (event.currentTarget.open) setSettingsGroup("reminders"); }}><summary>Reminder handoff <span className="status-chip">{handoffStatusLabel(externalStatus)}</span></summary><section className="coach-panel settings-panel settings-panel--operations" aria-labelledby="handoff-heading"><div className="coach-panel-heading"><div><p className="eyebrow">Reminder handoff</p><h3 id="handoff-heading" tabIndex={-1}>Recurring motivation setup</h3></div></div><p>Generate a versioned handoff for Codex. The app stores your preference; Codex owns the recurring task. A prepared handoff is not a scheduled reminder.</p>{needsAuthoritativeRecovery ? <p className="quiet-copy">A reminder write outcome is unknown. Reread saved preferences before taking another reminder action.</p> : stage === "preferences-unavailable" ? <p className="quiet-copy">Load preferences before preparing a handoff.</p> : stage === "editing" ? <p className="quiet-copy">Save your changed preferences before preparing a handoff.</p> : stage === "disabled" ? <p className="quiet-copy">Reminders are disabled. Return to Preferences to enable them; this will not change a task you may already have created in Codex.</p> : stage === "ready" || stage === "attention" ? <div className="coach-actions"><button className="button button-primary" type="button" disabled={automationState === "loading"} onClick={() => void generateHandoff()}>{stage === "attention" ? "Prepare a new handoff" : "Prepare reminder handoff"}</button></div> : stage === "continue" ? <div className="coach-actions"><button className="button button-primary" type="button" onClick={() => { setContinuing(true); requestAnimationFrame(() => document.getElementById("external-task-reference")?.focus()); }}>Continue to confirmation</button><button className="button button-secondary" type="button" onClick={() => void copyHandoff()}>Copy instructions</button></div> : stage === "confirm" ? <div className="external-confirmation"><h4>Confirm external setup</h4><p className="field-help">Create or update the recurring Codex task, then paste its ID or link. This records only your confirmation; delivery is not verified.</p><label htmlFor="external-task-reference"><span>External task reference</span><input id="external-task-reference" value={externalTaskRef} onChange={(event) => setExternalTaskRef(event.target.value)} placeholder="Codex task ID or link" /></label><div className="coach-actions"><button className="button button-primary" disabled={automationState === "loading" || !externalTaskRef.trim()} type="button" onClick={() => void confirmExternalAutomation("scheduled")}>{automationState === "loading" ? "Confirming…" : "Confirm scheduled externally"}</button><button className="button button-secondary" disabled={automationState === "loading"} type="button" onClick={() => void confirmExternalAutomation("attention")}>Mark setup needs attention</button></div></div> : <p className="quiet-copy">Scheduled is recorded from your confirmation only. The app cannot verify external delivery.</p>}{handoff ? <textarea className="handoff-output" aria-label="Generated Codex reminder handoff" readOnly rows={7} value={handoff} /> : null}{artifactReference ? <p className="field-help context-reference">Prepared artifact: {artifactReference}. This is not an external task reference.</p> : null}<StatusLine state={automationState} message={automationMessage} /><dl className="status-list"><div><dt>App preference</dt><dd>{baseline ? (dirty ? "Unsaved changes" : "Confirmed") : "Unknown"}</dd></div><div><dt>External automation</dt><dd>{externalAutomationStatusLabel(externalStatus)}</dd></div><div><dt>Coaching context</dt><dd className="context-reference">{contextRead.status === "loading" ? "Checking…" : contextRead.status === "error" ? "Could not be checked" : contextRead.data ?? "No published coaching context"}</dd></div></dl>{contextRead.status === "error" ? <button className="button button-secondary" type="button" onClick={() => void loadContext()}>Retry context</button> : null}</section></details>
  </CoachShell>;
}
