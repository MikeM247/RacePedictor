import type { AthleteScope } from "../contracts/auth.ts";
import type {
  StravaBackfillWindow,
  StravaBatchCheckpoint,
  StravaReconciliationWindow,
} from "../contracts/strava.ts";

export type StravaIngestionJobEvent =
  | Readonly<{
      kind: "activity";
      providerActivityId: string;
      aspect: "create" | "update" | "delete";
      occurredAt: string;
    }>
  | Readonly<{
      kind: "athlete_deauthorization";
      occurredAt: string;
    }>
  | Readonly<{
      kind: "backfill";
      request: StravaBackfillWindow;
      checkpoint: StravaBatchCheckpoint;
    }>
  | Readonly<{
      kind: "reconciliation";
      request: StravaReconciliationWindow;
      checkpoint: StravaBatchCheckpoint;
    }>;

export type ClaimedStravaIngestionJob = Readonly<{
  id: string;
  athleteId: string;
  webhookEventId: string | null;
  attempt: number;
  leaseToken: string;
  event: StravaIngestionJobEvent;
}>;

export type StravaJobClaimRequest = Readonly<{
  workerId: string;
  leaseToken: string;
  claimedAt: string;
  leaseTimeoutSeconds: number;
  maxAttempts: number;
}>;

export type StravaSyncResult = Readonly<{ added: number; updated: number; unchanged: number }>;

export type StravaJobCompletion = Readonly<{
  job: ClaimedStravaIngestionJob;
  occurredAt: string;
  result?: StravaSyncResult;
}>;

export type StravaJobFailure = StravaJobCompletion & Readonly<{
  diagnosticCode: string;
}>;

export type StravaBackfillJobSummary = Readonly<{
  jobId: string;
  status: "queued" | "processing" | "completed" | "failed" | "dead_letter";
  createdAt: string;
  updatedAt: string;
  availableAt: string;
  completedAt: string | null;
  attemptCount: number;
  diagnosticCode: string | null;
  result?: StravaSyncResult;
}>;

/** Durable state transitions must compare the claim's lease token. */
export interface StravaIngestionJobRepository {
  enqueueBatch(
    scope: AthleteScope,
    input:
      | { kind: "backfill"; request: StravaBackfillWindow }
      | { kind: "reconciliation"; request: StravaReconciliationWindow },
  ): Promise<Readonly<{ jobId: string; reused: boolean }>>;
  listRecentBackfills(scope: AthleteScope): Promise<readonly StravaBackfillJobSummary[]>;
  claimNext(input: StravaJobClaimRequest): Promise<ClaimedStravaIngestionJob | null>;
  claimById(jobId: string, input: StravaJobClaimRequest): Promise<ClaimedStravaIngestionJob | null>;
  markCompleted(input: StravaJobCompletion): Promise<void>;
  /** A retry may retain batch progress so provider calls are never repeated unnecessarily. */
  markRetry(input: StravaJobFailure & { availableAt: string; checkpoint?: StravaBatchCheckpoint }): Promise<void>;
  /** A planned provider-window yield retains its lease attempt and checkpoint. */
  markDeferred(input: StravaJobFailure & { availableAt: string; checkpoint?: StravaBatchCheckpoint }): Promise<void>;
  markTerminal(input: StravaJobFailure): Promise<void>;
  markDeadLetter(input: StravaJobFailure): Promise<void>;
}

/** Inject Next `after()` or Vercel `waitUntil` at the composition root. */
export interface DurableWebhookJobScheduler {
  schedule(jobId: string): void;
}
