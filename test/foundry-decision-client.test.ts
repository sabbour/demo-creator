import assert from "node:assert/strict";
import test from "node:test";
import type { PinnedFetch, PinnedRequestOptions } from "../src/main/model-endpoint-security.js";
import {
  FoundryDecisionClientError,
  redactDecisionState,
  FoundryDecisionClient,
} from "../src/main/foundry-decision-client.js";

function response(body: unknown, status = 200) {
  return {
    status,
    headers: {},
    bodyText: JSON.stringify(body),
    selectedAddress: "203.0.113.10",
  };
}

const validReply = {
  model: "Decision-1",
  answers: { operation: { probabilities: { CLICK: 0.99 } } },
  usage: { total_tokens: 12 },
};

test("Foundry Decision client posts the key-authenticated systemone request", async () => {
  let observedUrl = "";
  let observedOptions: PinnedRequestOptions | undefined;
  const fetch: PinnedFetch = async (url, options) => {
    observedUrl = url;
    observedOptions = options;
    return response(validReply);
  };
  const client = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com/base",
    model: "Decision-1",
    apiKey: "secret-key",
    pinnedFetch: fetch,
  });

  const result = await client.decide("button 1 Continue", {
    operation: {
      type: "choice",
      instructions: "Choose.",
      options: ["CLICK"],
      criteria: { CLICK: "Click." },
    },
  });

  assert.equal(observedUrl, "https://demo.services.ai.azure.com/base/providers/microsoft/v1/systemone");
  assert.equal(observedOptions?.headers?.["api-key"], "secret-key");
  assert.equal(observedOptions?.timeoutMs, 2_000);
  assert.equal(observedOptions?.providerKind, "decision");
  assert.deepEqual(JSON.parse(String(observedOptions?.body)), {
    model: "Decision-1",
    state: "button 1 Continue",
    questions: {
      operation: {
        type: "choice",
        instructions: "Choose.",
        options: ["CLICK"],
        criteria: { CLICK: "Click." },
      },
    },
  });
  assert.equal(result.answers.operation?.probabilities.CLICK, 0.99);
});

test("Foundry Decision client validates model, answers, probabilities, and usage", async () => {
  const invalid = [
    { ...validReply, model: "Other" },
    { ...validReply, answers: {} },
    { ...validReply, answers: { operation: { probabilities: { CLICK: 1.1 } } } },
    { ...validReply, usage: { total_tokens: -1 } },
  ];
  for (const body of invalid) {
    const client = new FoundryDecisionClient({
      endpoint: "https://demo.services.ai.azure.com",
      model: "Decision-1",
      apiKey: "key",
      pinnedFetch: async () => response(body),
    });
    await assert.rejects(
      client.decide("state", {
        operation: { type: "choice", instructions: "Choose.", options: ["CLICK"] },
      }),
      (error) =>
        error instanceof FoundryDecisionClientError && error.code === "invalid_response",
    );
  }
});

test("Foundry Decision client maps provider status and timeout aborts", async () => {
  const provider = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "Decision-1",
    apiKey: "key",
    pinnedFetch: async () => response({}, 401),
  });
  await assert.rejects(
    provider.decide("state", {
      ready: { type: "noul", instructions: "Ready?" },
    }),
    (error) => error instanceof FoundryDecisionClientError && error.code === "auth_rejected",
  );

  let seenSignal: AbortSignal | undefined;
  const aborted = new AbortController();
  aborted.abort();
  const timeout = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "Decision-1",
    apiKey: "key",
    pinnedFetch: async (_url, options) => {
      seenSignal = options?.signal;
      throw new Error("cancelled");
    },
  });
  await assert.rejects(
    timeout.decide(
      "state",
      { ready: { type: "noul", instructions: "Ready?" } },
      { signal: aborted.signal, timeoutMs: 1 },
    ),
    (error) => error instanceof FoundryDecisionClientError && error.code === "timeout",
  );
  assert.equal(seenSignal?.aborted, true);
});

test("Decision state redaction removes secret and credential fields", () => {
  const state = [
    "password: swordfish",
    "api-key=abcd1234",
    "Authorization: Bearer abcdefghijklmnop",
    "signed in as alex@example.test",
    "tenant 123e4567-e89b-12d3-a456-426614174000",
    "button 1 Continue",
  ].join("\n");
  const redacted = redactDecisionState(state);
  assert.doesNotMatch(redacted, /swordfish|abcd1234|abcdefghijklmnop|alex@example\.test|123e4567/u);
  assert.match(redacted, /button 1 Continue/u);
});
