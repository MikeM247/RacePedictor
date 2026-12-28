# API_CONTRACT

## Calendar month focus and progress

Calendar GET can return `monthContext` with the active plan's inclusive `startsOn` and `endsOn`, an `editable` flag, and the latest `{month, purpose, revision}` entries. A missing entry starts at revision 0. The plan schema has no explicit monthly focus. Clearing an override leaves the month unset and retains its latest revision.

Calendar POST also accepts `{planId, planVersion, month, revision, purpose}` with a YYYY-MM month instead of a Monday. Only a signed-in owner can append a revision for a month intersecting the active plan. Null clears it. A stale revision, changed plan or out-of-range month returns 409. Apply the additive migration `20261229090000_month_purposes` before enabling this write path. Weekly focus and approved plan data stay separate.

Month totals use the first through last local calendar dates, excluding adjacent days shown in the grid. Due comparisons use the same confirmed matches as the weekly footer through the earlier of today and month end. A future month has no elapsed comparison.

## Calendar weekly purpose and progress

Calendar GET may include `planVersion` and `weekPurposes` for the active plan. Each Monday has the approved `weeklyStructure.focus`, a nullable owner override, revision and edit permission. Plan authors can supply a short purpose through the existing focus field. Local plans display their approved focus read-only. Older responses and unavailable supplementary reads leave the calendar usable.

A signed-in cloud owner may POST `{ planId, planVersion, monday, revision, purpose }` to `/api/v1/coaching/calendar`. Use the plan-local Monday as YYYY-MM-DD, revision 0 for the first edit and a single line of up to 120 characters. Null restores plan focus. The server appends an athlete-scoped revision to `week_purposes` and returns the saved Monday, revision and purpose. Stale revisions, inactive plans and unknown weeks return 409. Apply migration `20261224090000_week_purposes` and regenerate Prisma before enabling writes. Approved plan history, hashes and sessions remain unchanged.

Weekly progress compares confirmed run matches against non-skipped effective runs due through today in the plan timezone. Unmatched eligible runs appear separately. Distance targets require complete coverage. The current plan contract has no structured ascent target. Imports may encode missing ascent as zero, so only positive readings contribute to verified coverage.

## Calendar month-summary response metadata (1 November 2026)

`GET /api/v1/coaching/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` retains its existing inclusive date-range contract and adds two defaulted response fields in `calendarRouteDataSchema`:

- `planReadStatus`: `active`, `none`, or `unavailable`. `none` is a successful determination that no active plan exists; `unavailable` means authoritative plan context could not be read.
- `scheduleReadStatus`: `effective`, `approved_fallback`, or `unavailable`. An approved-plan fallback is reference content and must not be represented as verified effective-schedule totals.

`activitiesReadStatus` remains unchanged. Local and cloud responses populate all three statuses. Calendar requests the Monday–Sunday frame around the selected month; totals are derived only after parsing the response with the shared Zod contract. No endpoint or database migration is introduced. See [Option 08 implementation](plans/CALENDAR_MONTH_SUMMARY_IMPLEMENTATION.md).

## Coach saved discussions (25 October 2026)

