import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { CoachConversationMessage, CoachConversationState, CoachRecordReference, CoachTopic } from "../../../packages/core/src/contracts/coach-chat.ts";

const now = "2026-10-22T05:00:00.000Z";
const activityRef = { type: "activity", id: "activity_latest_01" } as const;
const sessionRef = { type: "session", id: "session_next_01" } as const;

function context(topic: "reflect" | "prepare" | "general" = "reflect") {
  return {
    localDate: "2026-10-22", timezone: "Africa/Johannesburg", fingerprint: "a".repeat(64), suggestedTopic: "reflect", selectedTopic: topic,
    opening: { kind: topic === "reflect" ? "reflect" : "prepare", text: topic === "reflect" ? "How did your 8 km run feel?" : "Your next approved session is Easy run on 2026-10-23." },
    sources: { goal: "available", plan: "available", activity: "available", schedule: "available", wellbeing: "missing" },
    goal: { title: "Build toward Comrades", target: "Finish comfortably" }, plan: { id: "plan_current_01", version: 3, approvalHash: "b".repeat(64) },
    todaySchedule: { kind: "unscheduled", message: "No session is scheduled today." },
    latestActivity: { id: activityRef.id, title: "Morning 8 km run", sport: "run", occurredAt: now, localDate: "2026-10-22", distanceM: 8000, elapsedTimeS: 2880, avgPaceSecPerKm: 360, elevationGainM: 50, revision: 2, review: null },
    nextSession: { id: sessionRef.id, planId: "plan_current_01", date: "2026-10-23", title: "Easy run", kind: "run", status: "upcoming", revision: 1, purpose: "Build aerobic consistency", prescription: "Run conversationally for 40 minutes.", durationMinutes: 40, distanceMeters: null, startTime: "06:00", cautions: ["Stop if pain changes your gait."], warnings: [] },
    recentActivities: [], wellbeing: null,
    actions: [
      { label: "View race plan", href: "/dashboard/plan", kind: "plan" },
      { label: "View last activity", href: `/dashboard/activities?activityId=${activityRef.id}&returnTo=%2Fdashboard%2Fcoach`, kind: "activity" },
      { label: "View next session", href: "/dashboard/calendar?date=2026-10-23&session=session_next_01", kind: "session" },
    ], selectedRecord: topic === "reflect" ? activityRef : topic === "prepare" ? sessionRef : null,
    ambiguousSessionIds: [], ambiguousSessions: [], canSend: true,
  };
}

function message(id: string, sequence: number, role: "user" | "assistant", text: string, turnState: "processing" | "completed" | "failed" | "abandoned" | "expired", selectedRecord: CoachRecordReference | null = activityRef, topic: CoachTopic | null = "reflect"): CoachConversationMessage {
  return { id, sequence, generation: 1, role, text, createdAt: now, topic, selectedRecord, turnState };
}

function conversation(messages: CoachConversationMessage[] = [], currentTurn: CoachConversationState["currentTurn"] = null): CoachConversationState {
  return { generation: 1, sequence: messages.length ? Math.max(...messages.map((item) => item.sequence)) : 0, messages, hasOlder: false, oldestSequence: messages[0]?.sequence ?? null, currentTurn };
}

async function mockSession(page: Page) {
  await page.route("**/api/v1/coaching/chat/history", (route) => route.fulfill({ json: { data: { items: [], nextBefore: null } } }));
  await page.route("**/api/v1/auth/session", (route) => route.fulfill({ json: { data: { authenticated: true, actor: { userId: "owner_test", activeAthleteId: "athlete_test", credentialKind: "session" }, reason: null } } }));
}

async function resumeLatest(page: Page) {
  await page.locator(".coach-chat-sidebar section button").first().click();
}

