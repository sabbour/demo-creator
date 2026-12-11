import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  CopilotDiagnostics,
  browserOriginApprovalDiagnostic,
  copilotDiagnostic,
  createToolArgumentFingerprintKey,
  type CpuProfiler,
  extractCopilotUpstreamRequestId,
  fingerprintToolArguments,
  reportDiagnosticLoggingFailure,
  startMainThreadDelayMonitor,
} from "../src/main/copilot-diagnostics.js";
import { makeTestDirectory } from "./helpers.js";

test("diagnostic warning falls back to a fixed error box without showing dialog errors", async () => {
  const calls: unknown[] = [];
  let resolve!: () => void;
  const shown = new Promise<void>(done => { resolve = done; });
  reportDiagnosticLoggingFailure({
    showMessageBox: async () => { throw new Error("private dialog failure"); },
    showErrorBox: (title, content) => { calls.push([title, content]); resolve(); }
  });

  test("lifecycle diagnostics record correlated request boundaries and monotonic timing", async () => {
    const directory = await makeTestDirectory();
    try {
      const logger = new CopilotDiagnostics(directory.path);
      await logger.recordLifecycle("copilot-request-start", {
        runId: "run-1",
        requestId: "request-1",
        parentRequestId: "parent-1",
        role: "pack-components-chat",
        modelId: "model-live",
        monotonicMs: 0,
      });
      await logger.recordLifecycle("copilot-request-end", {
        runId: "run-1",
        requestId: "request-1",
        parentRequestId: "parent-1",
        endReason: "cancelled",
        durationMs: 125,
        firstModelEvent: true,
      });
      const records = (await readFile(
        path.join(directory.path, "diagnostics", "copilot.jsonl"), "utf8",
      )).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(records.map((record) => record.event), [
        "copilot-request-start",
        "copilot-request-end",
      ]);
      assert.equal(records[0].runId, records[1].runId);
      assert.equal(records[0].requestId, records[1].requestId);
      assert.equal(records[1].endReason, "cancelled");
      assert.equal(records[1].durationMs, 125);
    } finally {
      await directory.cleanup();
    }
  });

  test("tool argument fingerprints are stable for order but expose no private values", () => {
    const key = createToolArgumentFingerprintKey();
    const first = fingerprintToolArguments(key, {
      action: "read",
      recordId: "record-1",
      selector: "#private-selector",
      url: "https://alice:secret@example.test/path?token=SENTINEL_TOKEN",
      code: "const secret = 'SENTINEL_CODE'",
      path: "C:\\Users\\author\\private.txt",
    });
    const reordered = fingerprintToolArguments(key, {
      path: "C:\\Users\\author\\private.txt",
      code: "const secret = 'SENTINEL_CODE'",
      url: "https://alice:secret@example.test/path?token=SENTINEL_TOKEN",
      selector: "#private-selector",
      recordId: "record-1",
      action: "read",
    });
    const changedSafeInput = fingerprintToolArguments(key, {
      action: "write",
      recordId: "record-1",
      selector: "#different-private-selector",
      url: "https://example.test/other?token=OTHER",
      code: "private",
      path: "C:\\private\\other.txt",
    });
    assert.equal(first, reordered);
    assert.notEqual(first, changedSafeInput);
    assert.match(first, /^[0-9a-f]{64}$/u);
    assert.doesNotMatch(first, /SENTINEL|private|example|secret|alice|Users/iu);
  });

  await shown;
  assert.deepEqual(calls, [["Demo Creator", "Local diagnostic logging failed."]]);
});