The additive archive command and paginated history reads are specified in [Coach chat history](plans/COACH_CHAT_HISTORY.md#interfaces). All require an authenticated owner session and athlete scope; mutations require same origin. Existing permanent-history deletion now includes archived generations. Responses remain private/no-store.

## Settings-owned milestone timeline (26 October 2026)

- `GET /api/v1/coaching/milestones` returns `{ data: { revision, sourceVersion, context, history, availability, entries, removed, today } }`. `includeRemoved=true` includes saved removal groups for Settings. Entries expose stable source references, completion and separate target-performance status. The default response omits removal groups.
- `POST /api/v1/coaching/milestones/changes` accepts `{ operation, entryId, expectedRevision, sourceVersion, achievementId?, confirmedSameRace? }`. Operations are `remove`, `restore`, `link`, `unlink`; linking requires a saved achievement ID and `confirmedSameRace: true`. Removal creates a recoverable membership decision, never a source DELETE. Restore addresses the removal-group ID.
- Reads and writes are athlete scoped; cloud writes require the owner browser session. Success returns the complete current projection. JSON validation errors are `400`, stale/changed identities or revisions are `409`, unverifiable sources are `503`. Responses are private/no-store. Management-state failure never falls back to raw approved targets. The strict contracts live in `packages/core/src/contracts/milestone-timeline.ts`.

The existing race-history and goal-context endpoints remain compatible. Planned target additions/date/time changes retain the proposal workflow. See [ADR 0011](adr/0011-settings-owned-milestone-timeline.md).

## Reviewed activity pace comparison (6 October 2026)

The owner-scoped `GET /api/v1/activities/:activityId/pace-comparison` returns ready/none/stale with an immutable comparison snapshot. Paired-device context and publication endpoints require an explicit historical plan/session, source hash, split fingerprint and expected revisions. Exact envelopes, error codes and publication commands are in [Activity split comparison](plans/ACTIVITY_SPLIT_COMPARISON.md#api). The strict source is `packages/core/src/contracts/activity-pace-comparison.ts`.

## API Namespace
- Base path: `/api/v1`
- Content type: `application/json`
- Contract source of truth: Zod schemas in `packages/core`
- Implemented schema modules:
  - `packages/core/src/contracts/dashboard.ts`
  - `packages/core/src/contracts/activity.ts`
  - `packages/core/src/contracts/weekly.ts`
  - `packages/core/src/contracts/imports.ts`
  - `packages/core/src/contracts/coaching.ts`
  - `packages/core/src/contracts/coach-chat.ts`

## Versioning & Compatibility Policy (v1)
- Additive-only for existing endpoints and fields.
- Allowed additive changes:
  - Add new endpoints under `/api/v1`.
  - Add new optional request fields.
  - Add new nullable/optional response fields.
  - Add new values to documented enums only when clients are expected to handle unknown values safely.
- Forbidden in-place changes:
  - Rename/remove endpoints.
  - Rename/remove existing request or response fields.
  - Tighten validation in a way that rejects previously valid requests.
  - Change semantic meaning or units of existing fields.
- Breaking request/response changes require a new namespace (`/api/v2`).
- Deprecations must be documented in this file and remain available for the full v1 window.

## Core Domain Alignment
This contract is aligned to Prisma-style domain models:
- `Activity`
- `ActivitySplitKm`
- `WeeklyFeature`
- `RouteSignature`

## Endpoint List (v1)

### Health
- `GET /api/v1/health`
  - Response: `{ ok: true, version: string, timestamp: string }`

### Imports
- `POST /api/v1/imports/upload`
  - Purpose: create import + parse file + write staging rows.
  - Request: multipart form with one bounded `file`; supported content is inferred and validated as CSV or GPX.
  - Response:
    - `{ data: { importId, status, sourceType, reused, stagedCount, normalizedCount, duplicateCount, rejectedCount, parseWarnings, coverage, totalNormalizedActivities, analyticsRefreshed } }`

- `POST /api/v1/imports/:id/normalize`
  - Purpose: cursor-batched normalization into `Activity` + related tables.
  - Request: `{ cursor?: string, batchSize?: number }`
  - Response:
    - `{ importId, normalizedCount, skippedCount, errorCount, nextCursor?: string, hasMore: boolean }`

### Activities
- `GET /api/v1/activities`
  - Query: date range, sport, pagination cursor.
  - Response: `{ items: ActivitySummary[], nextCursor?: string }`

- `GET /api/v1/activities/:activityId`
  - Response: `{ activity: ActivityDetail }`
  - `ActivityDetail` includes core `Activity` fields plus optional nested:
    - `splits: ActivitySplitKmDTO[]`
    - `routeSignature?: RouteSignatureDTO`

- `GET /api/v1/activities/:activityId/splits`
  - Response: `{ activityId: string, items: ActivitySplitKmDTO[] }`

- `GET /api/v1/activities/:activityId/coach-review`
  - Purpose: read the latest athlete-scoped asynchronous coach review for an activity.
  - Response: `{ data: { activityId, status, review, requestId, updatedAt, readRevision } }`.
  - `status`: `not_requested | queued | processing | ready | retry_wait | attention`.
  - `review` is nullable and contains measured activity facts, the matched plan/session when unambiguous, evidence labels, limitations, and bounded natural-language feedback.

- `POST /api/v1/activities/:activityId/coach-review`
  - Purpose: queue or re-queue one activity for the local AI review job.
  - Response: `{ data: { activityId, requestId, status, reused, updatedAt } }`.

- `GET /api/v1/coaching/activity-reviews/latest`
  - Query: optional `limit` capped at 40.
  - Response: `{ data: { items: ActivityCoachReviewSummary[] } }`.
  - The cloud read path reconciles eligible running activities created in the last 48 hours into the durable review queue; this reconciliation is bounded and idempotent.

Device-only review exchange:

- `GET /api/v1/sync/device/activity-reviews`
  - Purpose: claim bounded queued review requests for the paired local device.
  - Response: `{ data: { items: [{ requestId, activityId, leaseToken, status: "processing" }] } }`.

- `POST /api/v1/sync/device/activity-reviews/publish`
  - Purpose: publish one locally generated, schema-validated review while holding its device lease.
  - Request: review artifact plus `requestId`, `leaseToken`, and `expectedActivityRevision`.
  - The device route never accepts arbitrary athlete scope; the authenticated paired device supplies it.

### Features (weekly-first)
- `GET /api/v1/features/weekly`
  - Query: `athleteId?`, date range, pagination cursor.
  - Response: `{ items: WeeklyFeatureDTO[], nextCursor?: string }`

- `GET /api/v1/features/weekly/:athleteId`
  - Query: optional date range.
  - Response: `{ athleteId: string, items: WeeklyFeatureDTO[] }`

### Data Quality
- `GET /api/v1/data-quality/summary`
  - Purpose: page-level ingestion quality snapshot for Data Quality workflows.
  - Query: optional date range.
  - Response: `{ summary: DataQualitySummaryDTO, recentIssues: ValidationIssueDTO[] }`

### Settings
- `GET /api/v1/settings`
  - Purpose: fetch local dashboard preferences (single local athlete runtime).
  - Response: `{ settings: SettingsDTO }`

- `PUT /api/v1/settings`
  - Purpose: update persisted local dashboard preferences.
  - Request: `{ settings: SettingsUpdateDTO }`
  - Response: `{ settings: SettingsDTO, updatedAt: string }`

### Predictions / Insights
- `POST /api/v1/predictions`
  - Request: `{ athleteId, targetDistanceM, targetDate? }`
  - Response: `{ predictedTimeS, predictedPaceSecPerKm, bandLowS, bandHighS, modelVersion, drivers: DriverDTO[] }`

- `GET /api/v1/insights`
  - Query: `athleteId`, optional date range.
  - Response: `{ cards: InsightCardDTO[], generatedAt: string }`

### Dashboard
- `GET /api/v1/dashboard/overview`
  - Response contract (source of truth: `packages/core/src/contracts/dashboard.ts`):
    - `DashboardFetchResult` (discriminated by `fetchStatus`)
      - `success`: `{ fetchStatus, stale, data }`
      - `empty`: `{ fetchStatus, stale }`
      - `error`: `{ fetchStatus, stale, errorMessage }`
    - `DashboardOverviewData` includes:
      - `predictionSummary: PredictionSummary`
      - `driverContributions: DriverContribution[]`
      - `featureTrendPoints: FeatureTrendPoint[]`
      - `importProgress: ImportProgress`
    - `DashboardStaleMetadata` includes `isStale`, optional `staleReason`, optional `staleAtIso`
  - Compatibility note: these dashboard contract additions are additive-only within `/api/v1`.

## Page-state Envelope Contract (loading excluded)
To keep page-state behavior consistent with `PRODUCT.md`/`UI_UX_SPEC.md`, endpoints that back dashboard pages SHOULD return a discriminated fetch envelope when the page can be fully represented by one payload.

- `fetchStatus: "success"`
  - Contains `data` payload and optional stale metadata.
- `fetchStatus: "empty"`
  - Represents valid "no data for selected filters/time range" state.
- `fetchStatus: "error"`
  - Represents recoverable domain/service failures with user-displayable `errorMessage`.

`GET /api/v1/dashboard/overview` is the canonical v1 implementation of this pattern and is the reference for stale + empty + error semantics.

## DTO Guidance (mapped to models)
- `ActivitySummary`: key listing fields (`id`, `occurredAt`, `sport`, `distanceM`, `elapsedTimeS`, `avgPaceSecPerKm`, `elevationGainM`, availability flags).
- `ActivityDetail`: full activity record + splits + route signature (if present).
- `WeeklyFeatureDTO`: fields from `WeeklyFeature` with explainable load scores and completeness.
- `RouteSignatureDTO`: compact geometry metadata, optional polyline, route hash.
- `DataQualitySummaryDTO`: ingestion counters for `stagedCount`, `normalizedCount`, `duplicateCount`, `rejectedCount`, `errorCount`, and latest normalize cursor progress.
- `ValidationIssueDTO`: normalized quality issue shape (`code`, `message`, `severity`, optional `activityExternalId`, optional `occurredAt`).
- `SettingsDTO`: persisted local dashboard preferences (default date range, source visibility, timezone/display options).
- `SettingsUpdateDTO`: partial update shape for mutable settings keys.

## Validation and Error Contracts
- Request and response payloads must have Zod schemas.
- Standard error envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable summary",
    "details": []
  }
}
```

Standard codes:
- `VALIDATION_ERROR`
- `NOT_FOUND`
- `CONFLICT`
- `RATE_LIMITED`
- `INTERNAL_ERROR`

## Idempotency + Dedupe Contract Notes
- Normalize upserts must be idempotent.
- Primary dedupe key path: `sourceActivityId` when available.
- Fallback dedupe key path: `dedupeHash`.
- Retrying `normalize` with same cursor must not create duplicate `Activity` records.

## Phase 1 Coaching Contracts (Implemented; release revalidation pending)

- `GET|PUT /api/v1/coaching/profile` reads or updates the single-athlete coaching profile.
- `GET|PUT /api/v1/coaching/routine` reads or updates the interactive seven-day weekly routine.
- `GET /api/v1/coaching/context/current` returns the latest validated `coaching-context.v1` envelope as `{ context }`, or `null` before publication.
- `POST /api/v1/coaching/context/publish` saves profile/routine plus a draft planning goal, atomically publishes `coaching-context.v1`, and returns artifact ID/hash plus metadata. Publishing does not settle or activate the draft goal.
- `POST /api/v1/coaching/proposals/import` validates an explicitly selected `coaching-plan-proposal.v1` or `coaching-plan-proposal.v2`; duplicate imports are idempotent and return the existing proposal. V1 remains strict and has no milestones. V2 requires a `milestones` array (up to 12 race milestones), validates unique IDs/dates and dates no later than the main performance target, and includes milestones in `contentHash` and approval comparison.
- `GET /api/v1/coaching/proposals/latest` returns the latest proposal, including a withdrawn proposal, for recovery/inspection.
- `POST /api/v1/coaching/proposals/:proposalId/decision` accepts `{ decision: "approve" | "reject", expectedRevision, replacingPlanId?, acknowledgeStale? }`. Replacing an active plan requires its exact ID. Approval atomically settles the proposal goal, retires the prior plan, and activates the new immutable version; rejection/failure leaves the active goal and plan unchanged.
- `GET /api/v1/coaching/plans/active`, `GET /api/v1/coaching/plans/history`, and `GET /api/v1/coaching/plans/:planId` return the active plan, newest-first approved history, and one approved version respectively. Draft proposals are excluded from plan history.
- `POST /api/v1/coaching/plans/:planId/activate` accepts strict `{ expectedActivePlanId: string | null }` from a signed-in owner. It atomically retires the observed active approved plan and activates the selected approved version without editing its goal, sessions, prescriptions, approval metadata, or content hash. A stale observed ID returns `409 CONFLICT`; device credentials, drafts, foreign/missing plans, and inconsistent projections fail closed.
- `GET /api/v1/coaching/calendar?from&to` returns the effective session at the top level plus its immutable `original` prescription and ordered `amendments`, together with date-localized activity summaries. Calendar requests cover the complete visible month grid (at most 42 dates); the response optionally includes the resolved IANA `timezone`, and calendar activity summaries optionally include nullable `calories`. Today uses the same effective projection. `POST /api/v1/coaching/calendar/sessions/:sessionId/edits` remains the compatible mutation route and accepts `CalendarEditRequest` (`amend|reschedule|skip|restore`, `expectedRevision`, required trimmed `reason` of 1-500 characters, and operation-specific `changes`).
- `POST /api/v1/coaching/calendar/sessions/:sessionId/amendments` is the additive authenticated cloud mutation route, and `GET` on the same path returns the owner-scoped amendment history. POST requires a signed-in owner session plus an idempotency key. A stale `expectedRevision`, competing unique write, or PostgreSQL serializable write conflict returns `409 CONFLICT` with an instruction to reload and review the latest values; the server does not retry a human-authored change automatically.
- `GET /api/v1/coaching/today?date` returns the local approved goal/plan/session overview with `no-plan`, `rest`, `upcoming`, `skipped`, `missed`, or `stale` state. It does not infer completion from imported activities. Additive `todayScheduleKind` distinguishes `prescribed_session`, `prescribed_rest`, `unscheduled`, and `unavailable`; `nextWorkout` is the next effective future non-rest, non-skipped session or `null`. Older responses omitting the additive fields must be treated as unavailable by clients.
- `GET /api/v1/coaching/goal-context/active` returns `{ context }` with a strict goal-context state: `ready` includes the active plan-linked approved goal, milestone list, and projection metadata; `goal_only` includes a settled local goal with no active plan; `no_active_plan` means no cloud active plan and does not prove that a local goal is absent; `projection_pending` means the approved cloud plan exists but its paired-device sidecar has not arrived; `unavailable` means context could not be verified. Missing or mismatched fields never become inferred targets.
- `GET|PUT /api/v1/coaching/reminder-preferences` uses `ReminderPreferences`, default `{ enabled: true, localTime: "06:30", timezone: "Africa/Johannesburg" }`, and returns persisted `externalStatus`/`externalReference` separately.
- `POST /api/v1/coaching/reminder-handoffs` produces a versioned prepared-not-scheduled Codex handoff. `PUT /api/v1/coaching/reminder-handoffs/status` accepts `{ externalStatus: "scheduled" | "attention", externalReference }`; `scheduled` requires an explicit user-supplied reference and is never inferred from delivery.

Coaching request boundaries use shared Zod validation. Every request/response shape has a shared schema and contract-test coverage; handlers return standard `{ data }` success / `{ error: { code, message, details } }` failure envelopes. Phase 1 exposes no activity-to-session completion matcher or automatic review/adaptation endpoint.

## Cloud Strava and Second Brain Contracts (Approved; implementation tracked by milestone)

All new endpoints remain additive under `/api/v1`, require an authenticated actor and athlete authorization unless explicitly noted, and use the standard envelopes above.

- Health/session: non-sensitive health plus authenticated actor/session state.
- Provider lifecycle: Strava connect, callback, status, bounded backfill, and disconnect.
- `GET /api/v1/providers/strava/backfill` returns recent athlete-scoped import summaries, including the saved diagnostic code when a job needs attention; it never returns job payloads or provider credentials.
- Webhook/jobs: public Strava subscription validation/receipt with durable idempotent handoff; protected internal processing and reconciliation triggers.
- Operations: `GET /api/v1/operations/status` requires the owner session and returns only measured planning signals, warning/hard-stop thresholds, processing state, and supported owner action. `GET|POST /api/v1/internal/reconciliation` requires `Authorization: Bearer $CRON_SECRET`; GET is the daily Vercel Cron contract and POST is the bounded operator trigger.
- Cloud reads/status: existing activity/dashboard/coaching reads backed by cloud services plus independent provider-ingestion, activity, local-device, and Second Brain freshness.
- Owner local-device management: `GET|POST /api/v1/sync/devices` and `DELETE /api/v1/sync/devices/{deviceId}` use the browser owner session. Only enrolment returns the device token.
- Self-authenticated local sync: `GET /api/v1/sync/device/changes`, `POST /api/v1/sync/device/acknowledge`, `POST /api/v1/sync/device/failure`, and `POST /api/v1/sync/device/plans` require the independently revocable device bearer credential. `POST /api/v1/sync/device/plan-goal-context` publishes an immutable goal/milestone sidecar only when the already-published approved plan version, goal identity/revision, approval hash, and milestones match. Replays of identical content are idempotent; changed content for that plan conflicts. This operation does not activate or select a plan.
- Explicit local plan publication: `npm run sync:local -- publish-plan <approved-plan.json>` publishes the approved plan, then attempts its sidecar from a locally verifiable approval source. `npm run sync:local -- publish-plan-goal-context <approved-plan-id>` retries only the sidecar and supports verified historical backfill; it never publishes or activates the plan. Both commands require paired-device credentials. These commands are manual and separate from scheduled `sync-and-publish` Second Brain publication.
- Second Brain: `POST /api/v1/second-brain-context/snapshots` requires the device credential and publishes one immutable strict snapshot. Latest revision/time/age is exposed through the safe sync-status projection, not through vault data.

`second-brain-context.v1` is separate from `coaching-context.v1`. Its strict envelope is `schemaVersion`, `athleteId`, `revision`, `publishedAt`, `contentHash`, `selectedFields`, and `context`. The only optional context sections are `availability`, `trainingPreferences`, `constraints`, `wellbeingCheckIns`, and `activityReflections`; their exact closed fields and numeric/cardinality limits are defined in `docs/plans/CLOUD_STRAVA_SECOND_BRAIN_ARCHITECTURE.md`. Version 1 permits no arbitrary free text, goal or prescription, note/vault identity, path, attachment, secret, or raw provider data. `selectedFields` must exactly match the present sections, and the encoded request is limited to 64 KiB.

Cloud authorization errors add stable `UNAUTHENTICATED` and `FORBIDDEN` codes; provider and durable-work failures use non-secret `RATE_LIMITED`, `UNAVAILABLE`, and `CONFLICT` outcomes as applicable. Provider/device tokens and raw-object keys are never returned by status or dashboard contracts. A short-lived raw-object access result may be created only after current athlete authorization.

Scheduled reconciliation is bounded to 25 connected athletes and 25 claimed jobs per invocation. Each athlete receives one stable 48-hour reconciliation request with at most three pages and 90 activities. The handler records invocation usage before work; a hard-stop guardrail returns a successful paused result with no new work rather than deleting or bypassing durable state.

## Separate activity feedback contracts

`GET /api/v1/activities/:activityId/feedback` returns independent `coachFeedback`, `athleteFeedback`, and `legacyReviews` values. Coach feedback is generated from recorded metrics and an approved plan snapshot; athlete feedback is an owner-approved local artifact. A missing athlete value is presented as `Athlete feedback has not been provided.`. `GET /api/v1/activities/:activityId/legacy-reviews` exposes preserved mixed reviews without populating either current field.

`POST /api/v1/activities/:activityId/coach-review` queues or retries cloud generation and returns `202`. `GET /api/v1/sync/device/activities/:activityId/feedback-context` supplies the exact activity revision and current feedback to a paired device. `POST /api/v1/sync/device/athlete-feedback/publish` accepts a hash-validated approved artifact and uses activity and athlete-feedback revisions for idempotent publication; stale or competing artifacts return `409`.

## Athlete journal contracts

`GET|PUT /api/v1/activities/:activityId/reflection` reads or revision-safely saves optional athlete-authored training/race reflection answers. `GET /api/v1/wellbeing-check-ins?from=YYYY-MM-DD&to=YYYY-MM-DD` reads at most 31 athlete-scoped local dates, and `PUT /api/v1/wellbeing-check-ins/:date` saves or skips one date. Saving a check-in requires at least one answer; skipping is explicit. These endpoints use the standard envelopes and owner session for writes. They do not mutate activity metrics, plans, predictions, completion state, or automatic coach inputs.

The paired-device `GET /api/v1/sync/device/wellbeing-check-ins` endpoint supplies the same bounded date-range records. The activity feedback context includes the activity reflection and the activity date plus following-day check-ins as athlete-authored context.

Online upload clients should use `POST /api/v1/imports/upload/initiate` to obtain a short-lived athlete-scoped R2 PUT URL and required headers, then `POST /api/v1/imports/upload/complete` with the checksum and immutable import identity. The legacy multipart endpoint remains available for smaller uploads and uses the same cloud normalizer. Uploads are limited to 15 MiB, and CSV normalization is bounded to 100 rows per batch.

### Online AI coach settings
- `GET /api/v1/coaching/ai-settings`: authenticated owner and active athlete; returns effective provider/model, revision, and booleans for server credential presence.
- `PUT /api/v1/coaching/ai-settings`: accepts `{provider, modelId, expectedRevision}`; saves atomically after live compatible-model validation and returns 409 on a revision conflict. Credentials and arbitrary URLs are never accepted.
- `GET /api/v1/coaching/ai-models?provider=openai|openrouter`: returns selectable compatible models plus `stale`; OpenRouter catalog results are cached for 15 minutes. A stale catalog is display-only and cannot validate a changed selection.
- Existing `POST /api/v1/activities/:activityId/coach-review` remains bodyless-compatible. Regeneration accepts `{regenerate:true, expectedReviewRevision}`; a stale review revision returns 409.

## Conversation-led Coach (V2 first iteration)

The online owner-session Coach API uses strict Zod contracts in `packages/core/src/contracts/coach-chat.ts`. All responses set `Cache-Control: private, no-store`. Message text is never placed in action URLs.

| Method and route | Contract and behavior |
| --- | --- |
| `GET /api/v1/coaching/chat/context?topic=&recordType=&recordId=` | Returns current source states, effective context, deterministic opening, semantic fingerprint and application-built actions. Read-only; no provider call. |
| `GET /api/v1/coaching/chat/conversation?before={sequence}` | Returns generation/sequence, latest forty messages, current turn state and older-page availability. Read-only. |
| `POST /api/v1/coaching/chat/turns` | Strict body: `clientTurnId`, expected generation/sequence, bounded text, topic, nullable selected record and context fingerprint. Persists one user message before provider generation. |
| `POST /api/v1/coaching/chat/turns/{turnId}/retry` | Strict body: expected generation/attempt, new retry UUID and refreshed context fingerprint. Retries the latest failed or expired turn without duplicating the user message. |
| `DELETE /api/v1/coaching/chat/conversation` | Strict body: expected generation/sequence. Transactionally clears content and advances generation; retains content-free usage counters. |

Mutations require same-origin requests and a signed-in owner session; device/internal credentials are rejected. Actor scope is derived by the server. Requests over 32 KiB, unknown fields, athlete messages over 4,000 characters, and replies over 8,000 characters are rejected. Provider attempts are separately limited to six/minute and sixty/UTC day per athlete; 429 responses include `Retry-After`. The full lifecycle and DTO shapes are in the [architecture implementation plan](plans/V2_FIRST_ITERATION_ARCHITECTURE_IMPLEMENTATION_PLAN.md).
