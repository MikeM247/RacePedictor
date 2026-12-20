import { homeTrainingSchema, type HomeTraining } from "../../../packages/core/src/contracts/home-training.ts";
import { HomeResource } from "./home-cache.ts";

export function createTrainingResource(read: (signal: AbortSignal) => Promise<unknown>) {
  return new HomeResource<{ summary: HomeTraining; errors: { lastRun: boolean; nextSession: boolean } }>(
    async (signal, previous) => {
      const next = homeTrainingSchema.parse(await read(signal));
      const errors = { lastRun: next.lastRun.status === "unavailable", nextSession: next.nextSession.status === "unavailable" };
      for (const key of ["lastRun", "nextSession"] as const) {
        const saved = previous?.summary[key];
        if (errors[key] && saved?.status === "ready") next[key] = saved;
      }
      return { summary: next, errors };
    },
  );
}