test("main-thread delay monitor logs only intervals over the threshold", () => {
  const samples = [
    { max: 150e6, p99: 100e6, mean: 50e6 },
    { max: 201e6, p99: 180e6, mean: 75e6 },
  ];
  let enabled = false;
  let disabled = false;
  let tick: (() => void) | undefined;
  const events: Array<Record<string, unknown>> = [];
  const histogram = {
    get max() { return samples[0]!.max; },
    get mean() { return samples[0]!.mean; },
    enable: () => { enabled = true; },
    disable: () => { disabled = true; },
    percentile: () => samples[0]!.p99,
    reset: () => { samples.shift(); },
  };
  const stop = startMainThreadDelayMonitor((event, details) => {
    events.push({ event, ...details });
  }, {
    thresholdMs: 200,
    createHistogram: () => histogram,
    setInterval: ((callback: () => void) => {
      tick = callback;
      return Object.assign(1, { unref: () => {} }) as unknown as NodeJS.Timeout;
    }) as typeof setInterval,
    clearInterval: (() => {}) as typeof clearInterval,
  });

  tick!();
  assert.deepEqual(events, []);
  tick!();
  assert.equal(events.length, 1);
  const recorded = events[0] as unknown as Record<string, unknown>;
  assert.equal(recorded.event, "main-thread-delay");
  assert.equal(recorded.maxMs, 201);
  assert.equal(recorded.p99Ms, 180);
  assert.equal(recorded.meanMs, 75);
  assert.equal(enabled, true);
  stop();
  assert.equal(disabled, true);
});

