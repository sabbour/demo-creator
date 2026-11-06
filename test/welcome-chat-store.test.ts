import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { defaultWelcomeChatState } from "../src/shared/welcome-chat.js";
import { WelcomeChatStore } from "../src/main/welcome-chat-store.js";
import { makeTestDirectory } from "./helpers.js";

test("Welcome metadata restores interrupted messages without restoring a proposal", async () => {
  const directory = await makeTestDirectory();
  try {
    const store = new WelcomeChatStore(directory.path);
    const state = {
      ...defaultWelcomeChatState(),
      draft: "Keep this message.",
      messages: [{
        id: "message-1",
        role: "user" as const,
        text: "Create a demo.",
        createdAt: "2026-11-06T00:00:00.000Z",
        outcome: "pending" as const
      }]
    };
    await store.save(state);

    const restored = await store.load();
    assert.equal(restored.state.draft, "Keep this message.");
    assert.equal(restored.state.messages[0]?.outcome, "interrupted");
    assert.match(restored.notice, /interrupted/);
    assert.equal("creationIntentId" in restored.state, false);
  } finally {
    await directory.cleanup();
  }
});

test("A failed Welcome metadata replacement preserves the previous record", async () => {
  const directory = await makeTestDirectory();
  try {
    const userData = path.join(directory.path, "user-data");
    await mkdir(userData);
    const store = new WelcomeChatStore(userData);
    const original = {
      ...defaultWelcomeChatState(),
      draft: "Original draft."
    };
    await store.save(original);
    const before = await readFile(
      path.join(userData, "m1b-chat", "welcome.json"),
      "utf8"
    );
    const failingStore = new WelcomeChatStore(userData, async () => {
      throw Object.assign(new Error("Fixture replacement failure."), { code: "EIO" });
    });

    await assert.rejects(
      failingStore.save({ ...original, draft: "Unsaved replacement." }),
      /Fixture replacement failure/
    );
    assert.equal(
      await readFile(path.join(userData, "m1b-chat", "welcome.json"), "utf8"),
      before
    );
    assert.deepEqual((await store.load()).state, original);
  } finally {
    await directory.cleanup();
  }
});
