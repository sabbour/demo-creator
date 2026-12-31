import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import * as sdk from "microsoft-cognitiveservices-speech-sdk";
import { AzureSpeechProvider } from "../src/main/azure-speech-provider.js";
import { SpeechNarrationService, SpeechProviderError, validateSpeechProviderAudio } from "../src/main/speech-service.js";

const subscriptionId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const principalId = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const identity = { account: "author@example.com", subscriptionId, tenantId, principalId };
const selection = {
  resourceId: `/subscriptions/${subscriptionId}/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/speech`,
  region: "westus", voice: "en-US-JennyNeural",
};
const saved = { ...selection, ...identity, revision: "a".repeat(64) };
const signal = new AbortController().signal;
const text = "Read <this> & that.";
const secret = "raw-provider-secret";
const audio = new Uint8Array(44 + 480);
audio.set(Buffer.from("524946460402000057415645666d74201000000001000100c05d000080bb00000200100064617461e0010000", "hex"));

function rejectsWith(code: string) {
  return (error: unknown) => error instanceof SpeechProviderError && error.code === code &&
    !error.message.includes(secret) && !error.message.includes(text) && !error.cause;
}

function fixture(timeoutMs = 5_000, closeTimeoutMs = 1_000) {
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const state = {
    account: identity.account, signin: true, calls: 0, closed: 0, configsClosed: 0,
    resource: {
      id: selection.resourceId, type: "Microsoft.CognitiveServices/accounts", kind: "SpeechServices",
      location: selection.region, properties: { provisioningState: "Succeeded" },
    },
    voices: [{ ShortName: selection.voice }],
    claims: {
      oid: principalId, tid: tenantId, upn: identity.account, aud: "https://cognitiveservices.azure.com",
      exp: Date.now() / 1000 + 3600,
    },
    token: "", sdkToken: "", region: "", text: "", mode: "success",
    http: [] as { url: string; auth: string | null; redirect: string | undefined }[],
    afterVoices: (): void | Promise<void> => {}, afterSpeak: () => {}, late: () => {},
    delayClose: false, acknowledge: () => {},
  };
  const config = { close() { state.configsClosed++; } } as sdk.SpeechConfig;
  const speaker = {
    close(done: () => void) {
      state.closed++;
      state.acknowledge = done;
      if (!state.delayClose) done();
    },
    speakTextAsync(input: string, success: (result: sdk.SpeechSynthesisResult) => void, fail: (error: string) => void) {
      state.calls++;
      state.text = input;
      start();
      const boundary = (boundaryType: sdk.SpeechSynthesisBoundaryType) => speaker.wordBoundary(speaker, {
        boundaryType, text: "Read", audioOffset: 12_345, duration: 45_678,
      } as sdk.SpeechSynthesisWordBoundaryEventArgs);
      state.late = () => {
        boundary(sdk.SpeechSynthesisBoundaryType.Word);
        success({ reason: sdk.ResultReason.SynthesizingAudioCompleted, audioData: audio.buffer } as sdk.SpeechSynthesisResult);
        fail(secret);
      };
      if (state.mode === "hang") return;
      if (state.mode === "throw") throw new Error(secret);
      if (state.mode === "error") return fail(`${secret} ${input}`);
      if (state.mode === "oversize") {
        speaker.synthesizing(speaker, { result: { audioData: { byteLength: 25 * 1024 * 1024 } } } as sdk.SpeechSynthesisEventArgs);
      }
      if (state.mode === "words") {
        for (let i = 0; i < 10_000; i++) boundary(sdk.SpeechSynthesisBoundaryType.Word);
      }
      boundary(sdk.SpeechSynthesisBoundaryType.Punctuation);
      boundary(sdk.SpeechSynthesisBoundaryType.Sentence);
      state.afterSpeak();
      state.late();
    },
  } as sdk.SpeechSynthesizer;
  const provider = new AzureSpeechProvider({
    timeoutMs, closeTimeoutMs,
    async cli(command) {
      if (!state.signin) throw new Error(secret);
      if (command === "account") return {
        id: subscriptionId, tenantId, environmentName: "AzureCloud", state: "Enabled",
        user: { type: "user", name: state.account },
      };
      state.token = `header.${Buffer.from(JSON.stringify(state.claims)).toString("base64url")}.signature`;
      return { subscription: subscriptionId, tenant: tenantId, tokenType: "Bearer",
        accessToken: command === "speech" ? state.token : "management-token" };
    },
    async fetch(input, init) {
      const url = String(input);
      state.http.push({ url, auth: new Headers(init?.headers).get("Authorization"), redirect: init?.redirect });
      if (state.mode === "denied") return new Response(secret, { status: 403 });
      if (state.mode === "large") return new Response("x".repeat(300_000));
      if (url.startsWith("https://management.azure.com/")) return Response.json(state.resource);
      await state.afterVoices();
      return Response.json(state.voices);
    },
    config(token, region) {
      state.sdkToken = token;
      state.region = region;
      return config;
    },
    synthesizer: () => speaker,
  });
  return { provider, state, config, started };
}