test("main-thread profiles are rate limited, retained, and stopped on monitor shutdown", async () => {
  const directory = await makeTestDirectory();
  const diagnostics = path.join(directory.path, "diagnostics");
  await mkdir(diagnostics);
  let intervalTick: (() => void) | undefined;
  const profileTimers: Array<() => void> = [];
  let savedProfiles = 0;
  const profilers: Array<CpuProfiler & {
    starts: number;
    stops: number;
    disconnects: number;
  }> = [];
  let now = 1_800_000_000_000;
  try {
    for (let index = 0; index < 5; index += 1) {
      await writeFile(path.join(
        diagnostics,
        `main-thread-2026-01-0${index + 1}T00-00-00-000Z.cpuprofile`,
      ), "{}");
    }
    const stop = startMainThreadDelayMonitor((event) => {
      if (event === "main-thread-profile-saved") savedProfiles += 1;
    }, {
      createHistogram: () => ({
        max: 1_100e6,
        mean: 0,
        enable: () => {},
        disable: () => {},
        percentile: () => 0,
        reset: () => {},
      }),
      setInterval: ((callback: () => void) => {
        intervalTick = callback;
        return Object.assign(1, { unref: () => {} }) as unknown as NodeJS.Timeout;
      }) as typeof setInterval,
      clearInterval: (() => {}) as typeof clearInterval,
      setTimeout: ((callback: () => void) => {
        profileTimers.push(callback);
        return Object.assign(profileTimers.length, { unref: () => {} }) as unknown as NodeJS.Timeout;
      }) as typeof setTimeout,
      clearTimeout: (() => {}) as typeof clearTimeout,
      profileDirectory: diagnostics,
      now: () => now,
      createProfiler: () => {
        const profiler = {
          starts: 0,
          stops: 0,
          disconnects: 0,
          start: async () => { profiler.starts += 1; },
          stop: async () => {
            profiler.stops += 1;
            return { profile: profiler.stops };
          },
          dispose: () => { profiler.disconnects += 1; },
        };
        profilers.push(profiler);
        return profiler;
      },
    });

    intervalTick!();
    await Promise.resolve();
    assert.equal(profilers.length, 1);
    assert.equal(profilers[0]!.starts, 1);

    intervalTick!();
    await Promise.resolve();
    assert.equal(profilers.length, 1);

    profileTimers.shift()!();
    while (savedProfiles < 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
    assert.equal(profilers[0]!.stops, 1);
    assert.equal(profilers[0]!.disconnects, 1);
    const retained = (await readdir(diagnostics)).filter((name) => name.endsWith(".cpuprofile"));
    assert.equal(retained.length, 5);
    assert.equal(retained.some((name) =>
      name === "main-thread-2026-01-01T00-00-00-000Z.cpuprofile"), false);

    now += 10 * 60_000;
    intervalTick!();
    await Promise.resolve();
    assert.equal(profilers.length, 2);
    stop();
    while (savedProfiles < 2) {
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
    assert.equal(profilers[1]!.stops, 1);
    assert.equal(profilers[1]!.disconnects, 1);
  } finally {
    await directory.cleanup();
  }
});

test("SDK diagnostics allow only validated structured fields, never message or headers", async () => {
  const directory = await makeTestDirectory();
  const requestId = randomUUID();
  const error = Object.assign(new Error(
    "Prompt: private narrative Authorization: Bearer abc123 Cookie: session=private https://alice:pass@example.com/private?token=abc#secret"
  ), {
    code: "ECONNRESET",
    status: 503,
    model: "private-person@example.com",
    requestId: "private-token",
    headers: { Authorization: "Bearer abc123", Cookie: "session=private" },
    response: { status: 401, headers: { "set-cookie": "private-cookie" } },
    cause: { prompt: "private narrative", access_token: "private-token" }
  });
  try {
    const logger = new CopilotDiagnostics(directory.path);
    await logger.record(error, requestId, "send", {
      taskName: "demo-story-single",
      modelId: "model-live",
    });
    const file = path.join(directory.path, "diagnostics", "copilot.jsonl");
    const content = await readFile(file, "utf8");
    const record = JSON.parse(content);
    assert.deepEqual(Object.keys(record).sort(), [
      "code", "event", "httpStatus", "modelId", "operation", "requestId", "taskName",
      "timestamp", "upstreamMessage"
    ]);
    assert.equal(record.code, "ECONNRESET");
    assert.equal(record.httpStatus, 503);
    assert.equal(record.requestId, requestId);
    assert.equal(record.operation, "send");
    assert.equal(record.taskName, "demo-story-single");
    assert.equal(record.modelId, "model-live");
    assert.doesNotMatch(content, /private|abc123|Bearer|Cookie|https:\/\/|alice|pass|private-person/i);
    if (process.platform !== "win32") {
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);
    } else {
      const executable = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32",
        "WindowsPowerShell", "v1.0", "powershell.exe");
      const script = [
        "$ErrorActionPreference='Stop'",
        "$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
        "$dir=[System.IO.Directory]::GetAccessControl($env:DC_TEST_DIR)",
        "$file=[System.IO.File]::GetAccessControl($env:DC_TEST_FILE)",
        "if (!$dir.AreAccessRulesProtected) { throw 'Directory ACL is inherited.' }",
        "foreach($acl in @($dir,$file)) { $rules=$acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]); if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid -or $rules[0].AccessControlType -ne 'Allow') { throw 'Unexpected ACL.' } }"
      ].join("; ");
      await promisify(execFile)(executable, ["-NoProfile", "-NonInteractive", "-Command", script], {
        windowsHide: true,
        env: { ...process.env, DC_TEST_DIR: path.dirname(file), DC_TEST_FILE: file }
      });
    }

    await writeFile(file, "x".repeat(1_048_576));
    await Promise.all([logger.record(error, requestId, "create-session"), logger.record(error, requestId, "send")]);
    const lines = (await readFile(file, "utf8")).trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]!).operation, "create-session");
    assert.equal(JSON.parse(lines[1]!).operation, "send");
    assert.equal("taskName" in JSON.parse(lines[0]!), false);
    assert.equal("modelId" in JSON.parse(lines[0]!), false);
  } finally {
    await directory.cleanup();
  }
});

test("Windows diagnostics access is restricted only on directory and file creation or rotation", async () => {
  const directory = await makeTestDirectory();
  const calls: Array<{ target: string; directory: boolean }> = [];
  try {
    const logger = new CopilotDiagnostics(directory.path, {
      platform: "win32",
      restrictWindowsAccess: async (target, isDirectory) => {
        calls.push({ target, directory: isDirectory });
      },
    });

    await logger.recordLifecycle("first", {});
    await logger.recordLifecycle("second", {});
    assert.deepEqual(calls.map(call => call.directory), [true, false]);

    const file = path.join(directory.path, "diagnostics", "copilot.jsonl");
    await writeFile(file, "x".repeat(1_048_576));
    await logger.recordLifecycle("after-rotation", {});

    assert.deepEqual(calls.map(call => call.directory), [true, false, false]);
    assert.equal(calls[0]!.target, path.join(directory.path, "diagnostics"));
    assert.equal(calls[1]!.target, file);
    assert.equal(calls[2]!.target, file);
  } finally {
    await directory.cleanup();
  }
});

