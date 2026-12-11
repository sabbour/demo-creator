import type { ConnectionTestResult } from "../shared/app-settings.js";
import type { DecisionTestClient } from "./app-settings-ipc.js";
import { scrubSnapshotText } from "./capture-redaction.js";
import {
  createPinnedFetch,
  EndpointSecurityError,
  normalizeDecisionEndpoint,
  type PinnedFetch,
  type PinnedRequestOptions,
} from "./model-endpoint-security.js";

export type DecisionQuestion =
  | {
      type: "choice";
      instructions: string;
      options: string[];
      criteria?: Record<string, string>;
    }
  | {
      type: "score";
      instructions: string;
      criteria: Record<string, string>;
      options?: string[];
    }
  | {
      type: "noul";
      instructions: string;
      criteria?: Record<string, string>;
      options?: string[];
    };

export interface DecisionAnswer {
  probabilities: Record<string, number>;
  choice?: string;
  score?: number;
}

export interface DecisionResponse {
  model: string;
  answers: Record<string, DecisionAnswer>;
  usage: Record<string, number>;
}

export interface FoundryDecisionClientOptions {
  endpoint: string;
  model: string;
  apiKey: string;
  pinnedFetch?: PinnedFetch;
  pinnedRequestOptions?: Partial<PinnedRequestOptions>;
  timeoutMs?: number;
}

export class FoundryDecisionClientError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "invalid_response"
      | "auth_rejected"
      | "deployment_unknown"
      | "rate_limited"
      | "timeout"
      | "provider_unavailable"
      | "redirect_rejected"
      | "forbidden_destination"
      | "endpoint_invalid",
  ) {
    super(message);
    this.name = "FoundryDecisionClientError";
  }
}

const defaultTimeoutMs = 2_000;
const sensitiveStatePatterns = [
  /\b(?:password|passwd|secret|client[_ -]?secret|access[_ -]?token|refresh[_ -]?token|id[_ -]?token|api[_ -]?key|apikey|sas[_ -]?token|authorization|credential|one[- ]?time[- ]?code)\b[^:=\n]{0,24}[:=]\s*[^\s,;\n]+/giu,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu,
  /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/gu,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu,
];

export function redactDecisionState(state: string): string {
  const raw = String(state);
  const actionLabels = [...raw.matchAll(/\bbutton\s+\d+\s+(?:Continue|Next|Back|Cancel|Submit|Save)\b/giu)];
  let cursor = 0;
  let redacted = "";
  for (const match of actionLabels) {
    const index = match.index ?? cursor;
    redacted += scrubSnapshotText(raw.slice(cursor, index), { preserveNumericIds: true }).value;
    redacted += match[0];
    cursor = index + match[0].length;
  }
  redacted += scrubSnapshotText(raw.slice(cursor), { preserveNumericIds: true }).value;
  for (const pattern of sensitiveStatePatterns) {
    redacted = redacted.replace(pattern, "[redacted]");
  }
  return redacted.slice(0, 8_000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseResponse(raw: string, expectedModel: string, questionNames: Set<string>): DecisionResponse {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new FoundryDecisionClientError("The Decision service returned invalid JSON.", "invalid_response");
  }
  if (!isRecord(value) || typeof value.model !== "string" || !isRecord(value.answers) ||
      !isRecord(value.usage) || value.model !== expectedModel &&
        value.model !== `microsoft-${expectedModel}`) {
    throw new FoundryDecisionClientError("The Decision service returned an invalid response.", "invalid_response");
  }
  const answers: Record<string, DecisionAnswer> = {};
  for (const name of questionNames) {
    const answer = value.answers[name];
    if (!isRecord(answer) || !isRecord(answer.probabilities)) {
      throw new FoundryDecisionClientError("The Decision service returned incomplete answers.", "invalid_response");
    }
    const probabilities: Record<string, number> = {};
    for (const [option, probability] of Object.entries(answer.probabilities)) {
      if (typeof probability !== "number" || !Number.isFinite(probability) ||
          probability < 0 || probability > 1) {
        throw new FoundryDecisionClientError("The Decision service returned invalid probabilities.", "invalid_response");
      }
      probabilities[option] = probability;
    }
    if (!Object.keys(probabilities).length ||
        (answer.choice !== undefined && typeof answer.choice !== "string") ||
        (answer.score !== undefined &&
          (typeof answer.score !== "number" || !Number.isFinite(answer.score)))) {
      throw new FoundryDecisionClientError("The Decision service returned invalid answers.", "invalid_response");
    }
    answers[name] = {
      probabilities,
      ...(typeof answer.choice === "string" ? { choice: answer.choice } : {}),
      ...(typeof answer.score === "number" ? { score: answer.score } : {}),
    };
  }
  const usage: Record<string, number> = {};
  for (const [name, amount] of Object.entries(value.usage)) {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
      throw new FoundryDecisionClientError("The Decision service returned invalid usage data.", "invalid_response");
    }
    usage[name] = amount;
  }
  return { model: value.model, answers, usage };
}