async function confirmAndStartNewChat(page: Page) {
  await page.getByRole("button", { name: "Clear chat", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Clear this chat?" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByText(/save.*Previous chats/i)).toBeVisible();
  await confirmation.getByRole("button", { name: "Save and start new" }).click();
}

async function confirmDiscardChat(page: Page) {
  await page.getByRole("button", { name: "Clear chat", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Clear this chat?" });
  await expect(confirmation.getByRole("button", { name: "Save and start new" })).toBeVisible();
  await confirmation.getByRole("button", { name: "Clear without saving" }).click();
}

test("complete Coach panel fits desktop viewports and bounds long drafts", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("reflect") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation(Array.from({ length: 40 }, (_, index) => message(`fit_${index}`, index + 1, index % 2 ? "assistant" : "user", "A long observation. ".repeat(30), "completed"))) } }));
  for (const viewport of [{ width: 1366, height: 768 }, { width: 1896, height: 910 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/dashboard/coach");
    await resumeLatest(page);
    await expect(page.getByText("Ready", { exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Message ORBIT" }).fill("Draft line\n".repeat(150));
    await expect.poll(() => page.locator(".coach-chat-panel").evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(viewport.height);
    for (const selector of [".coach-composer textarea", ".coach-send-button", ".coach-action-row", ".coach-chat-boundary"]) {
      const rect = await page.locator(selector).boundingBox();
      expect(rect!.y).toBeGreaterThanOrEqual(0);
      expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(await page.locator(".coach-transcript").evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  }
});

test("desktop and mobile chat screens render without horizontal overflow", async ({ page }, testInfo) => {
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("reflect") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  const captureDirectory = process.env.RACEPREDICTOR_UI_CAPTURE_DIR ?? testInfo.outputDir;
  mkdirSync(captureDirectory, { recursive: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dashboard/coach");
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  const topicButtons = page.locator(".coach-topic-picker button");
  const topicHeight = await topicButtons.first().evaluate((button) => button.getBoundingClientRect().height);
  expect(topicHeight).toBeLessThanOrEqual(32);
  const selectedTopic = page.locator(".coach-topic-picker button[aria-pressed='true']");
  await expect(selectedTopic).toHaveCount(1);
  expect(await selectedTopic.evaluate((button) => getComputedStyle(button).borderBottomWidth)).toBe("2px");
  await expect(page.getByRole("link", { name: "View race plan" })).toBeVisible();
  await expect(page.getByLabel("Message ORBIT")).toBeVisible();
  const composerHeight = await page.locator(".coach-composer textarea").evaluate((input) => input.getBoundingClientRect().height);
  expect(composerHeight).toBeGreaterThanOrEqual(116);
  expect(composerHeight).toBeLessThanOrEqual(120);
  const composerLabel = page.locator(".coach-composer-label");
  await expect(composerLabel).toHaveText("Message ORBIT");
  expect(await composerLabel.evaluate((label) => getComputedStyle(label).position)).toBe("absolute");
  expect(await composerLabel.evaluate((label) => label.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(captureDirectory, "orbit-chat-desktop.png"), animations: "disabled" });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".dashboard-mobile-header")).toBeVisible();
  await expect(page.locator(".coach-mobile-context-launcher")).toBeVisible();
  await expect.poll(() => page.locator(".coach-mobile-avatar img").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.join(captureDirectory, "orbit-chat-mobile.png"), animations: "disabled" });

  for (const viewport of [{ width: 360, height: 640 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    const bounds = await page.evaluate(() => {
      const panel = document.querySelector(".coach-chat-panel")!.getBoundingClientRect();
      const send = document.querySelector(".coach-send-button")!.getBoundingClientRect();
      return { width: document.documentElement.scrollWidth, viewport: innerWidth, panelTop: panel.top, panelBottom: panel.bottom, sendBottom: send.bottom };
    });
    expect(bounds.width).toBeLessThanOrEqual(bounds.viewport);
    expect(bounds.panelTop).toBeGreaterThanOrEqual(0);
    expect(bounds.panelBottom).toBeLessThanOrEqual(viewport.height);
    if (viewport.height < 540) {
      // Short windows intentionally scroll the panel when fixed controls and the
      // readable transcript minimum cannot fit together.
      await page.locator(".coach-chat-panel").hover({ position: { x: 5, y: 5 } });
      await page.mouse.wheel(0, 2000);
    }
    await expect.poll(() => page.locator(".coach-send-button").evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(viewport.height);
  }
});
test("mobile Coach keeps the chat edge to edge and exposes navigation, context, and conversation actions", async ({ page }) => {
  await mockSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/coaching/chat/context**", (route) => {
    const topic = new URL(route.request().url()).searchParams.get("topic");
    return route.fulfill({ json: { data: context(topic === "prepare" || topic === "general" ? topic : "reflect") } });
  });
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  await page.route("**/api/v1/coaching/chat/history**", (route) => route.fulfill({ json: { data: { items: [], nextBefore: null } } }));
  await page.route("**/api/v1/wellbeing-check-ins?**", (route) => route.fulfill({ json: { data: { items: [] } } }));
  await page.goto("/dashboard/coach");

  await expect(page.getByText(/AI coach · Ready/)).toBeVisible();
  await expect(page.locator(".coach-v2-goal-strip")).toHaveCount(0);
  await expect(page.locator(".coach-v2-toolbar")).toHaveCount(0);
  await expect(page.locator(".dashboard-nav-primary")).toBeHidden();
  await expect(page.locator(".coach-mobile-context-launcher")).toContainText("Morning 8 km run");
  await expect(page.locator(".coach-action-link--plan")).toBeHidden();
  await expect(page.locator(".coach-action-link--activity")).toBeVisible();
  await expect(page.locator(".coach-action-link--session")).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Keep this while I change the context.");
  await page.locator(".coach-mobile-context-launcher").click();
  const contextDialog = page.getByRole("dialog", { name: "Choose a topic" });
  await expect(contextDialog.getByRole("button", { name: "Prepare for next training" })).toHaveAttribute("aria-pressed", "false");
  await contextDialog.getByRole("button", { name: "Prepare for next training" }).click();
  await expect(contextDialog).toBeHidden();
  await expect(composer).toHaveValue("Keep this while I change the context.");
  await expect(page.locator(".coach-mobile-context-launcher")).toContainText("Easy run");

  const actionsTrigger = page.getByRole("button", { name: "Conversation actions" });
  await actionsTrigger.click();
  const actionsDialog = page.getByRole("dialog", { name: "Conversation actions" });
  await expect(actionsDialog.getByRole("button", { name: /Previous chats/ })).toBeVisible();
  await expect(actionsDialog.getByRole("button", { name: /Clear chat/ })).toBeVisible();
  await expect(actionsDialog.getByRole("button", { name: /Daily check-in/ })).toBeVisible();
  await actionsDialog.getByRole("button", { name: /Daily check-in/ }).click();
  const checkInDialog = page.getByRole("dialog", { name: "Daily check-in" });
  await checkInDialog.getByRole("button", { name: "Check in", exact: true }).click();
  await expect(checkInDialog.getByRole("combobox", { name: "How do you feel overall?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actionsTrigger).toBeFocused();

  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.getByRole("dialog", { name: "Navigation" });
  await expect(navigation.getByRole("link", { name: "Home", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Calendar", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Readiness", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();

  const fit = await page.evaluate(() => ({
    pageWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    panelBottom: document.querySelector(".coach-chat-panel")!.getBoundingClientRect().bottom,
    inputFontSize: getComputedStyle(document.querySelector(".coach-composer textarea")!).fontSize,
    sendHeight: document.querySelector(".coach-send-button")!.getBoundingClientRect().height,
  }));
  expect(fit.pageWidth).toBeLessThanOrEqual(fit.viewportWidth);
  expect(fit.panelBottom).toBeLessThanOrEqual(844);
  expect(fit.inputFontSize).toBe("16px");
  expect(fit.sendHeight).toBeGreaterThanOrEqual(44);

  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(composer).toBeVisible();
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
});
test("Clear chat archives a pending discussion, keeps the draft and opens read-only history", async ({ page }) => {
  await mockSession(page);
  const original = message("saved_question", 1, "user", "How should I approach next week?", "processing");
  let state = conversation([original], { id: "turn_pending", state: "processing", attempt: 1, safeErrorCode: null, messageSaved: true, retryable: false });
  let archived = false;
  const summary = { id: "archive_saved", generation: 1, title: original.text, startedAt: now, archivedAt: now, finalSequence: 1 };
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context(new URL(route.request().url()).searchParams.get("topic") === "general" ? "general" : "reflect") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/archive", async (route) => {
    expect(route.request().postDataJSON().expectedSequence).toBe(1);
    archived = true; state = { ...conversation(), generation: 2 };
    await route.fulfill({ json: { data: { archive: summary, conversation: state } } });
  });
  await page.route("**/api/v1/coaching/chat/history", (route) => route.fulfill({ json: { data: { items: archived ? [summary] : [], nextBefore: null } } }));
  await page.route("**/api/v1/coaching/chat/history/archive_saved", (route) => route.fulfill({ json: { data: { archive: summary, messages: [{ ...original, turnState: "abandoned" }], hasOlder: false, oldestSequence: 1 } } }));
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Keep this unsent question.");
  await confirmAndStartNewChat(page);
  await expect(page.getByText("Chat saved. New discussion started.")).toBeVisible();
  await expect(composer).toHaveValue("Keep this unsent question.");
  await expect(composer).toBeFocused();
  await expect(page.getByRole("button", { name: "Ask ORBIT", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("ORBIT is thinking…")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText(original.text)).toHaveCount(0);
  await page.getByRole("button", { name: "Previous chats", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Previous chats" });
  await dialog.getByRole("button", { name: new RegExp(original.text.replace("?", "\\?")) }).click();
  await expect(dialog.getByRole("list", { name: "Saved conversation messages" }).getByText(original.text)).toBeVisible();
  await expect(dialog.getByText(/Read only/)).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close previous chats" }).click();
  await expect(page.getByRole("button", { name: "Previous chats", exact: true })).toBeFocused();
  await expect(composer).toHaveValue("Keep this unsent question.");
  await page.reload();
  await expect(composer).toHaveValue("Keep this unsent question.");
});

test("Clear without saving removes the current discussion and unsent draft but keeps previous chats", async ({ page }) => {
  await mockSession(page);
  const original = message("discard_question", 1, "user", "A discussion to discard", "completed");
  let state = conversation([original]);
  let discardCount = 0;
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/discard", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ expectedGeneration: 1, expectedSequence: 1 });
    discardCount++;
    state = { ...conversation(), generation: 2 };
    await route.fulfill({ json: { data: { conversation: state } } });
  });
  await page.route("**/api/v1/coaching/chat/history", (route) => route.fulfill({ json: { data: { items: [], nextBefore: null } } }));
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Discard this unsent draft");
  await confirmDiscardChat(page);
  await expect(page.getByText("Chat cleared without saving.")).toBeVisible();
  await expect(composer).toHaveValue("");
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText(original.text)).toHaveCount(0);
  await expect.poll(() => discardCount).toBe(1);
  await page.getByRole("button", { name: "Previous chats", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Previous chats" }).getByText("No previous chats yet.")).toBeVisible();
});

test("failed discard retains the draft and retries with the same expected state", async ({ page }) => {
  await mockSession(page);
  const state = conversation([message("discard_retry", 1, "user", "Keep this until the clear succeeds", "completed")]);
  let attempts = 0;
  let requests: unknown[] = [];
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/discard", async (route) => {
    requests.push(route.request().postDataJSON());
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503, json: { error: { message: "Synthetic database outage" } } });
    return route.fulfill({ json: { data: { conversation: { ...conversation(), generation: 2 } } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Do not lose this draft");
  await confirmDiscardChat(page);
  const dialog = page.getByRole("dialog", { name: "Clear this chat?" });
  await expect(dialog.getByRole("alert")).toContainText("Could not confirm the clear");
  await expect(composer).toHaveValue("Do not lose this draft");
  await dialog.getByRole("button", { name: "Retry clearing" }).click();
  await expect(page.getByText("Chat cleared without saving.")).toBeVisible();
  await expect(composer).toHaveValue("");
  expect(requests).toEqual([{ expectedGeneration: 1, expectedSequence: 1 }, { expectedGeneration: 1, expectedSequence: 1 }]);
});

test("mobile conversation actions open the same save or discard choices", async ({ page }) => {
  await mockSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  await page.goto("/dashboard/coach");
  await page.getByRole("button", { name: "Conversation actions" }).click();
  await page.getByRole("dialog", { name: "Conversation actions" }).getByRole("button", { name: /Clear chat/ }).click();
  const confirmation = page.getByRole("dialog", { name: "Clear this chat?" });
  await expect(confirmation.getByRole("button", { name: "Save and start new" })).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "Clear without saving" })).toBeVisible();
  await confirmation.getByRole("button", { name: "Cancel" }).click();
});

test("a stale discard asks for a fresh choice before clearing the updated discussion", async ({ page }) => {
  await mockSession(page);
  let state = conversation([message("old_for_conflict", 1, "user", "The original discussion", "completed")]);
  const requests: unknown[] = [];
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/discard", async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      state = { ...conversation([{ ...message("new_in_other_tab", 1, "user", "A newer discussion from another tab", "completed"), generation: 2 }]), generation: 2 };
      return route.fulfill({ status: 409, json: { error: { message: "The conversation changed." } } });
    }
    state = { ...conversation(), generation: 2 };
    return route.fulfill({ json: { data: { conversation: state } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  await confirmDiscardChat(page);
  const conflictAlert = page.locator(".coach-v2-main .coach-v2-error[role=\"alert\"]").filter({ hasText: "The discussion changed" });
  await expect(conflictAlert).toContainText("Review the latest messages before choosing again.");
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText("A newer discussion from another tab")).toBeVisible();
  await conflictAlert.getByRole("button", { name: "Review chat" }).click();
  await confirmDiscardChat(page);
  await expect(page.getByText("Chat cleared without saving.")).toBeVisible();
  expect(requests).toEqual([{ expectedGeneration: 1, expectedSequence: 1 }, { expectedGeneration: 2, expectedSequence: 1 }]);
});

test("discard synchronizes tabs while preserving the other tab's draft", async ({ page, context: browserContext }) => {
  let state = conversation([message("discard_shared", 1, "user", "A shared discussion to discard", "completed")]);
  await browserContext.route("**/api/v1/auth/session", (route) => route.fulfill({ json: { data: { authenticated: true, actor: { userId: "owner_test", activeAthleteId: "athlete_test", credentialKind: "session" } } } }));
  await browserContext.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await browserContext.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await browserContext.route("**/api/v1/coaching/chat/conversation/discard", (route) => {
    state = { ...conversation(), generation: 2 };
    return route.fulfill({ json: { data: { conversation: state } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const second = await browserContext.newPage();
  await second.goto("/dashboard/coach");
  await page.getByRole("textbox", { name: "Message ORBIT" }).fill("Clear this tab's draft");
  await second.getByRole("textbox", { name: "Message ORBIT" }).fill("Keep this tab's draft");
  await confirmDiscardChat(page);
  await expect(page.getByText("Chat cleared without saving.")).toBeVisible();
  await expect(second.getByText("Chat cleared in another tab. New discussion started.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("");
  await expect(second.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Keep this tab's draft");
  await second.close();
});

test("failed archive retains transcript and draft and retries the same request identity", async ({ page }) => {
  await mockSession(page);
  let attempts = 0;
  let requestId = "";
  const state = conversation([message("save_failure", 1, "user", "A discussion to retain", "completed")]);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/archive", async (route) => {
    const input = route.request().postDataJSON();
    if (!requestId) requestId = input.requestId;
    expect(input.requestId).toBe(requestId); attempts++;
    await route.fulfill({ status: 503, json: { error: { message: "Synthetic database outage" } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  await page.getByRole("textbox", { name: "Message ORBIT" }).fill("Do not lose this draft");
  await confirmAndStartNewChat(page);
  await expect(page.getByRole("region", { name: "Conversation with ORBIT" }).getByRole("alert")).toContainText("Your messages and draft are kept here");
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText("A discussion to retain", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Do not lose this draft");
  await page.getByRole("button", { name: "Retry saving" }).click();
  await expect.poll(() => attempts).toBe(2);
});

test("archiving synchronizes tabs without discarding either draft", async ({ page, context: browserContext }) => {
  let state = conversation([message("shared_message", 1, "user", "A shared discussion", "completed")]);
  await browserContext.route("**/api/v1/auth/session", (route) => route.fulfill({ json: { data: { authenticated: true, actor: { userId: "owner_test", activeAthleteId: "athlete_test", credentialKind: "session" } } } }));
  await browserContext.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await browserContext.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await browserContext.route("**/api/v1/coaching/chat/conversation/archive", (route) => {
    state = { ...conversation(), generation: 2 };
    return route.fulfill({ json: { data: { archive: { id: "shared_archive", generation: 1, title: "A shared discussion", startedAt: now, archivedAt: now, finalSequence: 1 }, conversation: state } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const second = await browserContext.newPage();
  await second.goto("/dashboard/coach");
  await page.getByRole("textbox", { name: "Message ORBIT" }).fill("First tab draft");
  await second.getByRole("textbox", { name: "Message ORBIT" }).fill("Second tab draft");
  await confirmAndStartNewChat(page);
  await expect(page.getByText("Chat saved. New discussion started.")).toBeVisible();
  await expect(second.getByRole("list", { name: "Conversation messages" }).getByText("A shared discussion", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("First tab draft");
  await expect(second.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Second tab draft");
  await second.close();
});

test("a late retry response cannot replace the new discussion or its draft", async ({ page }) => {
  await mockSession(page);
  let state = conversation([message("late_question", 1, "user", "A saved failed question", "failed")], { id: "late_turn", state: "failed", attempt: 1, safeErrorCode: "PROVIDER_TIMEOUT", messageSaved: true, retryable: true });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let retryStarted = false;
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/turns/late_turn/retry", async (route) => { retryStarted = true; await held; await route.fulfill({ json: { data: { failure: { code: "STALE_REPLY", message: "This obsolete failure must not appear" } } } }); });
  await page.route("**/api/v1/coaching/chat/conversation/archive", (route) => {
    state = { ...conversation(), generation: 2 };
    return route.fulfill({ json: { data: { archive: { id: "late_archive", generation: 1, title: "A saved failed question", startedAt: now, archivedAt: now, finalSequence: 1 }, conversation: state } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  await page.getByRole("button", { name: "Retry reply" }).click();
  await expect.poll(() => retryStarted).toBe(true);
  await confirmAndStartNewChat(page);
  await expect(page.getByText("Chat saved. New discussion started.")).toBeVisible();
  await page.getByRole("textbox", { name: "Message ORBIT" }).fill("My new draft");
  const completed = page.waitForResponse("**/api/v1/coaching/chat/turns/late_turn/retry");
  release(); await completed;
  await expect(page.getByText("This obsolete failure must not appear")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("My new draft");
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText("A saved failed question")).toHaveCount(0);
});

test("Previous chats loads earlier saved messages and retries a failed history read", async ({ page }) => {
  await page.setViewportSize({ width: 1199, height: 900 });
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  let listAttempts = 0;
  const archive = { id: "paged_archive", generation: 1, title: "A long saved discussion", startedAt: now, archivedAt: now, finalSequence: 60 };
  await page.route("**/api/v1/coaching/chat/history", (route) => ++listAttempts === 1 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { data: { items: [archive], nextBefore: null } } }));
  await page.route("**/api/v1/coaching/chat/history/paged_archive**", (route) => {
    const older = new URL(route.request().url()).searchParams.has("before");
    const messages = Array.from({ length: older ? 20 : 40 }, (_, index) => { const sequence = (older ? 1 : 21) + index; return message(`history_${sequence}`, sequence, "user", `Saved entry ${sequence}`, "completed"); });
    return route.fulfill({ json: { data: { archive, messages, hasOlder: !older, oldestSequence: older ? 1 : 21 } } });
  });
  await page.goto("/dashboard/coach");
  await page.getByRole("button", { name: "Previous chats", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Previous chats" });
  await expect(dialog.getByRole("alert")).toContainText("Saved chats could not be loaded");
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await dialog.getByRole("button", { name: /A long saved discussion/ }).click();
  await expect(dialog.getByRole("list", { name: "Saved conversation messages" }).getByRole("listitem")).toHaveCount(40);
  await dialog.getByRole("button", { name: "Load earlier messages" }).click();
  await expect(dialog.getByRole("list", { name: "Saved conversation messages" }).getByRole("listitem")).toHaveCount(60);
  await expect(dialog.getByText("Saved entry 1", { exact: true })).toBeVisible();
});

test("Settings explicitly confirms permanent deletion and clears only the current athlete browser state", async ({ page }) => {
  await mockSession(page);
  let deleted = false;
  await page.route("**/api/v1/coaching/chat/conversation", (route) => {
    if (route.request().method() === "DELETE") { deleted = true; return route.fulfill({ json: { data: { generation: 3, sequence: 0 } } }); }
    return route.fulfill({ json: { data: { ...conversation(), generation: 2 } } });
  });
  await page.goto("/dashboard/settings?section=coach");
  await expect(page.getByRole("button", { name: "Permanently delete all coaching history", exact: true })).toBeVisible();
  await page.evaluate(() => { sessionStorage.setItem("racepredictor.coach.v2.athlete_test.draft", "Delete my draft"); sessionStorage.setItem("racepredictor.coach.v2.other_athlete.draft", "Keep another athlete's state"); });
  await page.getByRole("button", { name: "Permanently delete all coaching history", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Permanently delete all coaching history?" });
  await expect(dialog).toContainText("all previous chats");
  await dialog.getByRole("button", { name: "Delete all history", exact: true }).click();
  await expect.poll(() => deleted).toBe(true);
  await expect(dialog).not.toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("racepredictor.coach.v2.athlete_test.draft"))).toBeNull();
  expect(await page.evaluate(() => sessionStorage.getItem("racepredictor.coach.v2.other_athlete.draft"))).toBe("Keep another athlete's state");
});

test("online Coach reflects on a real activity, completes a reply, restores a tab draft and exposes exact record actions", async ({ page }) => {
  let state = conversation();
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const selectedTopic = params.get("topic") === "prepare" ? "prepare" : params.get("topic") === "general" ? "general" : "reflect";
    await route.fulfill({ json: { data: context(selectedTopic) } });
  });
  await page.route("**/api/v1/coaching/chat/conversation**", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/turns", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.text).toBe("The last hill felt harder than expected.");
    const user = message("coach_user_1", 1, "user", request.text, "completed");
    const assistant = message("coach_assistant_1", 2, "assistant", "That makes sense. Did the effort rise gradually, or did something change on the hill?", "completed", null);
    state = conversation([user, assistant], { id: "coach_turn_1", state: "completed", attempt: 1, safeErrorCode: null, messageSaved: true, retryable: false });
    await route.fulfill({ json: { data: { turn: { id: "coach_turn_1", state: "completed", attempt: 1, messageSaved: true, retryable: false }, userMessage: user, assistantMessage: assistant, failure: null } } });
  });

  await page.goto("/dashboard/coach");
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();
  await expect(page.getByText("How did your 8 km run feel?")).toBeVisible();
  const accessibility = await new AxeBuilder({ page }).include(".coach-v2-layout").analyze();
  expect(accessibility.violations.map(({ id, impact }) => `${id}:${impact}`)).toEqual([]);
  await expect(page.locator(".coach-context-row > strong").filter({ hasText: "Morning 8 km run" })).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("The last hill felt harder than expected.");
  await composer.press("Enter");
  await expect(page.getByText("Did the effort rise gradually, or did something change on the hill?")).toBeVisible();
  const activityLink = page.getByRole("link", { name: /View last activity/ });
  await expect(activityLink).toHaveAttribute("href", /activityId=activity_latest_01/u);
  await activityLink.click();
  await expect(page).toHaveURL(/activityId=activity_latest_01/u);
  await expect(page).toHaveURL(/recovery=/u);
  await page.goBack();
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();

  await composer.fill("Keep this draft while I check the plan.");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith("racepredictor.coach.v2.athlete_test.draft.") && k.endsWith("]")) ?? ""))).toBe("Keep this draft while I check the plan.");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Keep this draft while I check the plan.");
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  const widths = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport);
  // 640 CSS pixels approximates a 200% zoom viewport on a 1280px desktop screen.
  await page.setViewportSize({ width: 640, height: 800 });
  const zoomWidths = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  expect(zoomWidths.document).toBeLessThanOrEqual(zoomWidths.viewport);
});

test("Home and Coach are separate destinations and Orbit opens chat without sending a message", async ({ page }) => {
  const sentTurns: string[] = [];
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  await page.route("**/api/v1/coaching/chat/turns", async (route) => { sentTurns.push(route.request().url()); await route.fulfill({ status: 500 }); });
  await page.route("**/api/v1/coaching/milestones", (route) => route.fulfill({ json: { data: { revision: 0, sourceVersion: "coach-home-fixture", today: "2026-10-22", history: [], availability: { goal: true, history: true }, entries: [], removed: [], context: {
    state: "ready", plan: { id: "plan_home", version: 1, revision: 1, startsOn: "2026-09-01", endsOn: "2027-06-13", timezone: "Africa/Johannesburg", approvalContentHash: "a".repeat(64) },
    goal: { id: "goal_home", athleteId: "athlete_test", revision: 1, title: "Build toward Comrades", why: "Run steadily.", target: { kind: "performance", distanceMeters: 89_000, targetDate: "2027-06-13", eventName: "Build toward Comrades" } },
    milestones: [], projection: { contextHash: "b".repeat(64), publishedAt: now },
  } } } }));
  await page.route("**/api/v1/coaching/race-history", (route) => route.fulfill({ json: { data: { items: [], publishedAt: null } } }));
  await page.route("**/api/v1/dashboard/appearance", (route) => route.fulfill({ json: { data: { heroImageUrl: "/road-to-comrades-v2.webp" } } }));
  await page.goto("/dashboard");
  const nav = page.getByRole("navigation", { name: /^(Primary|Main) navigation$/ });
  await expect(nav.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Coach", exact: true })).not.toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Talk to Orbit" }).click();
  await expect(page).toHaveURL(/\/dashboard\/coach$/u);
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Coach", exact: true })).toHaveAttribute("aria-current", "page");
  expect(sentTurns).toEqual([]);
  await page.reload();
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard\/?$/u);
  await expect(page.getByRole("link", { name: "Talk to Orbit" })).toBeVisible();
  await expect(page.locator(".coach-composer")).toHaveCount(0);
  expect(sentTurns).toEqual([]);
});

test("Coach topic, selected record, unsent draft and transcript position survive Coach to Home to Coach", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", async (route) => {
    const topic = new URL(route.request().url()).searchParams.get("topic");
    await route.fulfill({ json: { data: context(topic === "prepare" ? "prepare" : topic === "reflect" ? "reflect" : "general") } });
  });
  const messages = Array.from({ length: 40 }, (_, index) => message(`continuity_${index}`, index + 1, index % 2 ? "assistant" : "user", `Conversation entry ${index + 1}. ${"A detailed training observation. ".repeat(12)}`, "completed", null, "general"));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation(messages) } }));
  await page.route("**/api/v1/coaching/milestones", (route) => route.fulfill({ json: { data: { revision: 0, sourceVersion: "coach-home-fixture", today: "2026-10-22", history: [], availability: { goal: true, history: true }, entries: [], removed: [], context: {
    state: "ready", plan: { id: "plan_home", version: 1, revision: 1, startsOn: "2026-09-01", endsOn: "2027-06-13", timezone: "Africa/Johannesburg", approvalContentHash: "a".repeat(64) },
    goal: { id: "goal_home", athleteId: "athlete_test", revision: 1, title: "Build toward Comrades", why: "Run steadily.", target: { kind: "performance", distanceMeters: 89_000, targetDate: "2027-06-13", eventName: "Build toward Comrades" } },
    milestones: [], projection: { contextHash: "b".repeat(64), publishedAt: now },
  } } } }));
  await page.route("**/api/v1/coaching/race-history", (route) => route.fulfill({ json: { data: { items: [], publishedAt: null } } }));
  await page.route("**/api/v1/dashboard/appearance", (route) => route.fulfill({ json: { data: { heroImageUrl: "/road-to-comrades-v2.webp" } } }));

  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  const prepare = page.getByRole("button", { name: "Prepare for next training" });
  await prepare.click();
  await expect(prepare).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".coach-context-row > strong").filter({ hasText: "Easy run" })).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Keep this question while I revisit my goal.");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith("racepredictor.coach.v2.athlete_test.draft.") && k.endsWith("]")) ?? ""))).toBe("Keep this question while I revisit my goal.");
  const transcript = page.getByRole("list", { name: "Conversation messages" });
  await transcript.evaluate((node) => { node.scrollTop = 140; node.dispatchEvent(new Event("scroll")); });
  await expect.poll(() => page.evaluate(() => Number(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.endsWith(".scrollTop")) ?? "")))).toBeGreaterThan(100);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.endsWith(".topic")) ?? ""))).toBe("prepare");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.endsWith(".record")) ?? ""))).toContain('"session_next_01"');

  await page.getByRole("navigation", { name: /^(Primary|Main) navigation$/ }).getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/?$/u);
  await expect(page.getByRole("link", { name: /Talk to Orbit/i })).toBeVisible();
  await page.getByRole("navigation", { name: /^(Primary|Main) navigation$/ }).getByRole("link", { name: "Coach", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/coach$/u);
  await expect(page.getByRole("button", { name: "Prepare for next training" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".coach-context-row > strong").filter({ hasText: "Easy run" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Keep this question while I revisit my goal.");
  await expect(transcript.locator(".coach-message")).toHaveCount(0);
  await resumeLatest(page);
  await expect.poll(() => page.getByRole("list", { name: "Conversation messages" }).evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
});

test("failed reply can be retried without duplicating its saved athlete message", async ({ page }) => {
  const saved = message("coach_user_failed", 1, "user", "Can I shorten tomorrow's run?", "failed");
  let state = conversation([saved], { id: "coach_turn_failed", state: "failed", attempt: 1, safeErrorCode: "PROVIDER_TIMEOUT", messageSaved: true, retryable: true });
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("prepare") } }));
  await page.route("**/api/v1/coaching/chat/conversation**", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/turns/coach_turn_failed/retry", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.expectedAttempt).toBe(1);
    const assistant = message("coach_assistant_retried", 2, "assistant", "The current prescription is 40 minutes. If time is tight, keep the effort easy and use Calendar to review any change.", "completed", sessionRef, "prepare");
    state = conversation([{ ...saved, turnState: "completed" }, assistant], { id: "coach_turn_failed", state: "completed", attempt: 2, safeErrorCode: null, messageSaved: true, retryable: false });
    await route.fulfill({ json: { data: { turn: { id: "coach_turn_failed", state: "completed", attempt: 2, messageSaved: true, retryable: false }, userMessage: saved, assistantMessage: assistant, failure: null } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  await expect(page.getByRole("button", { name: "Retry reply" })).toBeVisible();
  await page.getByRole("button", { name: "Retry reply" }).click();
  await expect(page.getByText(/The current prescription is 40 minutes/u)).toBeVisible();
  await expect(page.getByRole("list", { name: "Conversation messages" }).getByText("Can I shorten tomorrow's run?")).toHaveCount(1);
});

test("long history preserves reading position, supports image fallback and a keyboard-sized mobile viewport", async ({ page }) => {
  await mockSession(page);
  await page.route("**/*orbit*", (route) => route.abort());
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  const messages = Array.from({ length: 40 }, (_, i) => message(`long_${i}`, i + 1, i % 2 ? "assistant" : "user", `Synthetic transcript message ${i + 1}. ${"A detailed training observation. ".repeat(16)}`, "completed", null, "general"));
  let polls = 0;
  await page.route("**/api/v1/coaching/chat/conversation**", (route) => {
    polls += 1;
    const processing = polls === 1;
    return route.fulfill({ json: { data: { ...conversation(messages, { id: "long_turn", state: processing ? "processing" : "completed", attempt: 1, safeErrorCode: null, messageSaved: true, retryable: false }), hasOlder: true } } });
  });
  await page.goto("/dashboard/coach");
  await resumeLatest(page);
  const transcript = page.getByRole("list", { name: "Conversation messages" });
  await expect(transcript.locator(".coach-message")).toHaveCount(40);
  await transcript.evaluate((node) => { node.scrollTop = 120; });
  await expect.poll(() => polls).toBeGreaterThan(1);
  expect(await transcript.evaluate((node) => node.scrollTop)).toBeCloseTo(120, 0);
  await expect(page.locator(".coach-message-avatar").first()).toHaveText("O");
  await page.setViewportSize({ width: 390, height: 844 });
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Synthetic mobile draft");
  await composer.focus();
  // A reduced layout viewport exercises keyboard occlusion/reflow, not a native OS keyboard.
  await page.setViewportSize({ width: 390, height: 420 });
  await page.getByRole("button", { name: "Send message" }).scrollIntoViewIfNeeded();
  await expect(composer).toBeInViewport();
  await expect(page.getByRole("button", { name: "Send message" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(composer).toHaveValue("Synthetic mobile draft");
});

test("Coach reflows at a 200 percent zoom-equivalent viewport", async ({ page }) => {
  await mockSession(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation**", (route) => route.fulfill({ json: { data: conversation() } }));
  await page.goto("/dashboard/coach");
  await expect(page.getByRole("main", { name: "Coach chat" })).toBeVisible();
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(page.locator(".dashboard-mobile-header")).toBeVisible();
  await expect(page.locator(".coach-mobile-context-launcher")).toBeVisible();
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  expect(dimensions.viewport).toBe(640);
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Synthetic zoom draft");
  await page.getByRole("button", { name: "Send message" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Send message" })).toBeInViewport();
});

test("voice dictation stays in the composer, shows its listening level, and inserts transcripts without sending", async ({ page }, testInfo) => {
  await mockSession(page);
  await page.addInitScript(() => {
    (window as Window & { __syntheticMicCalls?: number }).__syntheticMicCalls = 0;
    (window as Window & { __syntheticMicStops?: number }).__syntheticMicStops = 0;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => {
        (window as Window & { __syntheticMicCalls?: number }).__syntheticMicCalls! += 1;
        return { getTracks: () => [{ stop() { (window as Window & { __syntheticMicStops?: number }).__syntheticMicStops! += 1; } }] } as unknown as MediaStream;
      },
    } });
    class SyntheticWorkletNode {
      port = {
        onmessage: null as ((event: { data: { type?: string; frame?: Int16Array } }) => void) | null,
        close() {},
        postMessage: (message: { type?: string }) => {
          if (message.type !== "flush") return;
          queueMicrotask(() => {
            this.port.onmessage?.({ data: { type: "pcm", frame: new Int16Array(7_872).fill(240) } });
            this.port.onmessage?.({ data: { type: "flushed" } });
          });
        },
      };
      constructor(_context: AudioContext, _name: string, _options: AudioWorkletNodeOptions) {}
      connect() {
        queueMicrotask(() => this.port.onmessage?.({ data: { type: "pcm", frame: new Int16Array(128).fill(2_000) } }));
        return this;
      }
      disconnect() {}
    }
    Object.defineProperty(window, "AudioWorkletNode", { configurable: true, value: SyntheticWorkletNode });
    Object.defineProperty(AudioContext.prototype, "createMediaStreamSource", { configurable: true, value: () => ({ connect() {}, disconnect() {} }) });
    Object.defineProperty(AudioContext.prototype, "createGain", { configurable: true, value: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }) });
  });

  let state = conversation();
  let transcriptionCalls = 0;
  let sendCalls = 0;
  let requestStarted!: () => void;
  const requestStartedPromise = new Promise<void>((resolve) => { requestStarted = resolve; });
  let finishTranscription!: () => void;
  const firstTranscriptionGate = new Promise<void>((resolve) => { finishTranscription = resolve; });
  let finishCancelledTranscription!: () => void;
  const cancelledTranscriptionGate = new Promise<void>((resolve) => { finishCancelledTranscription = resolve; });
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/voice/capabilities", (route) => route.fulfill({ json: { data: {
    dictation: { available: true, reason: "available" }, playback: { available: false, reason: "disabled" },
    limits: { maxRecordingSeconds: 120, maxAudioBytes: 3_840_044, maxDraftChars: 4_000, transcriptionTimeoutMs: 20_000, speechTimeoutMs: 15_000, transientAudioTtlMs: 300_000, monthlyAllowanceMicroUsd: 5_000_000, remainingAllowanceMicroUsd: 4_990_000, resetsAt: "2026-11-01T00:00:00.000Z" },
    disclosureVersion: 1, providerName: "OpenAI", providerDataControlsUrl: "https://platform.openai.com/docs/guides/your-data",
  } } }));
  await page.route("**/api/v1/coaching/voice/transcriptions", async (route) => {
    transcriptionCalls += 1;
    expect(route.request().headers()["content-type"]).toBe("audio/wav");
    expect(route.request().postDataBuffer()).toHaveLength(16_044);
    const metadata = JSON.parse(route.request().headers()["x-orbit-voice"]!);
    requestStarted();
    if (transcriptionCalls === 1) await firstTranscriptionGate;
    if (transcriptionCalls === 2) await cancelledTranscriptionGate;
    try {
      await route.fulfill({ json: { data: { operationId: metadata.operationId, generation: metadata.expectedGeneration, sequence: metadata.expectedSequence, contextFingerprint: metadata.contextFingerprint, transcript: "The hill felt harder than expected." } } });
    } catch { /* a cancelled browser request may close its route before the fixture responds */ }
  });
  await page.route("**/api/v1/coaching/chat/turns", async (route) => { sendCalls += 1; await route.fulfill({ json: { data: {} } }); });

  await page.goto("/dashboard/coach");
  await expect(page.locator(".coach-composer")).toBeVisible();
  const captureDirectory = process.env.RACEPREDICTOR_UI_CAPTURE_DIR ?? testInfo.outputDir;
  mkdirSync(captureDirectory, { recursive: true });
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  const inputFrame = page.locator(".coach-composer-input-frame");
  const microphone = page.getByRole("button", { name: "Start voice dictation" });
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const composerRight = await page.locator(".coach-composer").evaluate((element) => element.getBoundingClientRect().right);
    expect(composerRight).toBeLessThanOrEqual(width);
    const frameBounds = await inputFrame.boundingBox();
    const micBounds = await microphone.boundingBox();
    expect(frameBounds).not.toBeNull();
    expect(micBounds).not.toBeNull();
    expect(micBounds!.width).toBeGreaterThanOrEqual(44);
    expect(micBounds!.height).toBeGreaterThanOrEqual(44);
    expect(micBounds!.x).toBeGreaterThan(frameBounds!.x);
    expect(micBounds!.y).toBeGreaterThan(frameBounds!.y);
    expect(micBounds!.x + micBounds!.width).toBeLessThanOrEqual(frameBounds!.x + frameBounds!.width);
    expect(micBounds!.y + micBounds!.height).toBeLessThanOrEqual(frameBounds!.y + frameBounds!.height);
    const reservedPadding = await composer.evaluate((element) => ({ right: Number.parseFloat(getComputedStyle(element).paddingRight), bottom: Number.parseFloat(getComputedStyle(element).paddingBottom) }));
    expect(reservedPadding.right).toBeGreaterThanOrEqual(60);
    expect(reservedPadding.bottom).toBeGreaterThanOrEqual(60);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const idleMicBounds = await microphone.boundingBox();
  const frameBounds = await inputFrame.boundingBox();
  expect(idleMicBounds).not.toBeNull();
  expect(frameBounds).not.toBeNull();
  expect(idleMicBounds!.width).toBeGreaterThanOrEqual(44);
  expect(idleMicBounds!.height).toBeGreaterThanOrEqual(44);
  expect(idleMicBounds!.x).toBeGreaterThan(frameBounds!.x);
  expect(idleMicBounds!.y).toBeGreaterThan(frameBounds!.y);
  expect(await microphone.evaluate((button) => getComputedStyle(button).color)).toBe("rgb(20, 33, 61)");
  await page.locator(".coach-composer").screenshot({ path: path.join(captureDirectory, "orbit-microphone-idle.png"), animations: "disabled" });
  await composer.fill("Earlier typed note");
  await composer.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(8, 13));
  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await expect(page.getByText("Voice data and microphone access", { exact: true })).toBeVisible();
  await expect(page.getByText(/text goes into your message box/u)).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __syntheticMicCalls?: number }).__syntheticMicCalls)).toBe(0);
  await page.getByRole("button", { name: "Continue to microphone permission" }).click();
  const stopButton = page.getByRole("button", { name: "Stop dictation" });
  await expect(stopButton).toBeVisible();
  await expect(stopButton).toBeFocused();
  await expect(stopButton).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("status").filter({ hasText: "Listening… Click the mic to stop" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Microphone recording volume" })).toBeVisible();
  await expect(page.locator(".coach-voice-waveform i")).toHaveCount(7);
  const listeningMicBounds = await stopButton.boundingBox();
  const listeningFrameBounds = await inputFrame.boundingBox();
  expect(listeningMicBounds!.x - listeningFrameBounds!.x).toBeCloseTo(idleMicBounds!.x - frameBounds!.x, 0);
  expect(Math.abs((listeningMicBounds!.y - listeningFrameBounds!.y) - (idleMicBounds!.y - frameBounds!.y))).toBeLessThanOrEqual(4);
  const waveformBounds = await page.locator(".coach-voice-waveform").boundingBox();
  expect(waveformBounds!.x + waveformBounds!.width).toBeLessThan(listeningMicBounds!.x);
  // Wait for the shared button colour transition to reach the recording state.
  await expect(stopButton).toHaveCSS("color", "rgb(216, 47, 61)");
  await page.locator(".coach-composer").screenshot({ path: path.join(captureDirectory, "orbit-microphone-listening.png"), animations: "disabled" });
  await expect.poll(() => page.locator(".coach-voice-waveform").evaluate((element) => Number.parseFloat(getComputedStyle(element).getPropertyValue("--voice-level")))).toBeGreaterThan(0);
  await expect.poll(() => page.locator(".coach-voice-live-dot").evaluate((element) => getComputedStyle(element).animationName)).toBe("coach-voice-pulse");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".coach-voice-live-dot")).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await page.evaluate(() => (window as Window & { __syntheticMicCalls?: number }).__syntheticMicCalls)).toBe(1);
  await stopButton.click();
  await expect(page.getByRole("button", { name: "Transcribing voice input" })).toHaveAttribute("aria-disabled", "true");
  await requestStartedPromise;
  await expect(page.getByRole("button", { name: "Transcribing voice input" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
  expect(await page.evaluate(() => (window as Window & { __syntheticMicStops?: number }).__syntheticMicStops)).toBe(1);
  await composer.fill("Keep latest draft here");
  await composer.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 11));
  finishTranscription();
  await expect(composer).toHaveValue("Keep The hill felt harder than expected. draft here");
  await expect(composer).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Review and edit transcript" })).toHaveCount(0);
  expect(transcriptionCalls).toBe(1);
  expect(sendCalls).toBe(0);

  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await expect(page.getByRole("button", { name: "Stop dictation" })).toBeVisible();
  await page.getByRole("button", { name: "Stop dictation" }).click();
  await expect.poll(() => transcriptionCalls).toBe(2);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  finishCancelledTranscription();
  await expect(composer).toHaveValue("Keep The hill felt harder than expected. draft here");
  await expect(page.getByText("Transcription cancelled. Your draft is unchanged.")).toBeVisible();

  const savedDraft = "x".repeat(29_990);
  await composer.fill(savedDraft);
  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await page.getByRole("button", { name: "Stop dictation" }).click();
  await expect(page.getByText(/transcript does not fit in the message/u)).toBeVisible();
  await expect(composer).toHaveValue(savedDraft);

  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await page.getByRole("button", { name: "Discard recording" }).click();
  await expect(page.getByText("Recording discarded. Your draft is unchanged.")).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __syntheticMicStops?: number }).__syntheticMicStops)).toBe(4);
  expect(transcriptionCalls).toBe(3);

  await composer.fill("");
  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await page.getByRole("button", { name: "Stop dictation" }).click();
  await expect(composer).toHaveValue("The hill felt harder than expected.");
  expect(sendCalls).toBe(0);

  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await expect(page.getByRole("button", { name: "Stop dictation" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("orbit:voice-stop")));
  await expect(page.getByRole("button", { name: "Start voice dictation" })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __syntheticMicStops?: number }).__syntheticMicStops)).toBe(6);
  expect(transcriptionCalls).toBe(4);
});