test("invalid fields, accessors and hostile objects cannot inject diagnostic text", () => {
  let getterCalled = false;
  const error = {
    code: "password",
    status: "503",
    statusCode: 600,
    response: { status: 0 },
    get message() { getterCalled = true; return "private prompt"; }
  };
  assert.deepEqual(Object.keys(copilotDiagnostic(error, "Bearer-secret", "send")).sort(),
    ["event", "operation", "timestamp"]);
  assert.equal(getterCalled, false);
  const hostile = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("private secret"); } });
  assert.doesNotThrow(() => copilotDiagnostic(hostile, randomUUID(), "send"));
  const rpc = copilotDiagnostic({ code: -32603, response: { status: 429 } }, randomUUID(), "send");
  assert.equal(rpc.rpcCode, -32603);
  assert.equal(rpc.httpStatus, 429);
  assert.equal(rpc.runtimeReason, "unknown");
  const timeout = copilotDiagnostic({
    cause: { code: -32603, data: { message: "Upstream request timed out." } },
  }, randomUUID(), "send");
  assert.equal(timeout.rpcCode, -32603);
  assert.equal(timeout.runtimeReason, "timeout");
  assert.doesNotMatch(JSON.stringify(timeout), /message|prompt|token|secret/u);
  const format = copilotDiagnostic({
    code: -32603,
    message: "Execution failed: 400 The compiled grammar is too large. Request ID: private-id",
  }, randomUUID(), "send");
  assert.equal(format.runtimeReason, "request-too-complex");
  assert.equal(format.upstreamRequestId, "private-id");
  assert.match(format.upstreamMessage!, /compiled grammar is too large/u);
  assert.equal(extractCopilotUpstreamRequestId({
    cause: { message: "Execution failed [A1B2:ABCDEF1234567890]" },
  }), "A1B2:ABCDEF1234567890");
  assert.equal(extractCopilotUpstreamRequestId({
    cause: { message: "Execution failed (F720:2E8C6A:5CD0F:62AA4:6B04ADBB)" },
  }), "F720:2E8C6A:5CD0F:62AA4:6B04ADBB");
});

test("Copilot diagnostics record bounded task and model identifiers and omit unsafe values", () => {
  const diagnostic = copilotDiagnostic(
    new Error("Service unavailable."),
    randomUUID(),
    "send",
    { taskName: "  demo-story-single  ", modelId: "gpt-6.1-sol" },
  );
  assert.equal(diagnostic.taskName, "demo-story-single");
  assert.equal(diagnostic.modelId, "gpt-6.1-sol");

  const omitted = copilotDiagnostic(
    new Error("Service unavailable."),
    randomUUID(),
    "send",
    {
      taskName: " C:\\Users\\author\\private\\task ",
      modelId: `gpt-${"x".repeat(140)}`,
    },
  );
  assert.equal("taskName" in omitted, false);
  assert.equal("modelId" in omitted, false);
  assert.doesNotMatch(JSON.stringify(omitted), /Users|private|xxxx/iu);
});

test("Copilot diagnostics redact upstream secrets and paths while preserving the failure reason", () => {
  const diagnostic = copilotDiagnostic({
    code: -32603,
    message: [
      "Execution failed: 400 The compiled grammar is too large.",
      "Request ID: req-upstream-123",
      "Authorization: Bearer SENTINEL_BEARER",
      "token=SENTINEL_TOKEN",
      "C:\\Users\\author\\private\\config.json",
      "https://alice:password@example.test/private?token=query-secret",
    ].join(" "),
  }, randomUUID(), "send");
  assert.equal(diagnostic.runtimeReason, "request-too-complex");
  assert.equal(diagnostic.upstreamRequestId, "req-upstream-123");
  assert.match(diagnostic.upstreamMessage!, /compiled grammar is too large/u);
  assert.doesNotMatch(diagnostic.upstreamMessage!,
    /SENTINEL|password|alice|Users|private|query-secret|example\.test/u);
  assert.ok(diagnostic.upstreamMessage!.length <= 300);
});

