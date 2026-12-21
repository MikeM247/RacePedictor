-- CreateTable
CREATE TABLE "coaching_memories" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "athleteId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planVersion" INTEGER NOT NULL,
    "planHash" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "activityRevision" INTEGER NOT NULL,
    "reflectionRevision" INTEGER NOT NULL,
    "sessionId" TEXT,
    "sessionRevision" INTEGER,
    "kind" TEXT NOT NULL,
    "guidance" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "approvedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "throughDate" TEXT NOT NULL,
    "supersededAt" TIMESTAMPTZ(3),
    "supersedesId" TEXT,
    "approvalHash" TEXT NOT NULL,

    CONSTRAINT "coaching_memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coaching_memories_supersedesId_key" ON "coaching_memories"("supersedesId");

-- CreateIndex
CREATE UNIQUE INDEX "coaching_memories_approvalHash_key" ON "coaching_memories"("approvalHash");

-- CreateIndex
CREATE INDEX "coaching_memories_userId_athleteId_planId_supersededAt_thro_idx" ON "coaching_memories"("userId", "athleteId", "planId", "supersededAt", "throughDate");

-- AddForeignKey
ALTER TABLE "coaching_memories" ADD CONSTRAINT "coaching_memories_userId_athleteId_fkey" FOREIGN KEY ("userId", "athleteId") REFERENCES "athlete_access"("userId", "athleteId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coaching_memories" ADD CONSTRAINT "coaching_memories_athleteId_planId_fkey" FOREIGN KEY ("athleteId", "planId") REFERENCES "training_plan_projections"("athleteId", "planId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coaching_memories" ADD CONSTRAINT "coaching_memories_activityId_athleteId_fkey" FOREIGN KEY ("activityId", "athleteId") REFERENCES "Activity"("id", "athleteId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "coaching_memories" ADD CONSTRAINT "coaching_memory_scope" CHECK (
 ("kind" = 'session' AND "sessionId" IS NOT NULL AND "sessionRevision" IS NOT NULL)
 OR ("kind" = 'plan' AND "sessionId" IS NULL AND "sessionRevision" IS NULL)
);