test("voice permission denial explains the issue and keeps typing available", async ({ page }) => {
  await mockSession(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => { throw new DOMException("denied", "NotAllowedError"); },
    } });
  });
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: conversation() } }));
  await page.route("**/api/v1/coaching/voice/capabilities", (route) => route.fulfill({ json: { data: {
    dictation: { available: true, reason: "available" }, playback: { available: false, reason: "disabled" },
    limits: { maxRecordingSeconds: 120, maxAudioBytes: 3_840_044, maxDraftChars: 4_000, transcriptionTimeoutMs: 20_000, speechTimeoutMs: 15_000, transientAudioTtlMs: 300_000, monthlyAllowanceMicroUsd: 5_000_000, remainingAllowanceMicroUsd: 5_000_000, resetsAt: "2026-11-01T00:00:00.000Z" },
    disclosureVersion: 1, providerName: "OpenAI", providerDataControlsUrl: "https://platform.openai.com/docs/guides/your-data",
  } } }));
  await page.goto("/dashboard/coach");
  await page.getByRole("button", { name: "Start voice dictation" }).click();
  await page.getByRole("button", { name: "Continue to microphone permission" }).click();
  await expect(page.locator(".coach-voice-error")).toContainText("Microphone permission was denied");
  const composer = page.getByRole("textbox", { name: "Message ORBIT" });
  await composer.fill("Typing remains available");
  await expect(composer).toHaveValue("Typing remains available");
});