test("Speech sends plain text once, binds the regional credential and keeps original audio and word ticks", async () => {
  const { provider, state, config } = fixture();
  const selected = await provider.getIdentity(signal);
  const result = await provider.test(selection, text, signal, selected);
  state.late();
  assert.deepEqual(result, {
    identity, wav: Buffer.from(audio), words: [{ text: "Read", offset100ns: 12_345, duration100ns: 45_678 }],
  });
  assert.equal(validateSpeechProviderAudio(result).durationMs, 10);
  assert.equal(state.text, text);
  assert.equal(state.region, selection.region);
  assert.equal(state.sdkToken, `aad#${selection.resourceId}#${state.token}`);
  assert.equal(config.speechSynthesisOutputFormat, sdk.SpeechSynthesisOutputFormat.Riff24Khz16BitMonoPcm);
  assert.equal(config.speechSynthesisVoiceName, selection.voice);
  assert.deepEqual(state.http, [
    { url: `https://management.azure.com${selection.resourceId}?api-version=2024-10-01`,
      auth: "Bearer management-token", redirect: "error" },
    { url: "https://westus.tts.speech.microsoft.com/cognitiveservices/voices/list",
      auth: `Bearer ${state.sdkToken}`, redirect: "error" },
  ]);
  assert.deepEqual([state.calls, state.closed, state.configsClosed], [1, 1, 1]);
  state.resource.kind = "AIServices";
  const cue = await provider.synthesize(saved, text, signal);
  assert.deepEqual(cue, { wav: result.wav, words: result.words });
});

test("malformed selections and another subscription never receive a token", async () => {
  const { provider, state } = fixture();
  const selected = await provider.getIdentity(signal);
  for (const change of [
    { region: "westus.example.com" }, { resourceId: selection.resourceId + "?redirect=evil" },
    { resourceId: selection.resourceId.replace("/group/", "/../") },
    { resourceId: selection.resourceId.replace(subscriptionId, other) },
  ]) await assert.rejects(provider.test({ ...selection, ...change }, text, signal, selected), rejectsWith("resource"));
  assert.deepEqual(state.http, []);
  assert.equal(state.calls, 0);
});

test("sign-in, access, resource, region and voice errors stop before synthesis", async () => {
  for (const mode of ["signin", "denied", "large", "id", "kind", "location", "voice"]) {
    const { provider, state } = fixture();
    const selected = await provider.getIdentity(signal);
    state.mode = mode;
    if (mode === "signin") state.signin = false;
    if (mode === "id") state.resource.id += "-other";
    if (mode === "kind") state.resource.kind = "OpenAI";
    if (mode === "location") state.resource.location = "eastus";
    if (mode === "voice") state.voices = [];
    const code = ["signin", "voice"].includes(mode) ? mode : ["denied", "large"].includes(mode) ? "access" : "resource";
    await assert.rejects(provider.test(selection, text, signal, selected), rejectsWith(code));
    assert.equal(state.calls, 0);
  }
});

