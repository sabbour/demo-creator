import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CopilotClient } from "@microsoft/copilot-sdk";
import { Resvg } from "@resvg/resvg-js";
import { clientOptions, runtimePaths, sessionOptions } from "../src/main/copilot.js";

const model = "gpt-6.1-sol";
const docxBlobOnly = process.argv.includes("--docx-blob-only");
const root = path.join(tmpdir(), "demo-creator-native-attachment-probes");
const oncePath = path.join(root, docxBlobOnly ? "native-attachment-docx-blob-authorized-20261105.lock.json"
  : "native-attachment-docx-video-authorized-20261105.lock.json");
const runId = randomUUID();
const outputDirectory = path.join(root, `native-attachment-probes-${runId}`);
const runtimeDirectory = path.join(outputDirectory, "runtime");
const markerAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const timeoutMs = 120_000;

const toolsDisabled = {
  availableTools: [],
  excludedTools: ["builtin:*", "mcp:*", "custom:*"],
  tools: [],
  mcpServers: {},
  disabledMcpServers: ["github-mcp-server"],
  enableConfigDiscovery: false,
  enableHostGitOperations: false,
  additionalDirectories: [],
  enableSkills: false,
  enableFileHooks: false,
  requestExtensions: false,
  enableMcpApps: false,
  requestCanvasRenderer: false,
  enableExperimentalMode: false,
  skipCustomInstructions: true,
  enableOnDemandInstructionDiscovery: false,
  enableSessionTelemetry: false,
  enableSessionStore: false,
  enableFileChangeTracking: false,
  enableCitations: false,
  instructionDirectories: [],
  skillDirectories: [],
  agentDirectories: [],
  customAgents: [],
  pluginDirectories: [],
  memory: { enabled: false },
  infiniteSessions: { enabled: false }
};

function marker(): string {
  return [...randomBytes(10)].map((byte) => markerAlphabet[byte & 31]).join("");
}

function errorText(error: unknown, markers: string[] = []): string {
  let text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  for (const value of markers) {
    text = text.split(value).join("[synthetic marker]");
  }
  return text.replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[redacted token]");
}