async function progressiveFixture(page: Page, pendingPermission = false) {
  await mockSession(page);
  await page.addInitScript(({ pendingPermission }) => {
    const fixture = window as any;
    fixture.__micStops = 0;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => {
        if (pendingPermission) await new Promise<void>((resolve) => { fixture.__allowMic = resolve; });
        return { getTracks: () => [{ stop() { fixture.__micStops += 1; } }] };
      },
    } });
    class Worklet {
      port = { onmessage: null as any, close() {}, postMessage: (message: any) => {
        if (message.type === 'flush') queueMicrotask(() => this.port.onmessage?.({ data: { type: 'flushed' } }));
      } };
      connect() { fixture.__emitSeconds = (seconds: number) => this.port.onmessage?.({ data: { type: 'pcm', frame: new Int16Array(16_000 * seconds).fill(1000) } }); return this; }
      disconnect() {}
    }
    Object.defineProperty(window, 'AudioWorkletNode', { configurable: true, value: Worklet });
    Object.defineProperty(AudioContext.prototype, 'createMediaStreamSource', { configurable: true, value: () => ({ connect() {}, disconnect() {} }) });
    Object.defineProperty(AudioContext.prototype, 'createGain', { configurable: true, value: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }) });
  }, { pendingPermission });
  await page.route('**/api/v1/coaching/chat/context**', (route) => route.fulfill({ json: { data: context('general') } }));
  await page.route('**/api/v1/coaching/chat/conversation', (route) => route.fulfill({ json: { data: conversation() } }));
  await page.route('**/api/v1/coaching/voice/capabilities', (route) => route.fulfill({ json: { data: {
    dictation: { available: true, reason: 'available' }, progressiveDictation: { available: true }, playback: { available: false, reason: 'disabled' },
    limits: { maxRecordingSeconds: 120, maxAudioBytes: 3_840_044, maxDraftChars: 30_000, transcriptionTimeoutMs: 20_000, speechTimeoutMs: 15_000, transientAudioTtlMs: 300_000, monthlyAllowanceMicroUsd: 5_000_000, remainingAllowanceMicroUsd: 5_000_000, resetsAt: '2026-12-01T00:00:00.000Z' },
    disclosureVersion: 1, providerName: 'OpenAI', providerDataControlsUrl: 'https://platform.openai.com/docs/guides/your-data',
  } } }));
  let starts = 0, sends = 0, chunks = 0;
  await page.route('**/api/v1/coaching/voice/dictation-sessions', (route) => {
    starts += 1;
    return route.fulfill({ json: { data: { sessionId: 'browser_session', expiresAt: '2099-01-01T00:30:00.000Z', leaseExpiresAt: '2099-01-01T00:01:30.000Z', limits: { maxDurationSeconds: 900, maxChunkSeconds: 30, maxChunkBytes: 992_044, maxChunks: 90 } } } });
  });
  await page.route('**/dictation-sessions/browser_session/close', (route) => route.fulfill({ json: { data: { closed: true } } }));
  await page.route('**/dictation-sessions/browser_session/heartbeat', (route) => route.fulfill({ json: { data: {} } }));
  await page.route('**/dictation-sessions/browser_session/chunks', (route) => {
    chunks += 1;
    const metadata = JSON.parse(route.request().headers()['x-orbit-dictation-chunk']!);
    expect(route.request().postDataBuffer()!.length).toBeLessThanOrEqual(992_044);
    return route.fulfill({ json: { data: { sessionId: 'browser_session', chunkIndex: metadata.chunkIndex, capturedStartSeconds: metadata.capturedStartSeconds, capturedEndSeconds: metadata.capturedEndSeconds, text: `Section ${metadata.chunkIndex + 1}.`, words: [] } } });
  });
  await page.route('**/api/v1/coaching/chat/turns', (route) => { sends += 1; return route.fulfill({ json: { data: {} } }); });
  await page.goto('/dashboard/coach');
  await expect(page.getByRole('button', { name: 'Start dictation', exact: true })).toBeVisible();
  return { counts: () => ({ starts, sends, chunks }) };
}

