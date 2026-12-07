import assert from "node:assert/strict";
import test from "node:test";
import { AgentAlertCoordinator } from "../src/renderer/agent-alerts.js";

test("agent alerts honor each switch independently and deduplicate by event id", async () => {
  const played: string[] = [];
  const popups: string[] = [];
  const errors: string[] = [];
  const alerts = new AgentAlertCoordinator({
    play: (kind) => { played.push(kind); },
    popup: (request) => { popups.push(request.id); },
    reportError: (message) => { errors.push(message); },
  });
  await alerts.updateSettings({
    decisionChime: true,
    decisionPopup: false,
    completionChime: false,
    completionPopup: true,
  });
  const decision = {
    kind: "decision" as const,
    id: "decision-1",
    title: "Decision",
    body: "Choose",
    navigation: { kind: "decision" as const, decisionId: "decision-1" },
  };
  await alerts.emit(decision);
  await alerts.emit(decision);
  await alerts.emit({
    kind: "completion",
    id: "run-1",
    title: "Finished",
    body: "Done",
    navigation: { kind: "workspace", ownerType: "pack", ownerId: "pack-1" },
  });
  assert.deepEqual(played, ["decision"]);
  assert.deepEqual(popups, ["completion:run-1"]);
  assert.deepEqual(errors, []);
});

test("agent alerts report explicit platform failures and never replay pending startup inventory", async () => {
  const errors: string[] = [];
  const alerts = new AgentAlertCoordinator({
    play: () => { throw new Error("audio"); },
    popup: () => { throw new Error("notification"); },
    reportError: (message) => { errors.push(message); },
  });
  alerts.seed(["completion:old"]);
  await alerts.emit({
    kind: "completion",
    id: "old",
    title: "Old",
    body: "Old",
    navigation: { kind: "workspace", ownerType: "project", ownerId: "project-1" },
  });
  await alerts.updateSettings({
    decisionChime: true,
    decisionPopup: true,
    completionChime: true,
    completionPopup: true,
  });
  assert.deepEqual(errors, []);
  await alerts.emit({
    kind: "decision",
    id: "new",
    title: "New",
    body: "New",
    navigation: { kind: "decision", decisionId: "new" },
  });
  assert.deepEqual(errors, [
    "Decision sound is unavailable on this device.",
    "Decision notifications are unavailable.",
  ]);
});
