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
      options?: string[];
      criteria?: Record<string, string>;
    }
  | {
      type: "score";
      instructions: string;
      criteria: string[];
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

function parseResponse(
  raw: string,
  questions: Record<string, DecisionQuestion>,
): DecisionResponse {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new FoundryDecisionClientError("The Decision service returned invalid JSON.", "invalid_response");
  }
  if (!isRecord(value) || typeof value.model !== "string" || !value.model.trim() ||
      !isRecord(value.answers) || !isRecord(value.usage)) {
    throw new FoundryDecisionClientError("The Decision service returned an invalid response.", "invalid_response");
  }
  const answers: Record<string, DecisionAnswer> = {};
  for (const [name, question] of Object.entries(questions)) {
    const answer = value.answers[name];
    if (!isRecord(answer)) {
      throw new FoundryDecisionClientError("The Decision service returned incomplete answers.", "invalid_response");
    }
    const probabilities: Record<string, number> = {};
    if (question.type === "noul" && typeof answer.noul === "number") {
      if (!Number.isFinite(answer.noul) || answer.noul < 0 || answer.noul > 1) {
        throw new FoundryDecisionClientError("The Decision service returned invalid probabilities.", "invalid_response");
      }
      probabilities.true = answer.noul;
      probabilities.false = 1 - answer.noul;
    } else {
      if (!isRecord(answer.probabilities)) {
        throw new FoundryDecisionClientError("The Decision service returned incomplete answers.", "invalid_response");
      }
      for (const [option, probability] of Object.entries(answer.probabilities)) {
        if (typeof probability !== "number" || !Number.isFinite(probability) ||
            probability < 0 || probability > 1) {
          throw new FoundryDecisionClientError("The Decision service returned invalid probabilities.", "invalid_response");
        }
        probabilities[option] = probability;
      }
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

function formatDetailPath(path: unknown): string {
  if (typeof path === "string") return path;
  if (Array.isArray(path)) {
    return path
      .filter((part): part is string | number => typeof part === "string" || typeof part === "number")
      .map(String)
      .join(".");
  }
  return "";
}

function extractSafeErrorDetail(bodyText?: string, apiKey?: string): string | null {
  if (typeof bodyText !== "string" || !bodyText.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText.slice(0, 8_192));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  let rawDetail = "";
  if (isRecord(parsed.error) && typeof parsed.error.message === "string") {
    rawDetail = parsed.error.message;
  } else if (typeof parsed.message === "string") {
    rawDetail = parsed.message;
  } else if (typeof parsed.detail === "string") {
    rawDetail = parsed.detail;
  } else if (Array.isArray(parsed.detail)) {
    const items: string[] = [];
    for (const entry of parsed.detail.slice(0, 2)) {
      if (!isRecord(entry) || typeof entry.msg !== "string") continue;
      const loc = formatDetailPath(entry.path ?? entry.loc);
      items.push(loc ? `${loc}: ${entry.msg}` : entry.msg);
    }
    rawDetail = items.join("; ");
  }

  let sanitized = rawDetail
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!sanitized) return null;

  if (apiKey && apiKey.length > 0) {
    sanitized = sanitized.split(apiKey).join("[redacted]");
  }
  sanitized = redactDecisionState(sanitized).replace(/\s+/gu, " ").trim();
  if (!sanitized) return null;

  return sanitized.length > 200 ? `${sanitized.slice(0, 197)}...` : sanitized;
}

function responseError(status: number, bodyText?: string, apiKey?: string): FoundryDecisionClientError {
  if (status === 401 || status === 403) {
    return new FoundryDecisionClientError("Authentication was rejected. Check the API key.", "auth_rejected");
  }
  if (status === 404) {
    return new FoundryDecisionClientError("The deployment was not found.", "deployment_unknown");
  }
  if (status === 429) {
    return new FoundryDecisionClientError("The Decision service is rate limited.", "rate_limited");
  }
  const detail = extractSafeErrorDetail(bodyText, apiKey);
  if (status === 422) {
    const hint = "Check the deployment name and question format.";
    return new FoundryDecisionClientError(
      detail
        ? `The Decision service returned status 422. ${hint} ${detail}`
        : `The Decision service returned status 422. ${hint}`,
      "provider_unavailable",
    );
  }
  return new FoundryDecisionClientError(
    detail
      ? `The Decision service returned status ${status}. ${detail}`
      : `The Decision service returned status ${status}.`,
    "provider_unavailable",
  );
}

function serializeQuestions(
  questions: Record<string, DecisionQuestion>,
): Record<string, Record<string, unknown>> {
  const wire: Record<string, Record<string, unknown>> = {};
  for (const [name, question] of Object.entries(questions)) {
    if (question.type === "choice") {
      const criteria = question.criteria && Object.keys(question.criteria).length
        ? question.criteria
        : question.options?.length
          ? Object.fromEntries(question.options.map((option) => [option, option]))
          : {};
      if (!Object.keys(criteria).length) {
        throw new FoundryDecisionClientError("Choice questions require non-empty criteria.", "invalid_response");
      }
      wire[name] = {
        type: "choice",
        instructions: question.instructions,
        criteria,
      };
    } else if (question.type === "score") {
      if (!Array.isArray(question.criteria) || question.criteria.length < 2) {
        throw new FoundryDecisionClientError("Score questions require at least two criteria entries.", "invalid_response");
      }
      wire[name] = {
        type: "score",
        instructions: question.instructions,
        criteria: question.criteria,
      };
    } else {
      wire[name] = {
        type: "noul",
        instructions: question.instructions,
        ...(question.criteria && Object.keys(question.criteria).length
          ? { criteria: question.criteria }
          : {}),
      };
    }
  }
  return wire;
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
    const wireQuestions = serializeQuestions(questions);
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
      const body = JSON.stringify({
        model: this.options.model,
        state: redactDecisionState(state),
        questions: wireQuestions,
      });
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const responsePromise = this.fetch(target, {
        ...this.options.pinnedRequestOptions,
        providerKind: "decision",
        method: "POST",
        timeoutMs,
        signal: requestSignal,
        headers: {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(body, "utf8")),
          "api-key": this.options.apiKey,
        },
        body,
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
      if (response.status < 200 || response.status >= 300) {
        throw responseError(response.status, response.bodyText, this.options.apiKey);
      }
      return parseResponse(response.bodyText, questions);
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
