import assert from "node:assert/strict";
import test from "node:test";
import { HomeResource } from "../lib/home-cache.ts";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("Home shares a read across navigation and keeps the result fresh on return", async () => {
  let calls = 0;
  const resource = new HomeResource(async () => ++calls);
  const unsubscribe = resource.subscribe(() => {});
  resource.ensure();
  unsubscribe();
  resource.subscribe(() => {});
  resource.ensure();
  await settle();
  resource.ensure();
  assert.equal(calls, 1);
  assert.equal(resource.snapshot().data, 1);
});

test("offscreen Sync invalidates without fetching and an older response cannot overwrite it", async () => {
  const reads: { signal: AbortSignal; resolve: (value: number) => void }[] = [];
  const resource = new HomeResource<number>((signal) => new Promise((resolve) => reads.push({ signal, resolve })));
  resource.accept(1);
  const leave = resource.subscribe(() => {});
  resource.invalidate();
  leave();
  resource.invalidate();
  assert.equal(reads.length, 1);
  assert.ok(reads[0].signal.aborted);
  resource.subscribe(() => {});
  resource.ensure();
  assert.equal(resource.snapshot().data, 1);
  reads[1].resolve(3);
  reads[0].resolve(2);
  await settle();
  assert.equal(resource.snapshot().data, 3);
});

test("stale values survive a refresh error, but clear and account changes isolate them", async () => {
  const first = new HomeResource<string>(async () => { throw new Error("offline"); }, 0);
  const second = new HomeResource<string>(async () => "other");
  first.subscribe(() => {});
  first.accept("last run");
  first.ensure();
  await settle();
  assert.deepEqual(first.snapshot(), { data: "last run", error: "offline" });
  assert.equal(second.snapshot().data, null);
  first.ensure();
  first.clear();
  await settle();
  assert.deepEqual(first.snapshot(), { data: null, error: "" });
});

test("a partial training outage retains only unavailable cards and authoritative empty clears them", async () => {
  const { createTrainingResource } = await import("../lib/home-training-resource.ts");
  const ready = { status: "ready", item: { id: "run", title: "Yesterday", detail: "5 km", date: null } };
  const empty = { status: "empty" };
  const values = [
    { lastRun: ready, nextSession: ready },
    { lastRun: { status: "unavailable" }, nextSession: empty },
    { lastRun: empty, nextSession: empty },
  ];
  const resource = createTrainingResource(async () => ({ timezone: "UTC", ...values.shift() }));
  resource.subscribe(() => {});
  resource.ensure();
  await settle();
  resource.invalidate();
  await settle();
  assert.deepEqual(resource.snapshot().data, {
    summary: { timezone: "UTC", lastRun: ready, nextSession: empty },
    errors: { lastRun: true, nextSession: false },
  });
  resource.invalidate();
  await settle();
  assert.deepEqual(resource.snapshot().data?.summary.lastRun, empty);
});

test("Home advances only explicitly matched sessions and retains an outstanding same-day run", async () => {
  const { nextRunningSession } = await import("../lib/server/home-training.ts");
  const today = "2026-12-22";
  const easy = { id: "easy", title: "Easy supporting run", kind: "run", effectiveDate: today,
    durationMinutes: 64, distanceMeters: 8000, intensityRpe: 3, status: "upcoming" } as const;
  const completed = { ...easy, completion: { id: "match", activityId: "actual" } };
  const other = { ...easy, id: "second", startTime: "17:00" };
  const next = { ...easy, id: "progression", effectiveDate: "2026-12-24" };
  const selected = (runs: Parameters<typeof nextRunningSession>[0]) => {
    const result = nextRunningSession(runs, today);
    return result.status === "ready" ? result.item.id : result.status;
  };
  assert.equal(selected([easy, next]), "easy");
  assert.equal(selected([completed, next]), "progression");
  assert.equal(selected([completed, next, other]), "second");
  assert.equal(selected([completed]), "empty");
});