test("a missing or different principal, tenant or account blocks saved narration and Save", async () => {
  for (const claims of [{ oid: "" }, { oid: other }, { tid: other }, { upn: "another@example.com" }, { exp: 0 }]) {
    const { provider, state } = fixture();
    Object.assign(state.claims, claims);
    await assert.rejects(provider.synthesize(saved, text, signal), rejectsWith("identity"));
    await assert.rejects(provider.assertIdentity(identity, signal), rejectsWith("identity"));
    assert.equal(state.calls, 0);
    assert.deepEqual(state.http, []);
  }
});

test("the first sample requires the displayed principal even when the subscription and account name stay the same", async () => {
  const { provider, state } = fixture();
  const selected = await provider.getIdentity(signal);
  assert.deepEqual(selected, identity);
  assert.equal(state.calls, 0);
  // @ts-expect-error A caller without a selected identity must also fail at runtime.
  await assert.rejects(provider.test(selection, text, signal), rejectsWith("identity"));
  state.claims.oid = other;
  await assert.rejects(provider.test(selection, text, signal, selected), rejectsWith("identity"));
  assert.equal(state.calls, 0);
  assert.deepEqual(state.http, []);
});

test("a switch before a test, cue or account check clears readiness until a fresh check and test", async () => {
  for (const action of ["sample", "cue", "signin", "check"]) {
    const { provider, state } = fixture();
    let stored = saved;
    const service = new SpeechNarrationService({
      async getSpeechConfiguration() { return stored; },
      async setSpeechConfiguration(value) { stored = value; },
    }, provider);
    const request = { ...selection, requestId: "sample", checkedIdentity: identity };
    await service.checkAccount(signal);
    const first = await service.test(request, signal);
    await service.save(first.testRevision);
    const before = stored;
    assert.equal((await service.getStatus()).ready, true);
    state.claims.oid = other;
    if (action === "check") {
      assert.equal((await service.checkAccount(signal)).checkedIdentity?.principalId, other);
      await assert.rejects(service.test(request, signal), /Check the Azure account/);
    } else if (action === "signin") {
      state.signin = false;
      await assert.rejects(service.checkAccount(signal), rejectsWith("signin"));
    } else {
      await assert.rejects(action === "sample" ? service.test(request, signal)
        : service.synthesize(text, stored.revision, signal), rejectsWith("identity"));
    }
    state.claims.oid = principalId;
    state.signin = true;
    const local = await service.getSettingsState();
    assert.equal(local.checkedIdentity, null);
    assert.equal(local.tested, null);
    assert.equal(local.ready, false);
    assert.deepEqual(local.saved, before);
    await assert.rejects(service.synthesize(text, stored.revision, signal), /selection changed/);
    await assert.rejects(service.test(request, signal), /Check the Azure account/);
    await service.checkAccount(signal);
    assert.equal((await service.getStatus()).ready, false);
    assert.equal(state.calls, 1);
    assert.equal((await service.test(request, signal)).requiresSave, false);
    assert.equal((await service.getStatus()).ready, true);
    assert.equal(state.calls, 2);
  }
});

test("a principal switch within the subscription blocks the sample and discards a late cue", async () => {
  const sample = fixture();
  const selected = await sample.provider.getIdentity(signal);
  sample.state.afterVoices = () => { sample.state.claims.oid = other; };
  await assert.rejects(sample.provider.test(selection, text, signal, selected), rejectsWith("identity"));
  assert.equal(sample.state.calls, 0);
  const cue = fixture();
  cue.state.afterSpeak = () => { cue.state.claims.oid = other; };
  await assert.rejects(cue.provider.synthesize(saved, text, signal), rejectsWith("identity"));
  assert.equal(cue.state.calls, 1);
  assert.equal(cue.state.closed, 1);
});

test("leaving Narration during voice lookup prevents a billable sample", async () => {
  const { provider, state } = fixture();
  const controller = new AbortController();
  state.afterVoices = () => controller.abort();
  await assert.rejects(provider.test(selection, text, controller.signal, identity), rejectsWith("cancelled"));
  await setImmediate();
  assert.equal(state.calls, 0);
  assert.equal(state.closed, 0);
});