async function beginProgressive(page: Page) {
  await page.getByRole('button', { name: 'Start dictation', exact: true }).click();
  const disclosure = page.getByRole('button', { name: 'Continue to microphone permission' });
  if (await disclosure.isVisible()) await disclosure.click();
}

test('progressive 15-minute capture preserves the typed draft and requires explicit reviewed insertion', async ({ page }) => {
  const fixture = await progressiveFixture(page);
  const composer = page.getByRole('textbox', { name: 'Message ORBIT' });
  await composer.fill('Typed training notes');
  await beginProgressive(page);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  for (let index = 0; index < 30; index += 1) {
    await page.evaluate(() => (window as any).__emitSeconds(30));
    await expect.poll(() => fixture.counts().chunks).toBe(index + 1);
    await expect(page.locator('.coach-progressive-section-list li[data-state=complete]')).toHaveCount(index + 1);
  }
  await expect(page.getByRole('heading', { name: 'Review dictation' })).toBeVisible();
  await expect(composer).toHaveValue('Typed training notes');
  expect(fixture.counts().sends).toBe(0);
  const review = page.getByRole('textbox', { name: 'Editable transcript' });
  await review.fill('x'.repeat(30_001));
  await expect(page.getByRole('button', { name: 'Add to draft', exact: true })).toBeDisabled();
  await expect(review).toHaveValue('x'.repeat(30_001));
  await review.fill('Corrected reflection');
  await page.getByRole('button', { name: 'Add to draft', exact: true }).click();
  await expect(composer).toHaveValue('Typed training notes\n\nCorrected reflection');
  expect(fixture.counts()).toEqual({ starts: 1, sends: 0, chunks: 30 });
  expect(await page.evaluate(() => (window as any).__micStops)).toBe(1);
});

