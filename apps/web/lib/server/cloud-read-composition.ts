import { readMonthContext, readWeekPurposes } from "./week-purposes.ts";
import {
  getCloudPrismaClient,
  PrismaCloudActivityRepository,
  PrismaCloudCoachingRepository,
  PrismaCalendarSessionAmendmentRepository,
  PrismaCloudDashboardRepository,
  PrismaOnlineStatusRepository,
  PrismaSyncChangeRepository,
  PrismaTrainingPlanProjectionActivator,
  PrismaTrainingPlanGoalContextRepository,
  PrismaActivityReviewRepository,
  PrismaAthleteFeedbackRepository,
  PrismaAthleteJournalRepository,
  PrismaCoachChatRepository,
  PrismaCoachVoiceRepository,
  PrismaCoachProgressiveDictationRepository,
  createTrainingPlanGoalContextReader,
} from "../../../../packages/db/src/cloud/index.js";
import { readCoachingReview } from "./coaching-memory.ts";
import { assertServerRuntime } from "./server-runtime.ts";

assertServerRuntime("cloud-read-composition");

let singleton: ReturnType<typeof buildComposition> | undefined;

function buildComposition() {
  const prisma = getCloudPrismaClient();
  return Object.freeze({
    readCoachingReview,
    readWeekPurposes,
    readMonthContext,
    activities: new PrismaCloudActivityRepository({ prisma }),
    coaching: new PrismaCloudCoachingRepository({ prisma }),
    goalContexts: new PrismaTrainingPlanGoalContextRepository({ prisma }),
    calendarSessions: new PrismaCalendarSessionAmendmentRepository({ prisma }),
    planActivation: new PrismaTrainingPlanProjectionActivator({ prisma }),
    dashboard: new PrismaCloudDashboardRepository({ prisma }),
    status: new PrismaOnlineStatusRepository({ prisma }),
    changes: new PrismaSyncChangeRepository({ prisma }),
    activityReviews: new PrismaActivityReviewRepository({ prisma }),
    athleteFeedback: new PrismaAthleteFeedbackRepository({ prisma }),
    journal: new PrismaAthleteJournalRepository({ prisma }),
    coachChat: new PrismaCoachChatRepository({ prisma }),
    coachVoice: new PrismaCoachVoiceRepository({ prisma }),
    coachProgressiveDictation: new PrismaCoachProgressiveDictationRepository({ prisma }),
  });
}

export function getCloudReadComposition() {
  singleton ??= buildComposition();
  return singleton;
}

/** Transaction clients can read projections without constructing write-capable services. */
export function createCloudGoalContextReadComposition(prisma = getCloudPrismaClient()) {
  return Object.freeze({
    coaching: new PrismaCloudCoachingRepository({ prisma }),
    goalContexts: createTrainingPlanGoalContextReader({ prisma }),
  });
}
