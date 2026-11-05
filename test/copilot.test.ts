import assert from "node:assert/strict";
import { access, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type {
  CopilotClientOptions,
  GetAuthStatusResponse,
  ModelInfo,
  SessionConfig
} from "@github/copilot-sdk";
import {
  CopilotService,
  type DraftClient,
  type DraftClientFactory,
  type DraftSession,
  chatBatchInstructions,
  clientOptions,
  chatStoryInstructions,
  draftInstructions,
  descriptionChatInstructions,
  generatedChatBatchResponseSchema,
  runtimeEnvironment,
} from "../src/main/copilot.js";
import { ChatService } from "../src/main/chat-service.js";
import { ProjectStore } from "../src/main/project-store.js";
import {
  generatedChatResponseSchema,
  generatedStorySchema
} from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import { copilotErrorMessage, copilotRequestFailedMessage, unsupportedModelMessage } from "../src/shared/copilot-errors.js";

const generatedStory = {
  cues: [{
    id: "generated-cue",
    narration: "Describe the feature.",
    actions: [{
      id: "generated-action",
      kind: "click",
      summary: "Open the feature",
      target: null
    }],
    componentRef: null
  }]
};

const story = {
  cues: [{
    id: "generated-cue",
    narration: "Describe the feature.",
    actions: [{
      id: "generated-action",
      kind: "click",
      summary: "Open the feature"
    }]
  }]
};

function modelInfo(
  id: string,
  name: string,
  policyState?: "enabled" | "disabled" | "unconfigured"
): ModelInfo {
  return {
    id,
    name,
    capabilities: {
      supports: { vision: false, reasoningEffort: false },
      limits: { max_context_window_tokens: 10000 }
    },
    ...(policyState ? { policy: { state: policyState, terms: "" } } : {})
  };
}

class FakeClient implements DraftClient {
  auth: GetAuthStatusResponse = { isAuthenticated: true, authType: "user" };
  listedModels = 0;
  models: ModelInfo[] = [modelInfo("model-live", "Live model")];
  authError: Error | undefined;
  startError: Error | undefined;
  stopError: Error | undefined;
  stopErrors: Error[] = [];
  stopCalls = 0;
  generationError: Error | undefined;
  disconnectError: Error | undefined;
  createdSessions = 0;
  sessionConfig: SessionConfig | undefined;
  sessionConfigs: SessionConfig[] = [];
  prompt: string | undefined;
  schema: unknown;
  chatResponse: unknown = undefined;
  workEntries: string[] | undefined;
  disconnected = false;

  async start(): Promise<void> {
    if (this.startError) {
      throw this.startError;
    }
  }

  async stop(): Promise<Error[]> {
    this.stopCalls += 1;
    if (this.stopError) {
      throw this.stopError;
    }
    return this.stopErrors;
  }

  async getAuthStatus(): Promise<GetAuthStatusResponse> {
    if (this.authError) {
      throw this.authError;
    }
    return this.auth;
  }

  async listModels(): Promise<ModelInfo[]> {
    this.listedModels += 1;
    return this.models;
  }

  async createSession(config: SessionConfig): Promise<DraftSession> {
    this.createdSessions += 1;
    this.sessionConfig = config;
    this.sessionConfigs.push(config);
    this.workEntries = await readdir(config.workingDirectory ?? "");
    return {
      sendAndWait: async (prompt, schema) => {
        this.prompt = prompt;
        this.schema = schema;
        if (this.generationError) {
          throw this.generationError;
        }
        if (schema === generatedChatResponseSchema) {
          return { message: "Review the proposed changes.", ...(this.chatResponse as object ?? { story: generatedStory, a2uiMessages: [] }) };
        }
        if (schema === generatedChatBatchResponseSchema) {
          return this.chatResponse ?? { editions: [] };
        }
        return generatedStory;
      },
      disconnect: async () => {
        this.disconnected = true;
        if (this.disconnectError) {
          throw this.disconnectError;
        }
      }
    };
  }
}

test("runtime options use the stored user account and omit token and gh-cli credentials", () => {
  const environment = {
    APPDATA: "C:\\Users\\sample\\AppData\\Roaming",
    PATH: "C:\\Windows",
    COPILOT_TOKEN: "not-forwarded",
    COPILOT_SDK_AUTH_TOKEN: "not-forwarded",
    GH_TOKEN: "not-forwarded",
    GITHUB_TOKEN: "not-forwarded",
    GITHUB_COPILOT_TOKEN: "not-forwarded"
  };
  const runtimeEnv = runtimeEnvironment(environment, "C:\\app\\gh-config");
  assert.deepEqual(runtimeEnv, {
    APPDATA: environment.APPDATA,
    PATH: environment.PATH,
    GH_CONFIG_DIR: "C:\\app\\gh-config",
    GH_PROMPT_DISABLED: "1"
  });
  const options = clientOptions("C:\\app", environment, "run-1");
  assert.equal(options.mode, "copilot-cli");
  assert.equal(options.useLoggedInUser, true);
  assert.equal(options.gitHubToken, undefined);
  assert.equal(options.baseDirectory, undefined);
  assert.equal(options.connection, undefined);
  assert.equal(options.env?.GH_CONFIG_DIR, path.join("C:\\app", "copilot-m1", "run-1", "gh-config"));
});

test("packaged service uses the unpacked SDK runtime and keeps its environment on client options", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const resourcesPath = path.join("C:\\Program Files", "Demo Creator", "resources");
  let observedOptions: CopilotClientOptions | undefined;
  const service = new CopilotService(
    testDirectory.path,
    (options) => {
      observedOptions = options;
      return fake;
    },
    resourcesPath
  );
  try {
    await service.check();
    assert.ok(observedOptions);
    const connection = observedOptions.connection;
    assert.ok(connection);
    if (connection.kind !== "stdio") {
      assert.fail("Expected the packaged runtime to use the stdio connection.");
    }
    assert.equal(
      connection.path,
      path.join(
        resourcesPath,
        "app.asar.unpacked",
        "node_modules",
        "@github",
        "copilot-sdk-win32-x64",
        "prebuilds",
        "win32-x64",
        "copilot-runtime.exe"
      )
    );
    assert.equal(connection.env, undefined);
    const configDirectory = observedOptions.env?.GH_CONFIG_DIR;
    assert.ok(configDirectory);
    assert.equal(path.basename(configDirectory), "gh-config");
    assert.equal(path.dirname(path.dirname(configDirectory)), path.join(testDirectory.path, "copilot-m1"));
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("session settings isolate generation to one description and a fixed schema", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const clientFactory: DraftClientFactory = (_options: CopilotClientOptions) => fake;
  const service = new CopilotService(testDirectory.path, clientFactory);
  try {
    const status = await service.check();
    assert.equal(status.ready, true);
    assert.equal(status.models[0]?.id, "model-live");

    const description = "Plan a product demo focused on one workflow.";
    const result = await service.generate(description, "model-live");
    assert.deepEqual(result, story);
    assert.equal(fake.prompt, description);
    assert.equal(fake.schema, generatedStorySchema);
    assert.deepEqual(fake.workEntries, []);
    assert.equal(fake.disconnected, true);
    assert.ok(fake.sessionConfig);
    assert.equal(fake.sessionConfig.model, "model-live");
    assert.deepEqual(fake.sessionConfig.allowedModels, ["model-live"]);
    assert.deepEqual(fake.sessionConfig.availableTools, []);
    assert.deepEqual(fake.sessionConfig.excludedTools, ["builtin:*", "mcp:*", "custom:*"]);
    assert.deepEqual(fake.sessionConfig.disabledMcpServers, ["github-mcp-server"]);
    assert.deepEqual(fake.sessionConfig.mcpServers, {});
    assert.equal(fake.sessionConfig.enableConfigDiscovery, false);
    assert.equal(fake.sessionConfig.systemMessage?.mode, "customize");
    if (fake.sessionConfig.systemMessage?.mode === "customize") {
      assert.deepEqual(fake.sessionConfig.systemMessage.sections, {
        environment_context: { action: "remove" }
      });

      test("chat response keeps valid story when its optional A2UI messages are malformed", async () => {
        const testDirectory = await makeTestDirectory();
        const fake = new FakeClient();
        const service = new CopilotService(testDirectory.path, () => fake);
        const prompt = JSON.stringify({ message: "Simplify the opening.", story });
        const malformedA2UI = { version: "1.0", createSurface: { surfaceId: "broken" } };
        fake.chatResponse = { story: generatedStory, a2uiMessages: malformedA2UI };
        try {
          assert.equal((await service.check()).ready, true);
          const response = await service.generateChat(prompt, "model-live");
          assert.deepEqual(response.story, story);
          assert.equal(response.a2uiMessages, undefined);

          fake.chatResponse = {
            story: { cues: [{ id: "invalid", narration: "Bad story.", actions: [] }, {
              id: "invalid",
              narration: "Duplicate ID.",
              actions: []
            }] },
            a2uiMessages: malformedA2UI
          };
          await assert.rejects(() => service.generateChat(prompt, "model-live"));
        } finally {
          await service.stop();
          await testDirectory.cleanup();
        }
      });

      test("chat generation sends only the consented message and story with the safe session contract", async () => {
        const testDirectory = await makeTestDirectory();
        const fake = new FakeClient();
        const service = new CopilotService(testDirectory.path, () => fake);
        const prompt = JSON.stringify({ message: "Simplify the opening.", story });
        try {
          assert.equal((await service.check()).ready, true);
          assert.deepEqual((await service.generateChat(prompt, "model-live")).story, story);
          assert.equal(fake.prompt, prompt);
          assert.equal(fake.schema, generatedChatResponseSchema);
          assert.equal(fake.createdSessions, 1);
          assert.equal(fake.disconnected, true);
          assert.ok(fake.sessionConfig);
          assert.equal(fake.sessionConfig.systemMessage?.mode, "customize");
          if (fake.sessionConfig.systemMessage?.mode === "customize") {
            assert.equal(fake.sessionConfig.systemMessage.content, chatStoryInstructions);
          }
          assert.deepEqual(fake.sessionConfig.availableTools, []);
          assert.deepEqual(fake.sessionConfig.mcpServers, {});
          assert.equal(fake.sessionConfig.enableConfigDiscovery, false);
          assert.equal(fake.sessionConfig.enableSessionStore, false);
          assert.equal(fake.sessionConfig.enableSkills, false);
          assert.deepEqual(fake.sessionConfig.pluginDirectories, []);
          assert.deepEqual(fake.sessionConfig.instructionDirectories, []);
          const firstWorkingDirectory = fake.sessionConfig.workingDirectory;
          assert.ok(firstWorkingDirectory);
          assert.deepEqual((await service.generateChat(prompt, "model-live")).story, story);
          assert.equal(fake.createdSessions, 2);
          assert.notEqual(fake.sessionConfigs[1]?.workingDirectory, firstWorkingDirectory);
          assert.equal(fake.sessionConfigs[1]?.model, "model-live");
          assert.deepEqual(fake.workEntries, []);
          await assert.rejects(() => access(firstWorkingDirectory));
          await assert.rejects(() => service.generateChat(
            JSON.stringify({ message: "Extra context.", story, references: [] }),
            "model-live"
          ), /only a message and story/);
          assert.equal(fake.createdSessions, 2);
        } finally {
          await service.stop();
          await testDirectory.cleanup();
        }
      });
      test("batch chat sends only explicit editions and Reference representations with a strict result", async () => {
        const testDirectory = await makeTestDirectory();
        const fake = new FakeClient();
        const service = new CopilotService(testDirectory.path, () => fake);
        const prompt = JSON.stringify({
          message: "Simplify editions A and B.",
          editions: [
            { editionId: "edition-a", story },
            { editionId: "edition-b", story }
          ],
          references: [{
            referenceId: "reference-1",
            representation: { type: "url", url: "https://example.test/guide" }
          }]
        });
        fake.chatResponse = {
          editions: [
            { editionId: "edition-b", story: generatedStory },
            { editionId: "edition-a", story: generatedStory }
          ]
        };
        try {
          assert.equal((await service.check()).ready, true);
          const response = await service.generateChatBatch(prompt, "model-live");
          assert.deepEqual(response.editions.map(({ editionId }) => editionId), ["edition-a", "edition-b"]);
          assert.deepEqual(response.editions.map(({ story: resultStory }) => resultStory), [story, story]);
          assert.equal(fake.prompt, prompt);
          assert.equal(fake.schema, generatedChatBatchResponseSchema);
          assert.equal(fake.createdSessions, 1);
          assert.ok(fake.sessionConfig);
          if (fake.sessionConfig.systemMessage?.mode === "customize") {
            assert.equal(fake.sessionConfig.systemMessage.content, chatBatchInstructions);
          }
          assert.deepEqual(fake.sessionConfig.availableTools, []);
          assert.deepEqual(fake.sessionConfig.mcpServers, {});
          assert.equal(fake.sessionConfig.enableSessionStore, false);
          assert.equal(fake.sessionConfig.enableSkills, false);
          assert.equal("attachments" in fake.sessionConfig, false);
        } finally {
          await service.stop();
          await testDirectory.cleanup();
        }
      });

      test("batch chat accepts one target only when a Reference is selected", async () => {
        const testDirectory = await makeTestDirectory();
        const fake = new FakeClient();
        const service = new CopilotService(testDirectory.path, () => fake);
        const prompt = JSON.stringify({
          message: "Use this Reference for edition A.",
          editions: [{ editionId: "edition-a", story }],
          references: [{
            referenceId: "reference-1",
            representation: { type: "text", content: "Saved Reference notes." }
          }]
        });
        fake.chatResponse = {
          editions: [{ editionId: "edition-a", story: generatedStory }]
        };
        try {
          assert.equal((await service.check()).ready, true);
          const response = await service.generateChatBatch(prompt, "model-live");
          assert.deepEqual(response, { editions: [{ editionId: "edition-a", story }] });
          assert.equal(fake.prompt, prompt);
          assert.equal(fake.schema, generatedChatBatchResponseSchema);

          fake.chatResponse = { editions: [] };
          await assert.rejects(
            () => service.generateChatBatch(prompt, "model-live"),
            /exactly one result for every target edition|Too small/
          );
          assert.equal(fake.createdSessions, 2,
            "The one-target result must be checked after the SDK response.");

          const sessionsBeforeResourceFreeSingleTarget = fake.createdSessions;
          await assert.rejects(() => service.generateChatBatch(JSON.stringify({
            message: "Update only edition A.",
            editions: [{ editionId: "edition-a", story }]
          }), "model-live"));
          assert.equal(fake.createdSessions, sessionsBeforeResourceFreeSingleTarget,
            "A resource-free single target must not reach the SDK batch path.");
        } finally {
          await service.stop();
          await testDirectory.cleanup();
        }
      });

      test("batch chat rejects incomplete or extra results and unsupported attachment context", async () => {
        const testDirectory = await makeTestDirectory();
        const fake = new FakeClient();
        const service = new CopilotService(testDirectory.path, () => fake);
        const prompt = JSON.stringify({
          message: "Update both editions.",
          editions: [
            { editionId: "edition-a", story },
            { editionId: "edition-b", story }
          ]
        });
        const resultCases: unknown[] = [
          { editions: [{ editionId: "edition-a", story: generatedStory }] },
          { editions: [
            { editionId: "edition-a", story: generatedStory },
            { editionId: "edition-a", story: generatedStory }
          ] },
          { editions: [
            { editionId: "edition-a", story: generatedStory },
            { editionId: "edition-b", story: generatedStory },
            { editionId: "edition-c", story: generatedStory }
          ] },
          {
            editions: [
              { editionId: "edition-a", story: generatedStory },
              { editionId: "edition-b", story: generatedStory }
            ],
            extra: true
          },
          {
            editions: [
              { editionId: "edition-a", story: generatedStory },
              { editionId: "edition-b", story: generatedStory }
            ],
            message: "An unauthorized model summary."
          }
        ];
        try {
          assert.equal((await service.check()).ready, true);
          for (const result of resultCases) {
            fake.chatResponse = result;
            await assert.rejects(() => service.generateChatBatch(prompt, "model-live"));
          }
          const sessionsBeforeAttachment = fake.createdSessions;
          const attachmentPrompt = JSON.stringify({
            message: "Use the selected file.",
            editions: [
              { editionId: "edition-a", story },
              { editionId: "edition-b", story }
            ],
            references: [{
              referenceId: "reference-1",
              representation: { type: "attachment", mimeType: "image/png", sha256: "a".repeat(64) }
            }]
          });
          await assert.rejects(
            () => service.generateChatBatch(attachmentPrompt, "model-live"),
            /verified SDK byte-attachment route/
          );
          assert.equal(fake.createdSessions, sessionsBeforeAttachment);
        } finally {
          await service.stop();
          await testDirectory.cleanup();
        }
      });
      assert.equal(fake.sessionConfig.systemMessage.content, draftInstructions);
    }
    assert.equal(fake.sessionConfig.enableSkills, false);
    assert.deepEqual(fake.sessionConfig.hookDirectories, []);
    assert.deepEqual(fake.sessionConfig.instructionDirectories, []);
    assert.deepEqual(fake.sessionConfig.pluginDirectories, []);
    assert.deepEqual(fake.sessionConfig.additionalDirectories, []);
    assert.equal(fake.sessionConfig.skipCustomInstructions, true);
    assert.equal(fake.sessionConfig.enableOnDemandInstructionDiscovery, false);
    assert.equal(fake.sessionConfig.enableFileHooks, false);
    assert.equal(fake.sessionConfig.enableHostGitOperations, false);
    assert.equal(fake.sessionConfig.enableSessionStore, false);
    assert.equal(fake.sessionConfig.skipEmbeddingRetrieval, true);
    assert.equal(fake.sessionConfig.memory?.enabled, false);
    assert.equal("attachments" in fake.sessionConfig, false);
    const sessionsDirectory = path.join(testDirectory.path, "copilot-m1", "sessions");
    assert.deepEqual(await readdir(sessionsDirectory), []);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("description draft reaches the fake SDK as description-only and returns a trusted chat candidate", async () => {
  const directory = await makeTestDirectory();
  const fake = new FakeClient();
  const service = new CopilotService(directory.path, () => fake);
  try {
    const projectDirectory = path.join(directory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const project = sampleProject();
    project.description = "Only this description is approved for the draft.";
    const created = await store.create(projectDirectory, project);
    const chat = new ChatService(store, service);
    await service.check();
    const result = await chat.generateDescriptionDraft("edition-1", "model-live", created.snapshot.version);
    assert.equal(fake.prompt, project.description);
    assert.equal(fake.schema, generatedChatResponseSchema);
    assert.equal(result.details.prompt, fake.prompt);
    assert.equal(result.details.instructions, descriptionChatInstructions);
    assert.equal(fake.sessionConfig?.model, "model-live");
    assert.deepEqual(fake.sessionConfig?.availableTools, []);
    assert.deepEqual(result.candidate.story, story);
    assert.equal(result.candidate.requestId, result.details.requestId);
    assert.deepEqual(store.getSavedProject().editions[0]!.story, project.editions[0]!.story);
    const applied = await chat.applyCandidate(result.candidate.candidateId, result.candidate.applyApprovalId);
    assert.deepEqual(applied.snapshot.project.editions[0]!.story, story);
    await chat.undoChange(applied.undoId);
    assert.deepEqual(store.getSavedProject().editions[0]!.story, project.editions[0]!.story);
  } finally {
    await service.stop();
    await directory.cleanup();
  }
});

test("fake SDK chat Send decodes strict JSON-string A2UI and preserves exact message/story consent", async () => {
  const directory = await makeTestDirectory();
  const fake = new FakeClient();
  const service = new CopilotService(directory.path, () => fake);
  try {
    const projectDirectory = path.join(directory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const project = sampleProject();
    await store.create(projectDirectory, project);
    const chat = new ChatService(store, service);
    const messages = [{
      version: "1.0", createSurface: { surfaceId: "model_surface", catalogId: a2uiCatalogId }
    }, {
      version: "1.0", updateComponents: {
        surfaceId: "model_surface", components: [{
          id: "root", component: "Column", children: ["summary"]
        }, { id: "summary", component: "Text", text: "Review the proposed story." }]
      }
    }];
    fake.chatResponse = { message: "**Review** the proposed changes.", story: generatedStory, a2uiMessages: messages.map((message) => JSON.stringify(message)) };
    assert.equal(generatedChatResponseSchema.safeParse(fake.chatResponse).success, true);
    await service.check();
    const result = await chat.sendMessage("Simplify the opening.", "edition-1", "model-live");
    assert.deepEqual(JSON.parse(fake.prompt!), {
      message: "Simplify the opening.", story: project.editions[0]!.story
    });
    assert.equal(fake.schema, generatedChatResponseSchema);
    assert.match(result.details.instructions, /JSON-encoded A2UI/);
    assert.deepEqual(result.candidate.story, story);
    assert.equal(result.candidate.a2uiUnavailable, undefined);
    assert.equal(result.candidate.a2uiSurface?.requestId, result.details.requestId);
    assert.equal(result.candidate.a2uiSurface?.components[1]?.component, "Text");
    assert.deepEqual(store.getSavedProject().editions[0]!.story, project.editions[0]!.story);
    chat.discardCandidate(result.candidate.candidateId);
    fake.chatResponse = { story: generatedStory, a2uiMessages: ["not JSON"] };
    const malformed = await chat.sendMessage("Try again.", "edition-1", "model-live");
    assert.equal(malformed.candidate.a2uiUnavailable, true);
    assert.equal(malformed.candidate.a2uiSurface, undefined);
    assert.deepEqual(malformed.candidate.story, story);
  } finally {
    await service.stop();
    await directory.cleanup();
  }
});

test("CopilotService keeps a valid story when invalid A2UI reaches ChatService", async () => {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  const store = new ProjectStore();
  await store.create(projectDirectory, sampleProject());
  const fake = new FakeClient();
  fake.chatResponse = {
    story: generatedStory,
    a2uiMessages: { version: "1.0", createSurface: { surfaceId: "broken" } }
  };
  const service = new CopilotService(testDirectory.path, () => fake);
  const chat = new ChatService(store, service);
  try {
    assert.equal((await service.check()).ready, true);
    const preview = await chat.prepareRequest("Simplify the opening.", "edition-1", "model-live");
    const candidate = await chat.sendPreparedRequest(preview.consentId);

    assert.equal(fake.schema, generatedChatResponseSchema);
    assert.equal(candidate.story.cues[0]?.narration, generatedStory.cues[0]?.narration);
    assert.equal(candidate.a2uiSurface, undefined);
    assert.equal(candidate.a2uiUnavailable, true);
    assert.deepEqual(store.getSavedProject().editions[0]?.story, sampleProject().editions[0]?.story);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("generation schema requires nullable fields and normalizes nulls before product validation", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    await service.check();
    assert.deepEqual(await service.generate("Description.", "model-live"), story);

    type JsonSchemaObject = {
      type?: unknown;
      required?: string[];
      additionalProperties?: unknown;
      properties?: Record<string, JsonSchemaObject>;
      items?: JsonSchemaObject;
      anyOf?: JsonSchemaObject[];
    };
    const schema = generatedStorySchema.toJSONSchema() as unknown as JsonSchemaObject;
    const cue = schema.properties?.cues?.items;
    const action = cue?.properties?.actions?.items;
    const componentRef = cue?.properties?.componentRef;
    const componentRefObject = componentRef?.anyOf?.find((branch) => branch.type === "object");

    assert.deepEqual(schema.required, ["cues"]);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(cue?.required, ["id", "narration", "actions", "componentRef"]);
    assert.equal(cue?.additionalProperties, false);
    assert.deepEqual(action?.required, ["id", "kind", "summary", "target"]);
    assert.equal(action?.additionalProperties, false);
    assert.deepEqual(action?.properties?.target?.type, ["string", "null"]);
    assert.deepEqual(componentRef?.anyOf?.map((branch) => branch.type), ["object", "null"]);
    assert.deepEqual(componentRefObject?.required, ["packId", "packVersion", "componentId"]);
    assert.equal(componentRefObject?.additionalProperties, false);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("model discovery excludes Auto/router entries and blocks them before SDK requests", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  fake.models = [
    modelInfo("auto", "Auto", "enabled"),
    modelInfo(" AUTO ", "Automatic", "enabled"),
    modelInfo("router", "Router", "enabled"),
    modelInfo("router-entry", "Auto", "enabled"),
    modelInfo("model-live", "Live model", "enabled"),
    modelInfo("disabled-model", "Disabled model", "disabled"),
    modelInfo("unconfigured-model", "Unconfigured model", "unconfigured")
  ];
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    const status = await service.check();
    assert.equal(status.ready, true);
    assert.deepEqual(status.models, [{
      id: "model-live",
      name: "Live model",
      vendorGroup: "Other",
      supportsReasoningEffort: false,
      supportedReasoningEfforts: [],
      maxContextWindowTokens: 10000
    }]);

    for (const id of ["auto", "Auto", " AUTO ", "router", "router-entry"]) {
      assert.equal(service.isModelAvailable(id), false);
      assert.equal(service.getModelChoice(id), undefined);
      await assert.rejects(() => service.generate("Description.", id), /choose another model|currently available model/i);
    }
    assert.equal(fake.createdSessions, 0);
    await service.generate("Description.", status.models[0]!.id);
    assert.equal(fake.sessionConfig?.model, "model-live");

    await assert.rejects(
      () => service.generate("Description.", "disabled-model"),
      /currently available model/i
    );
    assert.equal(fake.createdSessions, 1);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("Auto-only inventory has no default, and SDK model failures expose only a plain message", async () => {
  const directory = await makeTestDirectory();
  const fake = new FakeClient();
  const service = new CopilotService(directory.path, () => fake);
  try {
    fake.models = [modelInfo("auto", "Auto")];
    const empty = await service.check();
    assert.equal(empty.ready, false);
    assert.deepEqual(empty.models, []);
    assert.match(empty.message, /Auto is not supported/);
    fake.models = [modelInfo("model-live", "Live model")];
    await service.check();
    fake.generationError = new Error("Execution failed: 400 The requested model is not supported. Request ID: private-id");
    await assert.rejects(() => service.generate("Description.", "model-live"), {
      message: unsupportedModelMessage
    });

    fake.generationError = new Error("Execution failed: 503 Request ID: private-id");
    await assert.rejects(() => service.generate("Description.", "model-live"), {
      message: copilotRequestFailedMessage
    });
    assert.equal(fake.disconnected, true);
    assert.equal(copilotErrorMessage(new Error(
      "Error invoking remote method 'copilot:generate': Error: Execution failed: 400 The requested model is not supported. Request ID: private-id"
    )), unsupportedModelMessage);
    assert.equal(copilotErrorMessage(new Error(
      "Error invoking remote method 'chat:send-batch': Error: Choose an edition."
    )), "Choose an edition.");
  } finally {
    await service.stop();
    await directory.cleanup();
  }
});

test("model vendor groups use only the explicit ID-prefix table, never display names", async () => {
  const directory = await makeTestDirectory();
  const fake = new FakeClient();
  const cases = [
    ["claude-sonnet-5", "Anthropic"], ["gpt-6.1-sol", "OpenAI"],
    ["o3-mini", "OpenAI"], ["o1", "OpenAI"], ["gemini-4-argon", "Google"],
    ["grok-4.7", "xAI"], ["mai-code-2", "Microsoft"], ["GPT-example", "OpenAI"],
    ["custom-model", "Other"], ["openai-model", "Other"], ["o-model", "Other"],
    ["vendor/gpt-6", "Other"]
  ] as const;
  fake.models = cases.map(([id]) => modelInfo(id, "GPT Anthropic Microsoft"));
  const service = new CopilotService(directory.path, () => fake);
  try {
    const status = await service.check();
    assert.deepEqual(status.models.map(({ id, vendorGroup }) => [id, vendorGroup]), cases);
    for (const [id, group] of cases) assert.equal(service.getModelChoice(id)?.vendorGroup, group);
  } finally {
    await service.stop();
    await directory.cleanup();
  }
});

test("SDK disconnect failures stay visible while the temporary session folder is removed", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const generationFailure = new Error("Smoke generation failure.");
  const disconnectFailure = new Error("Smoke disconnect failure.");
  fake.generationError = generationFailure;
  fake.disconnectError = disconnectFailure;
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    await service.check();
    await assert.rejects(
      () => service.generate("Description.", "model-live"),
      (error: unknown) => error instanceof AggregateError &&
        error.errors[0] instanceof Error && error.errors[0].cause === generationFailure &&
        error.errors[1] === disconnectFailure &&
        error.message.includes(copilotRequestFailedMessage)
    );
    assert.equal(fake.disconnected, true);
    assert.deepEqual(
      await readdir(path.join(testDirectory.path, "copilot-m1", "sessions")),
      []
    );
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("startup and runtime cleanup failures retain details in logs only", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const startFailure = new Error("Smoke start failure.");
  const stopFailure = new Error("Smoke stop failure.");
  const removeFailure = new Error("Smoke runtime-folder removal failure.");
  let removeAttempts = 0;
  fake.startError = startFailure;
  fake.stopError = stopFailure;
  const service = new CopilotService(
    testDirectory.path,
    () => fake,
    undefined,
    async () => {
      removeAttempts += 1;
      throw removeFailure;
    }
  );
  try {
    const status = await service.check();
    assert.equal(status.ready, false);
    assert.ok(status.message.includes(copilotRequestFailedMessage));
    assert.equal(status.message.includes(startFailure.message), false);
    const error = logged.mock.calls[0]!.arguments[1] as AggregateError;
    assert.equal(error.errors[0], startFailure);
    assert.deepEqual((error.errors[1] as AggregateError).errors, [stopFailure, removeFailure]);
    assert.equal(fake.stopCalls, 1);
    assert.equal(removeAttempts, 1);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("authentication-check and runtime-cleanup details stay in logs", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const authFailure = new Error("Smoke auth-status failure.");
  const stopFailure = new Error("Smoke returned stop error.");
  fake.authError = authFailure;
  fake.stopErrors = [stopFailure];
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    const status = await service.check();
    assert.equal(status.ready, false);
    assert.ok(status.message.includes(copilotRequestFailedMessage));
    assert.match(status.message, /runtime cleanup also failed/i);
    assert.equal(logged.mock.calls[0]!.arguments[1], authFailure);
    assert.deepEqual((logged.mock.calls[1]!.arguments[1] as AggregateError).errors, [stopFailure]);
    assert.equal(fake.stopCalls, 1);
    assert.deepEqual(await readdir(path.join(testDirectory.path, "copilot-m1")), []);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("stop reports returned SDK errors after attempting runtime-folder removal", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const stopError = new Error("Smoke returned stop error.");
  fake.stopErrors = [stopError];
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    await service.check();
    await assert.rejects(() => service.stop(), (error: unknown) =>
      error instanceof AggregateError &&
      error.errors[0] === stopError &&
      error.message.includes(stopError.message)
    );
    assert.equal(fake.stopCalls, 1);
    assert.deepEqual(await readdir(path.join(testDirectory.path, "copilot-m1")), []);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("only stored-user authentication is accepted; gh-cli auth does not list models", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  const stopError = new Error("Smoke auth cleanup failure.");
  fake.auth = { isAuthenticated: true, authType: "gh-cli" };
  fake.stopErrors = [stopError];
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    const status = await service.check();
    assert.equal(status.ready, false);
    assert.match(status.message, /stored user account/i);
    assert.match(status.message, /runtime cleanup also failed/i);
    assert.equal(fake.stopCalls, 1);
    assert.equal(fake.listedModels, 0);
    await assert.rejects(() => service.generate("Description.", "model-live"), /check Copilot/i);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});

test("invalid structured model output is rejected without returning a partial story", async () => {
  const testDirectory = await makeTestDirectory();
  const fake = new FakeClient();
  fake.createSession = async (config) => {
    fake.sessionConfig = config;
    fake.workEntries = await readdir(config.workingDirectory ?? "");
    return {
      sendAndWait: async () => ({
        cues: [{
          id: "bad",
          narration: "Bad",
          actions: [],
          componentRef: null,
          extra: true
        }]
      }),
      disconnect: async () => {}
    };
  };
  const service = new CopilotService(testDirectory.path, () => fake);
  try {
    await service.check();
    await assert.rejects(() => service.generate("Description.", "model-live"), /unrecognized/i);
  } finally {
    await service.stop();
    await testDirectory.cleanup();
  }
});