test('progressive pause stops the microphone, resumes explicitly and confirms replacement', async ({ page }) => {
  await progressiveFixture(page);
  const composer = page.getByRole('textbox', { name: 'Message ORBIT' });
  await composer.fill('Keep this draft');
  await beginProgressive(page);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.evaluate(() => (window as any).__emitSeconds(1));
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__micStops)).toBe(1);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.evaluate(() => (window as any).__emitSeconds(1));
  await page.getByRole('button', { name: 'Stop and review', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review dictation' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Editable transcript' }).fill('Replacement reflection');
  await page.getByRole('button', { name: 'Replace draft', exact: true }).click();
  await expect(composer).toHaveValue('Keep this draft');
  await page.getByRole('button', { name: 'Confirm replace', exact: true }).click();
  await expect(composer).toHaveValue('Replacement reflection');
});

test('progressive cancellation during permission prevents late microphone activation', async ({ page }) => {
  const fixture = await progressiveFixture(page, true);
  await beginProgressive(page);
  await expect(page.getByText(/Preparing microphone and private dictation/u)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => (window as any).__allowMic());
  await expect(page.getByRole('button', { name: 'Start dictation', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__micStops)).toBe(1);
  expect(fixture.counts().starts).toBe(0);
});

test('progressive retry preserves review edits and requires explicit recovered-text inclusion', async ({ page }) => {
  await progressiveFixture(page);
  let attempts = 0;
  await page.route('**/dictation-sessions/browser_session/chunks', (route) => {
    attempts += 1;
    if (attempts === 1) return route.fulfill({ status: 503, json: { error: { message: 'Temporary provider failure' } } });
    const metadata = JSON.parse(route.request().headers()['x-orbit-dictation-chunk']!);
    return route.fulfill({ json: { data: { sessionId: 'browser_session', chunkIndex: metadata.chunkIndex, capturedStartSeconds: metadata.capturedStartSeconds, capturedEndSeconds: metadata.capturedEndSeconds, text: 'Recovered running words.', words: [] } } });
  });
  await beginProgressive(page);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.evaluate(() => (window as any).__emitSeconds(30));
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  expect(attempts).toBe(1);
  await page.getByRole('button', { name: 'Stop and review', exact: true }).click();
  const review = page.getByRole('textbox', { name: 'Editable transcript' });
  await review.fill('My corrected opening.');
  await page.getByRole('button', { name: 'Retry chunk', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Recovered section 1' })).toContainText('Recovered running words.');
  await expect(review).toHaveValue('My corrected opening.');
  await expect(page.getByRole('button', { name: 'Add to draft', exact: true })).toBeDisabled();
  await review.fill('My corrected opening. Recovered running words.');
  await page.getByRole('button', { name: 'Confirm included in review', exact: true }).click();
  await page.getByRole('button', { name: 'Add to draft', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message ORBIT' })).toHaveValue('My corrected opening. Recovered running words.');
  expect(attempts).toBe(2);
});

test('backgrounding during a retry keeps edited review text editable and rejects the late result', async ({ page }) => {
  await progressiveFixture(page);
  let attempts = 0;
  let finish!: () => void;
  const retryGate = new Promise<void>((resolve) => { finish = resolve; });
  await page.route('**/dictation-sessions/browser_session/chunks', async (route) => {
    attempts += 1;
    if (attempts === 1) return route.fulfill({ status: 503, json: { error: { message: 'Temporary failure' } } });
    const metadata = JSON.parse(route.request().headers()['x-orbit-dictation-chunk']!);
    await retryGate;
    try { await route.fulfill({ json: { data: { sessionId: 'browser_session', chunkIndex: metadata.chunkIndex, capturedStartSeconds: metadata.capturedStartSeconds, capturedEndSeconds: metadata.capturedEndSeconds, text: 'Late recovered text.', words: [] } } }); } catch { /* request was aborted on hiding */ }
  });
  try {
    await beginProgressive(page);
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await page.evaluate(() => (window as any).__emitSeconds(30));
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop and review', exact: true }).click();
    const review = page.getByRole('textbox', { name: 'Editable transcript' });
    await review.fill('Keep my corrected reflection.');
    await page.getByRole('button', { name: 'Retry chunk', exact: true }).click();
    await expect.poll(() => attempts).toBe(2);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    finish();
    await expect(review).not.toHaveAttribute('readonly', '');
    await expect(review).toHaveValue('Keep my corrected reflection.');
    await expect(page.getByText('Late recovered text.', { exact: true })).toHaveCount(0);
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.getByRole('button', { name: 'Acknowledge omission', exact: true }).click();
    await page.getByRole('button', { name: 'Add to draft', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Message ORBIT' })).toHaveValue('Keep my corrected reflection.');
  } finally { finish(); }
});

test("desktop ORBIT chat rail aligns to navigation and reads dated chats safely", async ({ page }, testInfo) => {
  test.skip(process.env.RACEPREDICTOR_CALENDAR_MONTH_SUMMARY_ENABLED !== "true", "Shared dashboard navigation fixture");
  await mockSession(page);
  await page.route("**/api/v1/coaching/chat/context**", (route) => route.fulfill({ json: { data: context("general") } }));
  let state = conversation([message("active_1", 1, "user", "How was my run?", "completed")]);
  let archives = [{ id: "saved_1", generation: 1, title: "Previous training review", startedAt: now, archivedAt: now, finalSequence: 1 }];
  await page.route("**/api/v1/coaching/chat/conversation", (route) => route.fulfill({ json: { data: state } }));
  let historyAttempts = 0;
  await page.route("**/api/v1/coaching/chat/history", (route) => ++historyAttempts === 1 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { data: { items: archives, nextBefore: null } } }));
  await page.route("**/api/v1/coaching/chat/history/saved_1", (route) => route.fulfill({ json: { data: { archive: archives.find((item) => item.id === "saved_1"), messages: [message("previous_1", 1, "user", "My previous run", "completed")], hasOlder: false, oldestSequence: 1 } } }));
  let archiveCalls = 0;
  await page.route("**/api/v1/coaching/chat/conversation/archive", (route) => {
    archiveCalls++;
    const archive = { id: "saved_2", generation: 2, title: "How was my run?", startedAt: now, archivedAt: now, finalSequence: 1 };
    archives = [archive, ...archives];
    state = { ...conversation(), generation: 2 };
    return route.fulfill({ json: { data: { archive, conversation: state } } });
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/dashboard/coach");
  const sidebar = page.getByRole("complementary", { name: "Chats" });
  const savedChat = sidebar.getByRole("button", { name: /Previous training review/ });
  await expect(sidebar.getByRole("alert")).toContainText("Saved chats could not be loaded.");
  await sidebar.getByRole("button", { name: "Retry" }).click();
  await expect(savedChat).toBeVisible();
  await expect(savedChat.locator("time")).toHaveAttribute("datetime", now);
  await sidebar.getByRole("button", { name: /How was my run/ }).click();
  await expect(sidebar.locator("[aria-current=true]")).toContainText("How was my run?");
  for (const width of [1920, 1440, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(sidebar).toBeVisible();
    const bounds = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return { rail: rect(".coach-chat-sidebar").left, panel: rect(".coach-chat-panel").right, navHome: rect(".shared-topnav a[href='/dashboard']").left, navSettings: rect(".shared-topnav a[href='/dashboard/settings']").right, viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth };
    });
    expect(Math.abs(bounds.rail - bounds.navHome)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds.panel - bounds.navSettings)).toBeLessThanOrEqual(1);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.viewport);
    if (width === 1440) { await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }); await page.screenshot({ path: testInfo.outputPath("orbit-shared-desktop.png"), animations: "disabled" }); }
  }
  await sidebar.getByRole("searchbox").fill("unknown");
  await expect(sidebar.getByText("No matches in loaded chats.")).toBeVisible();
  await sidebar.getByRole("searchbox").fill("training");
  await expect(savedChat).toBeVisible();
  await savedChat.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Previous chats" });
  await expect(dialog.getByText("My previous run")).toBeVisible();
  await expect(dialog.getByText(/Read only/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(savedChat).toBeFocused();
  await expect(page.getByRole("list", { name: "Conversation messages" })).toContainText("How was my run?");
  await sidebar.getByRole("searchbox").clear();
  await page.getByRole("textbox", { name: "Message ORBIT" }).fill("Keep my draft");
  await sidebar.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByText("Chat saved. New discussion started.")).toBeVisible();
  await expect(sidebar.getByRole("button", { name: /How was my run/ })).toBeVisible();
  expect(archiveCalls).toBe(1);
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toHaveValue("Keep my draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar).toBeHidden();
  await expect(page.locator(".shared-mobile-nav")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message ORBIT" })).toBeVisible();
});

for (const width of [1440, 390]) test(`fresh Coach entry keeps retryable history until first send at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 880 });
  await mockSession(page);
  const old = message("november", 1, "user", "November recovery check-in", "failed");
  let state = conversation([old], { id: "november_turn", state: "failed", attempt: 1, safeErrorCode: "PROVIDER_TIMEOUT", messageSaved: true, retryable: true });
  const writes: string[] = [];
  await page.route("**/api/v1/coaching/chat/context**", route => route.fulfill({ json: { data: context("reflect") } }));
  await page.route("**/api/v1/coaching/chat/conversation", route => route.fulfill({ json: { data: state } }));
  await page.route("**/api/v1/coaching/chat/conversation/archive", async route => {
    writes.push("archive");
    expect(route.request().postDataJSON()).toMatchObject({ expectedGeneration: 1, expectedSequence: 1 });
    state = { ...conversation(), generation: 2 };
    await route.fulfill({ json: { data: { archive: { id: "saved_nov", generation: 1, title: old.text, startedAt: now, archivedAt: now, finalSequence: 1 }, conversation: state } } });
  });
  await page.route("**/api/v1/coaching/chat/turns", async route => {
    writes.push("send");
    expect(route.request().postDataJSON()).toMatchObject({ expectedGeneration: 2, expectedSequence: 0, text: "New question" });
    state = { ...conversation([{ ...message("new_question", 1, "user", "New question", "completed"), generation: 2 }]), generation: 2 };
    await route.fulfill({ json: { data: {} } });
  });
  const input = page.getByRole("textbox", { name: "Message ORBIT" });
  const transcript = page.locator(".coach-transcript");
  const savedReply = page.getByText("Your message is saved. Retry this reply or ask another question.", { exact: true });
  await page.goto("/dashboard/coach");
  await input.fill("New question");
  await expect(savedReply).toHaveCount(0);
  await expect(page.locator(".coach-chat-panel [role=alert]")).toHaveCount(0);
  await page.reload();
  await expect(input).toHaveValue("New question");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(transcript).not.toContainText(old.text);
  await expect(savedReply).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry reply" })).toHaveCount(0);
  if (width === 390) {
    await page.getByRole("button", { name: "Conversation actions" }).click();
    await page.getByRole("button", { name: /Previous chats/ }).click();
    await page.getByRole("button", { name: /November recovery/ }).click();
  } else {
    await page.getByRole("searchbox").fill("november");
    await resumeLatest(page);
  }
  await expect(transcript).toContainText(old.text);
  await expect(savedReply).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry reply" })).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue("New question");
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(transcript).toContainText("New question");
  await expect(transcript).not.toContainText(old.text);
  expect(writes).toEqual(["archive", "send"]);
});

test("Coach drafts stay with their owner and entry, and an archive conflict never sends into old history", async ({ page }) => {
  await mockSession(page);
  let owner = "one";
  let sends = 0;
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { data: {
    authenticated: true, actor: { userId: owner, activeAthleteId: "shared_scope", credentialKind: "session" },
  } } }));
  await page.route("**/api/v1/coaching/chat/context**", route => route.fulfill({ json: { data: context("reflect") } }));
  const saved = conversation([message("old", 1, "user", "Old history", "completed")]);
  await page.route("**/api/v1/coaching/chat/conversation", route => route.fulfill({ json: { data: saved } }));
  await page.route("**/api/v1/coaching/chat/conversation/archive", route => route.fulfill({ status: 409, json: { error: { message: "Discussion changed" } } }));
  await page.route("**/api/v1/coaching/chat/turns", route => { sends++; return route.abort(); });
  const input = page.getByRole("textbox", { name: "Message ORBIT" });
  await page.goto("/dashboard/coach");
  await input.fill("Keep this question");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Discussion changed")).toBeVisible();
  await expect(input).toHaveValue("Keep this question");
  await page.goto("/dashboard/coach?recordType=activity&recordId=activity_latest_01");
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("");
  await input.fill("Activity question");
  await page.goBack();
  await expect(input).toHaveValue("Keep this question");
  owner = "two";
  await page.reload();
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("");
  owner = "one";
  await page.reload();
  await expect(input).toHaveValue("Keep this question");
  expect(sends).toBe(0);
});
