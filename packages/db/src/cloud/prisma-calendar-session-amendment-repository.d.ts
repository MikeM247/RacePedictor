export class PrismaCalendarSessionAmendmentRepository {
  constructor(args: { prisma: any });
  listActiveCalendar(scope: any, range: { from: string; to: string }): Promise<any[]>;
  amendInTransaction(transaction: any, scope: any, sessionId: string, input: {
    operation: "amend" | "reschedule" | "skip" | "restore";
    expectedRevision: number;
    reason: string;
    idempotencyKey: string;
    changes: Record<string, unknown>;
    actorKind?: "user" | "external-coach";
  }): Promise<any>;
}
export function previewCalendarSessionAmendment(plan: any, current: any, status: string, input: any, now?: Date): any;