test("browser origin approval diagnostics record only outcome and sanitized origin", async () => {
  const diagnostic = browserOriginApprovalDiagnostic(
    "https://alice:secret@portal.azure.test/path?token=abc123#frag",
    "ui-unavailable",
  );
  assert.equal(diagnostic.event, "browser-origin-approval");
  assert.equal(diagnostic.outcome, "ui-unavailable");
  assert.equal(diagnostic.origin, undefined);

  const valid = browserOriginApprovalDiagnostic(
    "https://iconcloud.design/icons?search=storage#grid",
    "ui-unavailable",
  );
  assert.equal(valid.event, "browser-origin-approval");
  assert.equal(valid.outcome, "ui-unavailable");
  assert.equal(valid.origin, "https://iconcloud.design");

  const directory = await makeTestDirectory();
  try {
    const logger = new CopilotDiagnostics(directory.path);
    await logger.recordBrowserOriginApproval(
      "https://iconcloud.design/icons?token=secret",
      "request-ended",
    );
    const content = await readFile(path.join(directory.path, "diagnostics", "copilot.jsonl"), "utf8");
    const parsed = JSON.parse(content.trim()) as Record<string, unknown>;
    assert.equal(parsed.event, "browser-origin-approval");
    assert.equal(parsed.outcome, "request-ended");
    assert.equal(parsed.origin, "https://iconcloud.design");
    assert.doesNotMatch(content, /token|secret|icons/i);
  } finally {
    await directory.cleanup();
  }
});

test("a hard-linked diagnostic file is rejected without changing its target", async () => {
  const directory = await makeTestDirectory();
  try {
    const target = path.join(directory.path, "unrelated.txt");
    const diagnosticDirectory = path.join(directory.path, "diagnostics");
    await mkdir(diagnosticDirectory);
    await writeFile(target, "keep this file");
    await link(target, path.join(diagnosticDirectory, "copilot.jsonl"));
    await assert.rejects(() => new CopilotDiagnostics(directory.path).record({}, randomUUID(), "send"));
    assert.equal(await readFile(target, "utf8"), "keep this file");
  } finally {
    await directory.cleanup();
  }
});

test("a reply that fails the response schema names the invalid fields in the stop message and the diagnostics", async () => {
  const { z } = await import("zod");
  const { copilotErrorMessage, responseFormatProblem } = await import("../src/shared/copilot-errors.js");
  const { copilotDiagnostic } = await import("../src/main/copilot-diagnostics.js");
  const parsed = z.object({ changeSet: z.object({ summary: z.string().max(3) }) })
    .safeParse({ changeSet: { summary: "private-value-that-is-long" } });
  assert.equal(parsed.success, false);
  const error = parsed.error;
  assert.equal(responseFormatProblem(error), "changeSet.summary: Too big: expected string to have <=3 characters");
  assert.equal(copilotErrorMessage(error, true),
    "The agent's reply did not match the required response format " +
    "(changeSet.summary: Too big: expected string to have <=3 characters). Send a new message to try again.");
  const diagnostic = copilotDiagnostic(error, "11111111-1111-4111-8111-111111111111", "send");
  assert.equal(diagnostic.responseFormatInvalid, true);
  assert.equal(diagnostic.errorName, "ZodError");
  assert.match(String(diagnostic.upstreamMessage), /changeSet\.summary/u);
  assert.doesNotMatch(JSON.stringify(diagnostic), /private-value/u);
  assert.equal(responseFormatProblem(new SyntaxError("Unexpected end of JSON input")),
    "the reply was not complete JSON");
});
