import { expect, test, type Page } from "@playwright/test";

type Status = "queued" | "processing" | "completed" | "failed";
function makeJob(id: string, status: Status, updatedAt = new Date(Date.now() - 120_000).toISOString()) {
  return { jobId: id, status, createdAt: updatedAt, updatedAt, availableAt: updatedAt, completedAt: status === "completed" ? updatedAt : null, attemptCount: 1, diagnosticCode: null, ...(status === "completed" ? { result: { added: 1, updated: 0, unchanged: 2 } } : {}) };
}
async function setup(page: Page, initial: ReturnType<typeof makeJob> | null = null) {
  let job = initial; let posts = 0; let connected = true; let failPost = false; let releasePost: (() => void) | null = null; let gate: Promise<void> | null = null;
  await page.route("**/api/v1/providers/strava/status", r => r.fulfill({ json: { data: { connection: { displayStatus: connected ? "connected" : "disconnected" } } } }));
  await page.route("**/api/v1/providers/strava/sync-latest", async r => {
    if (r.request().method() === "POST") { posts++; expect(r.request().postDataJSON()).toEqual({}); if (gate) await gate; if (failPost) return r.fulfill({ status: 503, json: { error: { message: "Unavailable" } } }); job = makeJob(`new-${posts}`, "queued"); }
    return r.fulfill({ status: r.request().method() === "POST" ? 202 : 200, json: { data: { job } } });
  });
  return { get posts() { return posts; }, setJob(value: ReturnType<typeof makeJob> | null) { job = value; }, disconnected() { connected = false; }, fail() { failPost = true; }, recover() { failPost = false; }, hold() { gate = new Promise<void>(resolve => { releasePost = resolve; }); }, release() { releasePost?.(); gate = null; } };
}
for (const [path, width] of [["/dashboard",390],["/dashboard/calendar",390],["/dashboard",1440],["/dashboard/calendar",1440]] as const) {
  test(`launch starts a fresh sync on ${path} at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 }); const api = await setup(page, makeJob("old", "completed")); api.hold();
    await page.goto(path); expect(api.posts).toBe(0); await page.getByRole("button", { name: "Sync", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sync with Strava" }); await expect(dialog).toContainText("Syncing…"); await expect(dialog).not.toContainText("Sync complete"); expect(api.posts).toBe(1);
    await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeDisabled(); await page.keyboard.press("Escape"); await expect(dialog).toBeVisible(); await expect(dialog.getByRole("button", { name: "Check status" })).toBeDisabled();
    await page.keyboard.press("Tab"); await expect(dialog.getByRole("status", { name: "Sync status" })).toBeFocused(); await page.keyboard.press("Shift+Tab"); await expect(dialog.getByRole("status", { name: "Sync status" })).toBeFocused();
    api.release(); await expect(dialog).toContainText("Sync queued"); api.setJob(makeJob("new-1", "completed")); await expect(dialog).toContainText("Sync complete. 1 added · 0 updated · 2 unchanged.", { timeout: 12000 }); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Sync again" }).click(); await expect.poll(() => api.posts).toBe(2); await expect(dialog).not.toContainText("Sync complete"); api.setJob(makeJob("new-2", "completed")); await expect(dialog).toContainText("Sync complete", { timeout: 12000 });
    await dialog.getByRole("button", { name: "Close sync dialog" }).click(); await expect(page.getByRole("button", { name: "Sync", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Sync", exact: true }).click(); await expect.poll(() => api.posts).toBe(3); await expect(dialog).not.toContainText("Sync complete");
  });
}

test("an existing active job resumes without another request and can recover after failure", async ({ page }) => {
  const api = await setup(page, makeJob("active", "processing")); await page.goto("/dashboard"); await page.getByRole("button", { name: "Sync", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Sync with Strava" });
  await expect(dialog).toContainText("Processing Strava activities"); expect(api.posts).toBe(0); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeDisabled(); api.setJob(makeJob("active", "failed")); await expect(dialog).toContainText("Sync stopped before finishing", { timeout: 12000 }); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeEnabled(); await dialog.getByRole("button", { name: "Sync again" }).click(); await expect.poll(() => api.posts).toBe(1);
});

test("a recent terminal job waits for cooldown then starts one fresh attempt", async ({ page }) => {
  const api = await setup(page);
  await page.goto("/dashboard"); api.setJob(makeJob("recent", "completed", new Date(Date.now() - 58_000).toISOString())); await page.getByRole("button", { name: "Sync", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sync with Strava" });
  await expect(dialog).toContainText("cooldown"); await expect(dialog).not.toContainText("Sync complete");
  await expect.poll(() => api.posts, { timeout: 10000 }).toBe(1); await expect(dialog).toContainText("Sync queued");
});

test("cooldown, disconnected, and uncertain requests remain recoverable", async ({ page }) => {
  const api = await setup(page, makeJob("recent", "completed", new Date().toISOString())); await page.goto("/dashboard"); await page.getByRole("button", { name: "Sync", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Sync with Strava" }); await expect(dialog).toContainText("cooldown"); expect(api.posts).toBe(0); await expect(dialog).not.toContainText("Sync complete"); await dialog.getByRole("button", { name: "Close sync dialog" }).click();
  api.disconnected(); await page.getByRole("button", { name: "Sync", exact: true }).click(); await expect(dialog).toContainText("Strava is not connected"); await expect(dialog.getByRole("link", { name: "Open Strava settings" })).toBeVisible(); await dialog.getByRole("button", { name: "Close sync dialog" }).click();
});

test("an uncertain POST requires status recovery before retry", async ({ page }) => {
  const api = await setup(page); api.fail(); await page.goto("/dashboard"); await page.getByRole("button", { name: "Sync", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Sync with Strava" }); await expect(dialog).toContainText("Could not confirm the request"); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeEnabled(); await expect(dialog.getByRole("button", { name: "Sync latest activities" })).toBeDisabled(); api.recover(); await dialog.getByRole("button", { name: "Check status" }).click(); await expect(dialog.getByRole("button", { name: "Sync latest activities" })).toBeEnabled(); await dialog.getByRole("button", { name: "Sync latest activities" }).click(); await expect.poll(() => api.posts).toBe(2);
});


test("timed-out POST unlocks the dialog and requires a status check", async ({ page }) => {
  const api = await setup(page); api.hold(); await page.goto("/dashboard"); await page.getByRole("button", { name: "Sync", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Sync with Strava" });
  await expect(dialog).toContainText("Syncing…"); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeDisabled(); await expect(dialog).toContainText("Could not confirm the request", { timeout: 16000 }); await expect(dialog.getByRole("button", { name: "Close sync dialog" })).toBeEnabled(); await expect(dialog.getByRole("button", { name: "Sync latest activities" })).toBeDisabled(); api.release(); await dialog.getByRole("button", { name: "Close sync dialog" }).click();
});
