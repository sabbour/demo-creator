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
        criteria: { CLICK: "Click." },
      },
    },
  });
  assert.equal(result.answers.operation?.probabilities.CLICK, 0.99);
});

test("Foundry Decision client validates model, answers, probabilities, and usage", async () => {
  const invalid = [
    { ...validReply, model: "   " },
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

test("Foundry Decision client accepts underlying model identity differing from deployment and rejects empty choice criteria", async () => {
  let observedQuestions: Record<string, Record<string, unknown>> | undefined;
  const client = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "Decision-1",
    apiKey: "key",
    pinnedFetch: async (_url, options) => {
      observedQuestions = JSON.parse(String(options?.body)).questions;
      return response({
        model: "microsoft-decision-1.1",
        answers: {
          operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
        },
        usage: { total_tokens: 5 },
      });
    },
  });

  const result = await client.decide("button 1 Continue", {
    operation: { type: "choice", instructions: "Choose.", options: ["CLICK"] },
  });
  assert.equal(result.model, "microsoft-decision-1.1");
  assert.deepEqual(observedQuestions?.operation, {
    type: "choice",
    instructions: "Choose.",
    criteria: { CLICK: "CLICK" },
  });
  assert.equal("options" in (observedQuestions?.operation ?? {}), false);

  await assert.rejects(
    client.decide("state", {
      operation: { type: "choice", instructions: "Choose.", options: [], criteria: {} },
    }),
    (error) => error instanceof FoundryDecisionClientError && error.code === "invalid_response",
  );
});

test("Foundry Decision client sets byte-accurate content-length for non-ASCII payloads", async () => {
  let observedOptions: PinnedRequestOptions | undefined;
  const client = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "Decision-1",
    apiKey: "key",
    pinnedFetch: async (_url, options) => {
      observedOptions = options;
      return response(validReply);
    },
  });

  await client.decide("Café ☕ résumé", {
    operation: { type: "choice", instructions: "Choose.", options: ["CLICK"] },
  });

  const body = String(observedOptions?.body ?? "");
  const expectedBytes = Buffer.byteLength(body, "utf8");
  assert.ok(expectedBytes > body.length);
  assert.equal(observedOptions?.headers?.["content-length"], String(expectedBytes));
});

test("Foundry Decision client accepts service-shaped noul answers in decide and testConnection", async () => {
  const fetch: PinnedFetch = async () =>
    response({
      model: "microsoft-Decision-1",
      answers: {
        ready: { type: "noul", noul: 0.87 },
      },
      usage: { total_tokens: 10 },
    });
  const client = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "Decision-1",
    apiKey: "key",
    pinnedFetch: fetch,
  });

  const decided = await client.decide("button 1 Continue", {
    ready: { type: "noul", instructions: "Is it ready?" },
  });
  assert.equal(decided.answers.ready?.probabilities.true, 0.87);
  assert.ok(Math.abs((decided.answers.ready?.probabilities.false ?? 0) - 0.13) < 1e-12);

  const tested = await client.testConnection({
    endpoint: "https://demo.services.ai.azure.com",
    deployment: "Decision-1",
    apiKey: "key",
  });
  assert.equal(tested.ok, true);
  assert.equal(tested.code, "ok");

  for (const badNoul of [-0.1, 1.5]) {
    const invalidClient = new FoundryDecisionClient({
      endpoint: "https://demo.services.ai.azure.com",
      model: "Decision-1",
      apiKey: "key",
      pinnedFetch: async () =>
        response({
          model: "Decision-1",
          answers: { ready: { type: "noul", noul: badNoul } },
          usage: { total_tokens: 1 },
        }),
    });
    await assert.rejects(
      invalidClient.decide("state", { ready: { type: "noul", instructions: "Ready?" } }),
      (error) => error instanceof FoundryDecisionClientError && error.code === "invalid_response",
    );
  }
});

test("Foundry Decision client includes short redacted 400 details and 422 deployment/question hints", async () => {
  const apiKey = "super-secret-api-key-999";
  const cases = [
    {
      status: 400,
      bodyText: JSON.stringify({
        error: {
          message: `Invalid question shape for api-key=${apiKey} and Authorization: Bearer tok_secret_12345`,
        },
      }),
      expectMatch: /status 400\..*Invalid question shape/u,
      forbidMatch: /super-secret-api-key-999|tok_secret_12345/u,
    },
    {
      status: 400,
      bodyText: JSON.stringify({
        detail: [{ path: ["questions", "rank", "criteria"], msg: "must have at least 2 items" }],
      }),
      expectMatch: /questions\.rank\.criteria: must have at least 2 items/u,
    },
    {
      status: 400,
      bodyText: "<html>raw html error should not be exposed</html>",
      expectMatch: /^The Decision service returned status 400\.$/u,
    },
    {
      status: 422,
      bodyText: JSON.stringify({ message: `Unknown deployment with ${apiKey}` }),
      expectMatch: /status 422\. Check the deployment name and question format\. Unknown deployment/u,
      forbidMatch: /super-secret-api-key-999/u,
    },
  ];

  for (const item of cases) {
    const client = new FoundryDecisionClient({
      endpoint: "https://demo.services.ai.azure.com",
      model: "Decision-1",
      apiKey,
      pinnedFetch: async () => ({
        status: item.status,
        headers: {},
        bodyText: item.bodyText,
        selectedAddress: "203.0.113.10",
      }),
    });
    await assert.rejects(
      client.decide("state", { ready: { type: "noul", instructions: "Ready?" } }),
      (error) => {
        if (!(error instanceof FoundryDecisionClientError)) return false;
        assert.match(error.message, item.expectMatch);
        if (item.forbidMatch) assert.doesNotMatch(error.message, item.forbidMatch);
        return true;
      },
    );
  }
});
