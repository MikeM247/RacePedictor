import assert from "node:assert/strict";
import test from "node:test";
import { CalendarCache, type CalendarSnapshot } from "../lib/calendar-cache.ts";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const range = (year: number) => ({ month: year + "-01", from: year + "-01-01", to: year + "-02-04" });
const ready: CalendarSnapshot = {
  sessions: [], activities: [], timezone: "UTC", planReadStatus: "active",
  scheduleReadStatus: "effective", activitiesReadStatus: "available",
};
const parse = (raw: unknown) => raw as CalendarSnapshot;

test("shared weeks and different years use independent entries, and a late pre-edit response cannot replace a saved edit", async () => {
  const requests: { signal: AbortSignal; resolve: (data: unknown) => void }[] = [];
  const cache = new CalendarCache((_, signal) => new Promise((resolve) => requests.push({ signal, resolve })));
  const jan = cache.month(range(2026), parse);
  assert.equal(cache.month(range(2026), parse), jan);
  assert.notEqual(cache.month(range(2027), parse), jan);
  assert.notEqual(cache.month({ ...range(2026), to: "2026-02-11" }, parse), jan);
  jan.subscribe(() => {});
  jan.ensure();
  jan.ensure();
  assert.equal(requests.length, 1);
  cache.invalidate();
  assert.ok(requests[0].signal.aborted);
  requests[1].resolve(ready);
  requests[0].resolve({ ...ready, timezone: "Asia/Tokyo" });
  await settle();
  assert.equal(jan.snapshot().data, ready);
  assert.equal(requests.length, 2);
});

test("partial failure leaves a complete calendar available and clearing the scope discards selection and pending reads", async () => {
  const cache = new CalendarCache(async () => ({ ...ready, activitiesReadStatus: "unavailable" }));
  const jan = cache.month(range(2026), parse);
  const view = { anchor: "2026-01-01", selected: "2026-01-10", timezone: "UTC" };
  cache.remember(view, jan);
  jan.subscribe(() => {});
  jan.accept(ready);
  cache.invalidate();
  await settle();
  assert.equal(jan.snapshot().data, ready);
  assert.ok(jan.snapshot().error);
  const other = new CalendarCache(async () => ready);
  assert.equal(other.view, undefined);
  assert.equal(other.month(range(2026), parse).snapshot().data, null);
  cache.invalidate();
  cache.clear();
  await settle();
  assert.equal(cache.view, undefined);
  assert.equal(jan.snapshot().data, null);
});
