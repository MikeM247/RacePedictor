export class PrismaCloudActivityRepository {
  constructor(args: { prisma: any });
  findById(scope: any, activityId: string, options?: { includeElevation?: boolean }): Promise<any>;
  currentRevision(scope: any, activityId: string): Promise<number>;
}