async function digest(filePath: string): Promise<{ sizeBytes: number; sha256: string }> {
  const bytes = await readFile(filePath);
  return {
    sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
}

function createDocx(filePath: string, value: string): void {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$stream = [System.IO.File]::Open($env:DOCX_PATH, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
$zip = $null
function Add-TextEntry([string]$name, [string]$text) {
  $entry = $zip.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
  $entryStream = $entry.Open()
  try {
    $bytes = [System.Text.UTF8Encoding]::new($false).GetBytes($text)
    $entryStream.Write($bytes, 0, $bytes.Length)
  } finally {
    $entryStream.Dispose()
  }
}
try {
  $zip = [System.IO.Compression.ZipArchive]::new($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
  $contentTypes = @'
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>
'@
  $relationships = @'
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
'@
  $document = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>$env:DOCX_MARKER</w:t></w:r></w:p><w:sectPr/></w:body>
</w:document>
"@
  Add-TextEntry '[Content_Types].xml' $contentTypes
  Add-TextEntry '_rels/.rels' $relationships
  Add-TextEntry 'word/document.xml' $document
} finally {
  if ($null -ne $zip) { $zip.Dispose() } else { $stream.Dispose() }
}
`;
  const env = {
    SystemRoot: process.env.SystemRoot ?? "",
    WINDIR: process.env.WINDIR ?? "",
    PATH: process.env.PATH ?? "",
    TEMP: process.env.TEMP ?? "",
    TMP: process.env.TMP ?? "",
    DOCX_PATH: filePath,
    DOCX_MARKER: value
  };
  try {
    execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      env,
      windowsHide: true,
      stdio: "ignore"
    });
  } catch {
    throw new Error("PowerShell could not create the synthetic DOCX fixture.");
  }
}

function createVideo(filePath: string, value: string): Record<string, unknown> {
  const fontPath = `${(process.env.WINDIR ?? "C:\\Windows").replaceAll("\\", "/")}/Fonts/arial.ttf`;
  const filterFontPath = fontPath.replace(":", "\\:");
  const filters = [...value].map((character, index) => {
    const start = (0.15 + index * 0.5).toFixed(2);
    const end = (0.58 + index * 0.5).toFixed(2);
    return `drawtext=fontfile='${filterFontPath}':text='${character}':fontcolor=white:fontsize=160:borderw=4:bordercolor=black:x=(w-text_w)/2:y=(h-text_h)/2:enable='between(t\\,${start}\\,${end})'`;
  });
  try {
    execFileSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=0x203050:s=1280x720:r=15:d=5",
      "-vf", filters.join(","),
      "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      "-t", "5", filePath
    ], { windowsHide: true, stdio: "ignore" });
  } catch {
    throw new Error("ffmpeg could not create the synthetic video fixture.");
  }

  const result = spawnSync("ffprobe", [
    "-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", filePath
  ], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0 || !result.stdout) {
    throw new Error("ffprobe could not verify the synthetic video fixture.");
  }
  const metadata = JSON.parse(result.stdout) as {
    streams?: Array<Record<string, unknown>>;
    format?: { duration?: string };
  };
  const video = metadata.streams?.find((stream) => stream.codec_type === "video");
  const duration = Number(metadata.format?.duration);
  const frameCount = Number(video?.nb_read_frames);
  if (
    !video || video.codec_name !== "h264" || video.width !== 1280 || video.height !== 720 ||
    metadata.streams?.some((stream) => stream.codec_type === "audio") ||
    duration < 3.5 || duration > 5.5 || frameCount < 30
  ) {
    throw new Error("The generated MP4 did not pass the video-stream checks.");
  }
  return {
    container: metadata.format,
    videoStream: {
      codec: video.codec_name,
      width: video.width,
      height: video.height,
      frameCount,
      averageFrameRate: video.avg_frame_rate
    },
    audioStreams: 0
  };
}

async function createFixtures(): Promise<{
  markers: Record<string, string>;
  fixtures: Array<{
    key: string;
    displayName: string;
    filePath: string;
    source: string;
    validation: string | Record<string, unknown>;
    prompt: string;
  }>;
}> {
  await mkdir(outputDirectory, { recursive: false });
  const markers = {
    docx: marker(),
    image: marker(),
    markdown: marker(),
    video: marker()
  };
  if (new Set(Object.values(markers)).size !== 4) {
    throw new Error("Synthetic markers were not unique.");
  }

  const docxPath = path.join(outputDirectory, "synthetic-document.docx");
  createDocx(docxPath, markers.docx);

  const imagePath = path.join(outputDirectory, "synthetic-image.png");
  const imageSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600"><rect width="1200" height="600" fill="#203050"/><text x="600" y="350" text-anchor="middle" fill="#ffffff" font-family="Arial" font-size="118" font-weight="700" letter-spacing="8">${markers.image}</text></svg>`;
  const renderedImage = new Resvg(imageSvg, {
    font: { loadSystemFonts: true, defaultFontFamily: "Arial" }
  }).render();
  const imageBytes = renderedImage.asPng();
  if (
    renderedImage.width !== 1200 || renderedImage.height !== 600 ||
    !imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    throw new Error("The generated PNG did not pass the image checks.");
  }
  await writeFile(imagePath, imageBytes, { flag: "wx" });

  const markdownPath = path.join(outputDirectory, "synthetic-markdown.md");
  await writeFile(markdownPath, `# Synthetic attachment\n\nMarker: **${markers.markdown}**\n`, {
    encoding: "utf8",
    flag: "wx"
  });

  const videoPath = path.join(outputDirectory, "synthetic-sequence.mp4");
  const videoValidation = createVideo(videoPath, markers.video);

  const fixtures = [
    {
      key: "docx",
      displayName: "synthetic-document.docx",
      filePath: docxPath,
      source: ".NET ZipArchive generated a minimal OPC/WordprocessingML package; no local archive or XML parsing.",
      validation: "Created with [Content_Types].xml, _rels/.rels, and word/document.xml; the unique marker was written only to word/document.xml. The archive was not reopened or parsed.",
      prompt: "Read the unique marker in the attached document and return only that marker."
    },
    {
      key: "image",
      displayName: "synthetic-image.png",
      filePath: imagePath,
      source: "@resvg/resvg-js rendered an in-memory SVG to PNG; the PNG was not attached as inline text or bytes.",
      validation: { format: "PNG", width: renderedImage.width, height: renderedImage.height, signature: "valid PNG signature" },
      prompt: "Read the unique marker shown in the attached image and return only that marker."
    },
    {
      key: "markdown",
      displayName: "synthetic-markdown.md",
      filePath: markdownPath,
      source: "Generated as UTF-8 Markdown with a unique marker in the file body.",
      validation: "Non-empty UTF-8 Markdown file.",
      prompt: "Read the unique marker in the attached Markdown file and return only that marker."
    },
    {
      key: "video",
      displayName: "synthetic-sequence.mp4",
      filePath: videoPath,
      source: "ffmpeg encoded an H.264 MP4. The marker appears one character at a time in changing video frames; the file has no audio.",
      validation: videoValidation,
      prompt: "Read the unique marker shown one character at a time in the attached video. Return the complete marker in order, and return only that marker."
    }
  ];

  for (const fixture of fixtures) {
    const fileInfo = await stat(fixture.filePath);
    if (!fileInfo.isFile() || fileInfo.size === 0) {
      throw new Error(`The synthetic ${fixture.key} fixture is empty or not a regular file.`);
    }
    if (fixture.prompt.includes(markers[fixture.key as keyof typeof markers]) ||
        fixture.displayName.includes(markers[fixture.key as keyof typeof markers])) {
      throw new Error(`The synthetic ${fixture.key} marker leaked into its prompt or name.`);
    }
    if (fixture.key === "docx" && path.extname(fixture.filePath) !== ".docx") {
      throw new Error("The DOCX fixture has an invalid extension.");
    }
  }
  return { markers, fixtures };
}

async function persistEvidence(filePath: string, evidence: unknown): Promise<void> {
  await writeFile(filePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

async function main(): Promise<void> {
  await mkdir(root, { recursive: true });
  try {
    await stat(oncePath);
    throw new Error("The one-shot probe lock already exists. No requests were sent.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const { markers, fixtures: generatedFixtures } = await createFixtures();
  const fixtures = generatedFixtures.filter(({ key }) => key === "docx" || (!docxBlobOnly && key === "video"));
  if (fixtures.length !== (docxBlobOnly ? 1 : 2)) throw new Error("The requested synthetic fixture set is incomplete.");
  const artifactEvidence = await Promise.all(fixtures.map(async (fixture) => ({
    key: fixture.key,
    displayName: fixture.displayName,
    source: fixture.source,
    validation: fixture.validation,
    file: await digest(fixture.filePath),
    sdkAttachment: docxBlobOnly ? {
      type: "blob" as const,
      data: (await readFile(fixture.filePath)).toString("base64"),
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      displayName: fixture.displayName
    } : {
      type: "file" as const,
      path: fixture.filePath,
      displayName: fixture.displayName
    },
    prompt: fixture.prompt,
    expectedAnswer: markers[fixture.key]
  })));

  const paths = runtimePaths(runtimeDirectory, runId);
  await mkdir(paths.clientWorkingDirectory, { recursive: true });
  await mkdir(paths.ghConfigDirectory, { recursive: true });
  if ((await readdir(paths.clientWorkingDirectory)).length || (await readdir(paths.ghConfigDirectory)).length) {
    await rm(paths.root, { recursive: true, force: true });
    throw new Error("The isolated Copilot runtime folders are not empty.");
  }

  const client = new CopilotClient(
    clientOptions(runtimeDirectory, process.env, runId)
  );
  const evidencePath = path.join(outputDirectory, "probe-evidence.json");
  const evidence: Record<string, unknown> = {
    runId,
    sdkVersion: "1.0.28",
    model,
    clientConfig: {
      mode: "copilot-cli",
      useLoggedInUser: true,
      logLevel: "none",
      modelListCalls: 0,
      modelSwitchCalls: 0,
      alternateModelsAllowed: false
    },
    authentication: { storedUserSignInRequested: true, status: "not-checked" },
    toolsDisabled,
    sdkRequestCount: { sendAndWaitCalls: 0, byType: {} as Record<string, number> },
    fixtures: artifactEvidence,
    results: []
  };
  let clientStarted = false;
  try {
    await client.start();
    clientStarted = true;
    const auth = await client.getAuthStatus();
    evidence.authentication = {
      storedUserSignInRequested: true,
      isAuthenticated: auth.isAuthenticated,
      authType: auth.authType
    };
    if (!auth.isAuthenticated || auth.authType !== "user") {
      await persistEvidence(evidencePath, evidence);
      throw new Error("The stored Copilot user sign-in was not available; no model requests were sent.");
    }
    const models = await client.listModels();
    (evidence.clientConfig as Record<string, unknown>).modelListCalls = 1;
    const selectedModel = models.find(({ id }) => id === model);
    evidence.selectedModel = selectedModel ?? null;
    if (!selectedModel || (selectedModel.policy && selectedModel.policy.state !== "enabled")) {
      throw new Error("gpt-6.1-sol is unavailable. No model requests were sent.");
    }

    await writeFile(oncePath, `${JSON.stringify({
      runId,
      startedAt: new Date().toISOString(),
      model,
      plannedSends: fixtures.map(({ key }) => key)
    }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await persistEvidence(evidencePath, evidence);

    const results: Array<Record<string, unknown>> = [];
    for (const fixture of fixtures) {
      const markerValue = markers[fixture.key as keyof typeof markers];
      const sessionDirectory = path.join(outputDirectory, "sessions", fixture.key);
      const configDirectory = path.join(outputDirectory, "session-config", fixture.key);
      await mkdir(sessionDirectory, { recursive: true });
      await mkdir(configDirectory, { recursive: true });

      const config = sessionOptions(
        model,
        sessionDirectory,
        configDirectory,
        "Read only the one attached synthetic artifact. Do not use tools or try to access other files. Return only the value requested by the user."
      );
      if (config.model !== model || config.allowedModels?.length !== 1 || config.allowedModels[0] !== model) {
        throw new Error("The session did not pin the requested model.");
      }

      const result: Record<string, unknown> = {
        key: fixture.key,
        model: config.model,
        allowedModels: config.allowedModels,
        sdkSendAndWaitCalls: 0,
        userMessageEvents: 0,
        sessionSetupEventTypes: [],
        toolEventTypes: [],
        transport: "not-sent",
        responseText: null,
        error: null,
        comprehension: "not-assessable"
      };
      result.sessionConfig = config;
      const attachment = artifactEvidence.find(({ key }) => key === fixture.key)!.sdkAttachment;
      result.request = { prompt: fixture.prompt, attachments: [attachment] };
      result.timeoutMs = timeoutMs;
      let session;
      try {
        session = await client.createSession(config);
      } catch (error) {
        result.transport = "session creation failed";
        result.error = errorText(error, [markerValue]);
        results.push(result);
        evidence.results = results;
        await persistEvidence(evidencePath, evidence);
        continue;
      }

      let userMessageEvents = 0;
      const sessionSetupEventTypes = new Set<string>();
      const toolEventTypes = new Set<string>();
      const unsubscribe = session.on((event) => {
        if (event.type === "user.message") {
          userMessageEvents += 1;
        }
        if (
          event.type === "session.mcp_servers_loaded" ||
          event.type === "session.mcp_server_tools_loaded" ||
          event.type === "session.tools_updated" ||
          event.type.startsWith("mcp.")
        ) {
          sessionSetupEventTypes.add(event.type);
        }
        if (
          event.type.startsWith("tool.") ||
          event.type.startsWith("external_tool.") ||
          event.type === "assistant.tool_call_delta" ||
          event.type === "assistant.server_tool_progress" ||
          event.type === "mcp_app.tool_call_complete" ||
          event.type === "permission.requested"
        ) {
          toolEventTypes.add(event.type);
        }
      });

      try {
        const requestCount = evidence.sdkRequestCount as { sendAndWaitCalls: number; byType: Record<string, number> };
        requestCount.sendAndWaitCalls += 1;
        requestCount.byType[fixture.key] = 1;
        result.sdkSendAndWaitCalls = 1;
        await persistEvidence(evidencePath, { ...evidence, results: [...results, result] });

        const response = await session.sendAndWait({
          prompt: fixture.prompt,
          attachments: [attachment]
        }, timeoutMs);
        const responseText = response?.data.content ?? null;
        result.rawResponse = response ?? null;
        result.retainedFileAfterSend = await digest(fixture.filePath);
        result.exactExpectedAnswer = markerValue;
        result.expectedAnswerMatches = responseText?.trim() === markerValue;
        result.transport = responseText === null ? "no assistant message returned" : "assistant response returned";
        result.responseText = responseText;
        result.userMessageEvents = userMessageEvents;
        result.sessionSetupEventTypes = [...sessionSetupEventTypes];
        result.toolEventTypes = [...toolEventTypes];
        result.comprehension = toolEventTypes.size > 0
          ? "not proven; tool-related event observed"
          : responseText === null
            ? "not-assessable"
            : responseText.trim() === markerValue
              ? "matched synthetic marker"
              : "did not match synthetic marker";
      } catch (error) {
        result.transport = "send failed";
        result.error = errorText(error, [markerValue]);
        result.userMessageEvents = userMessageEvents;
        result.sessionSetupEventTypes = [...sessionSetupEventTypes];
        result.toolEventTypes = [...toolEventTypes];
      } finally {
        unsubscribe();
        try {
          await session.disconnect();
        } catch (error) {
          result.sessionCleanupError = errorText(error, [markerValue]);
        }
      }
      results.push(result);
      evidence.results = results;
      await persistEvidence(evidencePath, evidence);
      await writeFile(oncePath, `${JSON.stringify({
        runId,
        startedAt: new Date().toISOString(),
        model,
        plannedSends: fixtures.map(({ key }) => key),
        completed: results.map(({ key }) => key)
      }, null, 2)}\n`, "utf8");
    }
  } finally {
    if (clientStarted) {
      try {
        const stopErrors = await client.stop();
        if (stopErrors.length) {
          evidence.clientCleanupErrors = stopErrors.map((error) => errorText(error, Object.values(markers)));
        }
      } catch (error) {
        evidence.clientCleanupError = errorText(error, Object.values(markers));
      }
    }
    evidence.evidencePath = evidencePath;
    await persistEvidence(evidencePath, evidence);
    await rm(paths.root, { recursive: true, force: true }).catch(() => undefined);
  }

  const results = evidence.results as Array<Record<string, unknown>>;
  console.log(JSON.stringify({
    model,
    evidencePath,
    sdkSendAndWaitCalls: (evidence.sdkRequestCount as { sendAndWaitCalls: number }).sendAndWaitCalls,
    results: results.map(({ key, transport, comprehension, sdkSendAndWaitCalls }) => ({
      type: key,
      sendAndWaitCalls: sdkSendAndWaitCalls,
      transport,
      comprehension
    }))
  }, null, 2));
}

main().catch((error: unknown) => {
  console.error(errorText(error));
  process.exitCode = 1;
});