test("a new account check revokes a cue in voice lookup even when the original account returns", async () => {
  const { provider, state } = fixture();
  let stored = saved;
  const service = new SpeechNarrationService({
    async getSpeechConfiguration() { return stored; },
    async setSpeechConfiguration(value) { stored = value; },
  }, provider);
  await service.checkAccount(signal);
  const sample = await service.test({ ...selection, requestId: "sample", checkedIdentity: identity }, signal);
  await service.save(sample.testRevision);
  state.afterVoices = async () => {
    state.claims.oid = other;
    await service.checkAccount(signal);
    state.claims.oid = principalId;
  };
  await assert.rejects(service.synthesize(text, stored.revision, signal), /selection changed/);
  await setImmediate();
  assert.equal(state.calls, 1);
  assert.equal((await service.getStatus()).ready, false);
});

test("SDK errors and excessive output close once without retry or raw error details", async () => {
  for (const mode of ["throw", "error", "oversize", "words"]) {
    const { provider, state } = fixture();
    state.mode = mode;
    const selected = await provider.getIdentity(signal);
    await assert.rejects(provider.test(selection, text, signal, selected),
      rejectsWith(["throw", "error"].includes(mode) ? "synthesis" : "timing"));
    state.late();
    assert.deepEqual([state.calls, state.closed, state.configsClosed], [1, 1, 1]);
  }
});

test("cancellation and timeout close a stalled speaker once and ignore late callbacks", async () => {
  for (const timeout of [false, true]) {
    const { provider, state, started } = fixture(timeout ? 100 : 5000);
    state.mode = "hang";
    const controller = new AbortController();
    const selected = await provider.getIdentity(signal);
    const result = provider.test(selection, text, controller.signal, selected);
    await started;
    if (!timeout) controller.abort(new Error(secret));
    await assert.rejects(result, rejectsWith(timeout ? "timeout" : "cancelled"));
    state.late();
    assert.deepEqual([state.calls, state.closed, state.configsClosed], [1, 1, 1]);
  }
});

test("a cancelled sample blocks the next sample and cue until SDK shutdown completes", async () => {
  const { provider, state, started } = fixture();
  const selected = await provider.getIdentity(signal);
  state.mode = "hang";
  state.delayClose = true;
  const controller = new AbortController();
  const first = provider.test(selection, text, controller.signal, selected);
  await started;
  await assert.rejects(provider.synthesize(saved, text, signal), rejectsWith("busy"));
  controller.abort();
  await assert.rejects(first, rejectsWith("cancelled"));
  await assert.rejects(provider.test(selection, text, signal, selected), rejectsWith("stopping"));
  assert.match(provider.unavailableReason ?? "", /restart Demo Creator/);
  await assert.rejects(provider.synthesize(saved, text, signal), rejectsWith("stopping"));
  assert.deepEqual([state.calls, state.closed, state.configsClosed], [1, 1, 0]);
  state.late();
  state.acknowledge();
  await setImmediate();
  state.delayClose = false;
  state.mode = "success";
  await provider.test(selection, text, signal, selected);
  assert.deepEqual([state.calls, state.closed, state.configsClosed], [2, 2, 2]);
});

test("a stalled SDK close rejects the sample and blocks synthesis until a late acknowledgement", async () => {
  const { provider, state } = fixture(5_000, 20);
  const selected = await provider.getIdentity(signal);
  state.delayClose = true;
  await assert.rejects(provider.test(selection, text, signal, selected), rejectsWith("stopping"));
  await assert.rejects(provider.synthesize(saved, text, signal), rejectsWith("stopping"));
  assert.deepEqual([state.calls, state.closed, state.configsClosed], [1, 1, 1]);
  state.acknowledge();
  state.delayClose = false;
  assert.equal(provider.unavailableReason, null);
  await provider.synthesize(saved, text, signal);
  assert.deepEqual([state.calls, state.closed, state.configsClosed], [2, 2, 2]);
});