function responseError(status: number): FoundryDecisionClientError {
  if (status === 401 || status === 403) {
    return new FoundryDecisionClientError("Authentication was rejected. Check the API key.", "auth_rejected");
  }
  if (status === 404) {
    return new FoundryDecisionClientError("The deployment was not found.", "deployment_unknown");
  }
  if (status === 429) {
    return new FoundryDecisionClientError("The Decision service is rate limited.", "rate_limited");
  }
  return new FoundryDecisionClientError(`The Decision service returned status ${status}.`, "provider_unavailable");
}

export class FoundryDecisionClient implements DecisionTestClient {
  private readonly fetch: PinnedFetch;

  constructor(private readonly options: FoundryDecisionClientOptions) {
    this.fetch = options.pinnedFetch ?? createPinnedFetch(options.pinnedRequestOptions);
  }

  async decide(
    state: string,
    questions: Record<string, DecisionQuestion>,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<DecisionResponse> {
    const names = new Set(Object.keys(questions));
    if (!names.size || names.size > 16) {
      throw new FoundryDecisionClientError("Decision questions are empty or exceed the limit.", "invalid_response");
    }
    try {
      const target = normalizeDecisionEndpoint(
        this.options.endpoint,
        this.options.pinnedRequestOptions?.extraAllowedHosts
          ? { extraAllowedHosts: this.options.pinnedRequestOptions.extraAllowedHosts }
          : {},
      );
      const timeoutMs = Math.min(
        options.timeoutMs ?? this.options.timeoutMs ?? defaultTimeoutMs,
        defaultTimeoutMs,
      );
      const timeoutController = new AbortController();
      const requestSignal = options.signal
        ? AbortSignal.any([options.signal, timeoutController.signal])
        : timeoutController.signal;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const responsePromise = this.fetch(target, {
        ...this.options.pinnedRequestOptions,
        providerKind: "decision",
        method: "POST",
        timeoutMs,
        signal: requestSignal,
        headers: {
          "content-type": "application/json",
          "api-key": this.options.apiKey,
        },
        body: JSON.stringify({
          model: this.options.model,
          state: redactDecisionState(state),
          questions,
        }),
      });
      let response;
      try {
        response = await Promise.race([
          responsePromise,
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => {
              timeoutController.abort();
              reject(new FoundryDecisionClientError(
                "The Decision request timed out.",
                "timeout",
              ));
            }, timeoutMs);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      if (response.status < 200 || response.status >= 300) throw responseError(response.status);
      return parseResponse(response.bodyText, this.options.model, names);
    } catch (error) {
      if (error instanceof FoundryDecisionClientError) throw error;
      if (error instanceof EndpointSecurityError) {
        const code = [
          "endpoint_invalid",
          "auth_rejected",
          "deployment_unknown",
          "invalid_response",
          "rate_limited",
          "timeout",
          "redirect_rejected",
          "forbidden_destination",
          "provider_unavailable",
        ].includes(error.code) ? error.code as FoundryDecisionClientError["code"] : "provider_unavailable";
        throw new FoundryDecisionClientError(error.message, code);
      }
      throw new FoundryDecisionClientError(
        "The Decision service is unavailable.",
        options.signal?.aborted ? "timeout" : "provider_unavailable",
      );
    }
  }

  async testConnection(input: {
    endpoint: string;
    deployment: string;
    apiKey: string;
    timeoutMs?: number;
  }): Promise<ConnectionTestResult> {
    const client = new FoundryDecisionClient({
      endpoint: input.endpoint,
      model: input.deployment,
      apiKey: input.apiKey,
      pinnedFetch: this.fetch,
      ...(this.options.pinnedRequestOptions ? {
        pinnedRequestOptions: this.options.pinnedRequestOptions,
      } : {}),
    });
    try {
      await client.decide(
        "Synthetic test: button 1 Continue is visible.",
        { ready: { type: "noul", instructions: "Decide whether the synthetic page is ready." } },
        input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs },
      );
      return { ok: true, code: "ok", message: "Decision connection works." };
    } catch (error) {
      if (error instanceof FoundryDecisionClientError) {
        return { ok: false, code: error.code, message: error.message };
      }
      return { ok: false, code: "provider_unavailable", message: "The service is unavailable." };
    }
  }
}

export function createFoundryDecisionClient(
  options: FoundryDecisionClientOptions,
): FoundryDecisionClient {
  return new FoundryDecisionClient(options);
}
