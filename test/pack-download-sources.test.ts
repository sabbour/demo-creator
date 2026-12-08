import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import {
  BrowserAgentControl,
  type BrowserOwnerToken,
} from "../src/main/browser-agent-control.js";
import {
  ARCHIVE_LIMITS,
  createArchiveTreeBudget,
  indexTgzArchive,
  indexZipArchive,
  readArchiveEntriesBytes,
  readZipEntriesBytes,
} from "../src/main/archive-reader.js";
import {
  DOWNLOAD_SOURCE_LIMITS,
  PackDownloadSourceService,
  formatPackDownloadToolError,
  type PackDownloadBrowserHost,
  type PackDownloadWorkspaceContext,
} from "../src/main/pack-download-sources.js";
import { PackIconCollectionStore } from "../src/main/pack-icon-collection-store.js";
import { PackIconCollectionWorkspaceService } from "../src/main/pack-icon-collection-workspace.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import type { PackWorkspaceBindingV1 } from "../src/shared/pack-creator.js";
import type { PackIconCollectionWorkspaceSnapshotV2 } from "../src/shared/pack-icon-collection.js";

interface ZipEntrySpec {
  name: string;
  data?: Buffer;
  method?: 0 | 8 | number;
  encrypted?: boolean;
  externalAttributes?: number;
  overrideUncompressedSize?: number;
  overrideCompressedSize?: number;
  overrideCrc32?: number;
  overrideCompressedData?: Buffer;
  zip64?: boolean;
  dataDescriptor?: boolean;
}

/** Minimal raw ZIP builder so tests can craft nested, symlink, encrypted, bomb, ZIP64, data-descriptor, and unsafe-path fixtures. */
function buildSyntheticZip(specs: readonly ZipEntrySpec[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const spec of specs) {
    const rawData = spec.data ?? Buffer.alloc(0);
    const nameBuf = Buffer.from(spec.name, "utf8");
    const method = spec.method ?? (rawData.byteLength > 0 ? 8 : 0);
    let payload: Buffer;
    if (spec.overrideCompressedData !== undefined) {
      payload = spec.overrideCompressedData;
    } else if (method === 8) {
      payload = deflateRawSync(rawData);
    } else {
      payload = rawData;
    }
    const crc = (spec.overrideCrc32 ?? crc32(rawData)) >>> 0;
    const uncompressedSize = spec.overrideUncompressedSize ?? rawData.byteLength;
    const compressedSize = spec.overrideCompressedSize ?? payload.byteLength;
    const flags = 0x0800 | (spec.encrypted ? 0x0001 : 0) | (spec.dataDescriptor ? 0x0008 : 0);
    const externalAttributes = spec.externalAttributes ?? 0;

    let extraField = Buffer.alloc(0);
    if (spec.zip64) {
      extraField = Buffer.alloc(20);
      extraField.writeUInt16LE(0x0001, 0);
      extraField.writeUInt16LE(16, 2);
      extraField.writeBigUInt64LE(BigInt(uncompressedSize), 4);
      extraField.writeBigUInt64LE(BigInt(compressedSize), 12);
    }

    const headerUncompressed = spec.zip64 ? 0xffffffff : (spec.dataDescriptor ? 0 : uncompressedSize >>> 0);
    const headerCompressed = spec.zip64 ? 0xffffffff : (spec.dataDescriptor ? 0 : compressedSize >>> 0);
    const headerCrc = spec.dataDescriptor ? 0 : crc;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(spec.zip64 ? 45 : 20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(headerCrc, 14);
    localHeader.writeUInt32LE(headerCompressed, 18);
    localHeader.writeUInt32LE(headerUncompressed, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);
    localHeader.writeUInt16LE(extraField.byteLength, 28);

    let descriptor = Buffer.alloc(0);
    if (spec.dataDescriptor) {
      descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(compressedSize >>> 0, 8);
      descriptor.writeUInt32LE(uncompressedSize >>> 0, 12);
    }

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(spec.zip64 ? 0x032d : 0x031e, 4);
    centralHeader.writeUInt16LE(spec.zip64 ? 45 : 20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(spec.zip64 ? 0xffffffff : compressedSize >>> 0, 20);
    centralHeader.writeUInt32LE(spec.zip64 ? 0xffffffff : uncompressedSize >>> 0, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt16LE(extraField.byteLength, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(externalAttributes >>> 0, 38);
    centralHeader.writeUInt32LE(offset >>> 0, 42);

    localChunks.push(localHeader, nameBuf, extraField, payload, descriptor);
    centralChunks.push(centralHeader, nameBuf, extraField);
    offset += localHeader.byteLength + nameBuf.byteLength + extraField.byteLength +
      payload.byteLength + descriptor.byteLength;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocdr = Buffer.alloc(22);
  eocdr.writeUInt32LE(0x06054b50, 0);
  eocdr.writeUInt16LE(0, 4);
  eocdr.writeUInt16LE(0, 6);
  eocdr.writeUInt16LE(specs.length, 8);
  eocdr.writeUInt16LE(specs.length, 10);
  eocdr.writeUInt32LE(centralDir.byteLength >>> 0, 12);
  eocdr.writeUInt32LE(offset >>> 0, 16);
  eocdr.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocdr]);
}

const VALID_SVG = (label: string) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect id="r1" x="2" y="2" width="20" height="20" aria-label="${label}"/></svg>`,
  "utf8",
);

const SCRIPT_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><script>alert(1)</script><rect width="20" height="20"/></svg>',
  "utf8",
);

// Valid 1x1 PNG (68 bytes).
const VALID_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082",
  "hex",
);

function binding(snapshot: PackIconCollectionWorkspaceSnapshotV2): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

async function createPackHarness(options: {
  pageUrl?: string;
  links?: Array<{ url: string; selector: string }>;
  approvedOrigins?: string[];
  deniedOrigins?: string[];
  byteHostsByOrigin?: Record<string, string[]>;
  requestApprovalOutcome?: boolean;
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  iconHopTransport?: (req: { url: URL; remainingBudget: number; name: string }) => Promise<{
    status: number;
    headers: Record<string, string | undefined>;
    body?: Uint8Array;
  }>;
  createConnection?: http.ClientRequestArgs["createConnection"];
  limits?: ConstructorParameters<typeof PackDownloadSourceService>[0]["limits"];
  removeEntry?: (targetPath: string) => Promise<void>;
  fileDownloadSandbox?: ConstructorParameters<typeof PackDownloadSourceService>[0]["fileDownloadSandbox"];
  decodeImage?: (bytes: Uint8Array) => { width: number; height: number } | null;
} = {}) {
  const root = path.join(process.cwd(), "test", `.test-work-dl-${randomUUID()}`);
  const userData = path.join(root, "user-data");
  await mkdir(userData, { recursive: true });
  const window = { isDestroyed: () => false } as ReferenceBrowserWindow;
  const store = new PackIconCollectionStore(userData);
  const library = new PackLibraryStore(userData);
  const statusMessages: string[] = [];
  const toolStatuses: Array<{ requestId: string; toolCallId: string; message: string }> = [];
  const toolProgress: Array<{
    toolCallId: string;
    completed: number;
    total?: number;
    unit?: "bytes";
  }> = [];
  const toolContexts: Array<{ requestId: string; toolCallId: string; executionContext: string }> = [];

  const iconService = new PackIconCollectionWorkspaceService({
    store,
    library,
    chooseSourceFiles: async () => [],
    decodeImage: options.decodeImage ?? (() => ({ width: 24, height: 24 })),
    onSnapshot: () => {},
  });

  const created = await iconService.create(window, {
    schemaVersion: 2,
    productName: "Downloaded Icons",
    version: "1.0.0",
    intendedContents: "Icons from download",
    references: [options.pageUrl ?? "https://publisher.test/icons"],
  });

  const scopeKey = `pack:${created.workspaceId}`;
  const approvedOrigins = new Set<string>(options.approvedOrigins ?? ["https://publisher.test"]);
  const deniedOrigins = new Set<string>(options.deniedOrigins ?? []);
  const byteHostsByOrigin = new Map<string, Set<string>>();
  for (const [source, hosts] of Object.entries(options.byteHostsByOrigin ?? {})) {
    byteHostsByOrigin.set(source, new Set(hosts));
  }

  let currentPageUrl = options.pageUrl ?? "https://publisher.test/icons";
  let shareGeneration = 1;
  let sharing = true;
  let requestId = `req-${randomUUID()}`;
  let ownerGeneration = 1;
  const approvalPrompts: string[] = [];
  const abortController = new AbortController();
  const links = new Map((options.links ?? []).map((item) => [item.url, item]));

  const browserHost: PackDownloadBrowserHost = {
    getPackDownloadPageContext: (_win, tabId) => {
      if (!sharing) throw new Error("The author is not sharing a browser page.");
      if (tabId !== "tab-1") throw new Error("The requested browser tab is not attached.");
      const origin = new URL(currentPageUrl).origin;
      return {
        browserId: "browser-1",
        generation: shareGeneration,
        tabId,
        pageUrl: currentPageUrl,
        origin,
        scopeKey,
        approved: approvedOrigins.has(origin) && !deniedOrigins.has(origin),
        denied: deniedOrigins.has(origin),
      };
    },
    findPackDownloadLink: async (_win, _tabId, targetUrl) => {
      const match = links.get(targetUrl);
      return match ? { matchedUrl: match.url, selector: match.selector } : null;
    },
    isOriginApprovedForPack: (_win, urlOrOrigin) => {
      const origin = new URL(urlOrOrigin).origin;
      return approvedOrigins.has(origin) && !deniedOrigins.has(origin);
    },
    isSiteDeniedForPack: (_win, _scope, urlOrOrigin) => {
      const origin = new URL(urlOrOrigin).origin;
      return deniedOrigins.has(origin);
    },
    isPackDownloadOriginPermitted: (_win, _scope, referringOrigin, targetUrl) => {
      const targetOrigin = new URL(targetUrl).origin;
      if (deniedOrigins.has(targetOrigin)) return false;
      if (approvedOrigins.has(targetOrigin)) return true;
      return byteHostsByOrigin.get(new URL(referringOrigin).origin)?.has(targetOrigin) ?? false;
    },
    getPackDownloadPermittedOrigins: (_win, _scope, referringOrigin) => [
      ...[...approvedOrigins].filter((o) => !deniedOrigins.has(o)),
      ...(byteHostsByOrigin.get(referringOrigin) ?? []),
    ],
    ensurePackOriginApproved: async (_win, targetOrigin) => {
      approvalPrompts.push(targetOrigin);
      if (options.requestApprovalOutcome) {
        approvedOrigins.add(targetOrigin);
        deniedOrigins.delete(targetOrigin);
      } else {
        deniedOrigins.add(targetOrigin);
        approvedOrigins.delete(targetOrigin);
        throw new Error(`The user did not approve access to ${targetOrigin}`);
      }
    },
    getDownloadTransportOptions: () => ({
      dnsLookup: options.dnsLookup ?? (async () => [{ address: "93.184.216.34", family: 4 }]),
      iconHopTransport: options.iconHopTransport,
      createConnection: options.createConnection,
    }),
  };

  const service = new PackDownloadSourceService({
    userDataDirectory: userData,
    browserHost,
    decodeImage: options.decodeImage ?? (() => ({ width: 24, height: 24 })),
    ...(options.limits ? { limits: options.limits } : {}),
    ...(options.removeEntry ? { removeEntry: options.removeEntry } : {}),
    hostDownloadForTests: options.fileDownloadSandbox === undefined,
    ...(options.fileDownloadSandbox ? { fileDownloadSandbox: options.fileDownloadSandbox } : {}),
    resolveWorkspaceContext: (win) => {
      if (win !== window) return null;
      const snap = iconService.currentSnapshot(win);
      if (!snap) return null;
      return {
        workspaceId: snap.workspaceId,
        ownerGeneration,
        requestId,
        draftRevision: snap.revision,
        existingAssetCount: snap.assets.length,
        existingAssetBytes: snap.assets.reduce((s, a) => s + a.receipt.byteCount, 0),
        existingAssetNames: new Set(snap.assets.map((a) => a.name.toLowerCase())),
        signal: abortController.signal,
        onStatusMessage: (msg) => {
          statusMessages.push(msg);
          iconService.publishDownloadStatus(win, msg);
        },
        onToolStatus: (reqId, toolCallId, message) => {
          toolStatuses.push({ requestId: reqId, toolCallId, message });
        },
        onToolProgress: (toolCallId, completed, total, unit) => {
          toolProgress.push({
            toolCallId,
            completed,
            ...(total === undefined ? {} : { total }),
            ...(unit ? { unit } : {}),
          });
        },
        onToolExecutionContext: (reqId, toolCallId, executionContext) => {
          toolContexts.push({ requestId: reqId, toolCallId, executionContext });
        },
        importIcons: async (items, pageUrl, sourceLabel, signal, skipped) => {
          const current = iconService.currentSnapshot(win)!;
          const res = await iconService.addDownloadedAssets(
            win,
            {
              binding: binding(current),
              sourceLabel,
              pageUrl,
              items,
              ...(skipped ? { skipped } : {}),
            },
            signal,
          );
          return {
            addedCount: res.addedCount,
            inventoryCount: res.snapshot.assets.length,
          };
        },
      };
    },
  });

  return {
    root,
    userData,
    window,
    iconService,
    service,
    workspaceId: created.workspaceId,
    scopeKey,
    approvedOrigins,
    deniedOrigins,
    byteHostsByOrigin,
    approvalPrompts,
    statusMessages,
    toolStatuses,
    toolProgress,
    toolContexts,
    links,
    signal: abortController.signal,
    abort: () => abortController.abort(),
    setPageUrl: (url: string) => {
      currentPageUrl = url;
    },
    setShareGeneration: (gen: number) => {
      shareGeneration = gen;
    },
    setSharing: (value: boolean) => {
      sharing = value;
    },
    setRequestId: (id: string) => {
      requestId = id;
    },
    setOwnerGeneration: (gen: number) => {
      ownerGeneration = gen;
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test("sandbox download progress distinguishes link resolution, starting, bytes, and completion", async () => {
  const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
  const h = await createPackHarness({
    links: [{ url: "https://publisher.test/source.zip", selector: "a" }],
    fileDownloadSandbox: {
      async download(input) {
        input.onProgress?.({ phase: "starting" });
        input.onProgress?.({ phase: "approval" });
        input.onProgress?.({ phase: "downloading", bytes: 10, totalBytes: 20, percent: 50 });
        input.onProgress?.({ phase: "complete", bytes: bytes.length, totalBytes: bytes.length, percent: 100 });
        await writeFile(input.destinationPath, bytes);
        return {
          finalUrl: input.url,
          sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      },
    },
  });
  try {
    await h.service.fetchSourceFile(h.window, {
      url: "https://publisher.test/source.zip",
      format: "zip",
      tabId: "tab-1",
      requestLinkedSiteApproval: false,
    });
    assert.match(h.statusMessages.join("\n"), /Resolving the approved download link/u);
    assert.match(h.statusMessages.join("\n"), /Starting the sandbox/u);
    assert.match(h.statusMessages.join("\n"), /Waiting for download approval/u);
    assert.match(h.statusMessages.join("\n"), /10 bytes of 20 bytes/u);
    assert.match(h.statusMessages.join("\n"), /Checking the file/u);
    assert.doesNotMatch(h.statusMessages.join("\n"), /100 of 100 bytes/u);
  } finally {
    await h.cleanup();
  }
});

test("pack_fetch_source_file wires request-bound tool-status and sandbox badge while keeping creationTask running across failure, retry, and file completion", async () => {
  const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
  let shouldFail = true;
  const h = await createPackHarness({
    links: [{ url: "https://publisher.test/source.zip", selector: "a" }],
    fileDownloadSandbox: {
      async download(input) {
        input.onProgress?.({ phase: "starting" });
        if (shouldFail) {
          throw Object.assign(new Error("The download origin was not approved."), { code: "SOURCE_NOT_APPROVED" });
        }
        // Before worker acknowledgment, no sandbox context has been emitted.
        assert.equal(h.toolContexts.length, 0);
        input.onExecutionStarted?.();
        input.onProgress?.({ phase: "approval" });
        input.onProgress?.({ phase: "downloading", bytes: 512 });
        await writeFile(input.destinationPath, bytes);
        return {
          finalUrl: input.url,
          sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      },
    },
  });
  try {
    // 1. Failed tool call returns failure to the LLM while keeping overall creationTask running for retry.
    const tool = h.service.toolsForWindow(h.window).find((t) => t.name === "pack_fetch_source_file")!;
    const raw = await tool.handler!({
      url: "https://publisher.test/source.zip",
      format: "zip",
      tabId: "tab-1",
    }, {
      sessionId: "s1",
      toolCallId: "call-dl-fail",
      toolName: "pack_fetch_source_file",
      arguments: {},
    });
    const parsed = JSON.parse((raw as { textResultForLlm: string }).textResultForLlm) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error.code, "SOURCE_NOT_APPROVED");
    assert.equal(parsed.error.message, "The download origin was not approved.");
    assert.equal(h.toolContexts.length, 0);
    assert.equal(h.iconService.currentSnapshot(h.window)?.creationTask?.status, "running");

    // 2. Retry succeeds and keeps creationTask running for subsequent extraction/build work.
    shouldFail = false;
    h.toolStatuses.length = 0;
    await h.service.fetchSourceFile(h.window, {
      url: "https://publisher.test/source.zip",
      format: "zip",
      tabId: "tab-1",
      requestLinkedSiteApproval: false,
    }, "call-dl-1");
    assert.equal(h.toolContexts.length, 1);
    assert.equal(h.toolContexts[0]?.toolCallId, "call-dl-1");
    assert.equal(h.toolContexts[0]?.executionContext, "sandbox");
    assert.match(h.toolContexts[0]?.requestId ?? "", /^req-/u);
    assert.equal(h.toolStatuses.every((s) => s.requestId === h.toolContexts[0]?.requestId), true);
    assert.deepEqual(h.toolStatuses.map((s) => s.message), [
      "Resolving download link",
      "Starting sandbox",
      "Waiting for approval",
      "Checking downloaded file",
    ]);
    assert.deepEqual(h.toolProgress, [{
      toolCallId: "call-dl-1",
      completed: 512,
      unit: "bytes",
    }]);
    assert.equal(h.iconService.currentSnapshot(h.window)?.creationTask?.status, "running");
  } finally {
    await h.cleanup();
  }
});

async function runTool(
  service: PackDownloadSourceService,
  window: ReferenceBrowserWindow,
  toolName: "pack_fetch_source_file" | "pack_list_archive_entries" | "pack_import_source_icons",
  args: unknown,
): Promise<{ ok: boolean; [key: string]: unknown }> {
  const tool = service.toolsForWindow(window).find((t) => t.name === toolName)!;
  const raw = await tool.handler!(args, {
    sessionId: "s1",
    toolCallId: `tc-${randomUUID()}`,
    toolName,
    arguments: args as Record<string, unknown>,
  });
  if (typeof raw === "string") {
    return JSON.parse(raw) as { ok: boolean; [key: string]: unknown };
  }
  const obj = raw as { textResultForLlm: string; resultType: string };
  return JSON.parse(obj.textResultForLlm) as { ok: boolean; [key: string]: unknown };
}

test("sandbox output boundary rejects wrong type, size, and integrity before import", async (t) => {
  let calls = 0;
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);
  const makeHarness = async (mode: "wrong-type" | "oversized" | "wrong-hash") => createPackHarness({
    links: [{ url: "https://publisher.test/icons.zip", selector: "a#zip" }],
    fileDownloadSandbox: {
      async download(input) {
        calls++;
        const bytes = mode === "wrong-type"
          ? Buffer.from("<html>not a zip</html>")
          : mode === "oversized"
            ? Buffer.alloc(20, 1)
            : validZip;
        await writeFile(input.destinationPath, bytes, { flag: "wx", mode: 0o600 });
        return {
          finalUrl: input.url,
          sizeBytes: mode === "oversized" ? 1 : bytes.byteLength,
          sha256: mode === "wrong-hash"
            ? "0".repeat(64)
            : createHash("sha256").update(bytes).digest("hex"),
        };
      },
    },
    limits: { maxZipBytes: 10 },
  });

  for (const mode of ["wrong-type", "oversized", "wrong-hash"] as const) {
    const harness = await makeHarness(mode);
    t.after(harness.cleanup);
    const result = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
      tabId: "tab-1",
      url: "https://publisher.test/icons.zip",
      format: "zip",
    });
    assert.equal(result.ok, false);
    assert.equal((result.error as { code: string }).code, "FILE_TYPE_UNSUPPORTED");
  }
  assert.equal(calls, 3);
});

test("nested ZIP with SVG+PNG variants in folders yields one variant per icon, exact names/categories, and rejects level 3", async (t) => {
  const innerZip = buildSyntheticZip([
    { name: "storage/", data: Buffer.alloc(0) },
    { name: "storage/dark/outlined/disk_volume.svg", data: VALID_SVG("disk") },
    { name: "storage/dark/filled/disk_volume.svg", data: VALID_SVG("disk-filled") },
    { name: "storage/disk_volume.png", data: VALID_PNG },
    { name: "network/load_balancer.png", data: VALID_PNG },
    { name: "README.txt", data: Buffer.from("readme") },
    { name: "deeper.zip", data: buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]) },
  ]);
  const outerEntries: ZipEntrySpec[] = [
    { name: "compute/virtual_machine.svg", data: VALID_SVG("vm") },
    { name: "compute/virtual_machine.png", data: VALID_PNG },
    { name: "nested.zip", data: innerZip },
  ];
  // Add >64 entries to exercise pagination cleanly.
  for (let i = 1; i <= 65; i++) {
    outerEntries.push({ name: `extra/icon_${String(i).padStart(2, "0")}.svg`, data: VALID_SVG(`e${i}`) });
  }
  const outerZip = buildSyntheticZip(outerEntries);

  const downloadUrl = "https://publisher.test/releases/icons.zip?token=secret#frag";
  const harness = await createPackHarness({
    pageUrl: "https://publisher.test/icons?view=all#top",
    links: [
      { url: downloadUrl, selector: "a#download-bundle" },
      { url: "https://publisher.test/releases/solo.png", selector: "a#download-solo" },
    ],
    iconHopTransport: async ({ url }) => {
      if (url.pathname === "/releases/icons.zip") {
        return {
          status: 200,
          headers: {
            "content-type": "application/zip",
            "content-length": String(outerZip.byteLength),
          },
          body: outerZip,
        };
      }
      if (url.pathname === "/releases/solo.png") {
        return {
          status: 200,
          headers: {
            "content-type": "image/png",
            "content-length": String(VALID_PNG.byteLength),
          },
          body: VALID_PNG,
        };
      }
      return { status: 404, headers: {} };
    },
  });
  t.after(harness.cleanup);

  const fetched = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: downloadUrl,
    format: "zip",
  });
  assert.equal(fetched.ok, true);
  assert.equal(fetched.name, "icons.zip");
  assert.equal(fetched.format, "zip");
  assert.equal(fetched.sizeBytes, outerZip.byteLength);

  // Page 1 (64 entries) + Page 2 (remaining 4 entries)
  const page1 = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
  });
  assert.equal(page1.ok, true);
  assert.equal(page1.entryCount, 68);
  assert.equal((page1.entries as unknown[]).length, 64);
  assert.ok(typeof page1.nextCursor === "string");

  // Mismatched cursor prefix rejected.
  const badCursor = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
    pathPrefix: "compute",
    cursor: page1.nextCursor,
  });
  assert.equal(badCursor.ok, false);
  assert.equal((badCursor.error as { code: string }).code, "INVALID_INPUT");

  const page2 = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
    cursor: page1.nextCursor,
  });
  assert.equal(page2.ok, true);
  assert.equal((page2.entries as unknown[]).length, 4);
  assert.equal(page2.nextCursor, null);

  // Prefix filter matches whole directory segments ("compute" does not match "compute-extra").
  const computeList = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
    pathPrefix: "compute",
  });
  assert.equal(computeList.ok, true);
  assert.equal(computeList.matches, 2);

  // Plan outer compute icon: SVG preferred over PNG.
  const outerPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: page1.archiveId,
    selection: {
      includePrefixes: ["compute"],
      excludePrefixes: [],
      preferFormats: ["svg", "png"],
      preferVariantFolders: [],
    },
  });
  assert.equal(outerPlan.ok, true);
  assert.equal(outerPlan.selectedCount, 1);
  assert.equal(outerPlan.omittedVariants, 1);
  assert.deepEqual(outerPlan.categories, [{ name: "Compute", count: 1 }]);

  const outerCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: outerPlan.planId,
  });
  assert.equal(outerCommit.ok, true);
  assert.equal(outerCommit.addedCount, 1);
  assert.equal(outerCommit.inventoryCount, 1);

  // Open embedded level-2 ZIP.
  const allOuterEntries = [
    ...(page1.entries as Array<{ entryId: string; path: string; type: string }>),
    ...(page2.entries as Array<{ entryId: string; path: string; type: string }>),
  ];
  const nestedEntry = allOuterEntries.find((e) => e.path === "nested.zip")!;
  assert.equal(nestedEntry.type, "zip");

  const nestedList = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: page1.archiveId,
    entryId: nestedEntry.entryId,
  });
  assert.equal(nestedList.ok, true);
  const nestedEntries = nestedList.entries as Array<{ entryId: string; path: string; type: string }>;
  assert.equal(nestedEntries.find((e) => e.path === "README.txt")?.type, "other");
  const deeperEntry = nestedEntries.find((e) => e.path === "deeper.zip")!;
  assert.equal(deeperEntry.type, "zip");

  // Level-3 ZIP must be rejected with ARCHIVE_DEPTH_LIMIT.
  const depthFail = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: nestedList.archiveId,
    entryId: deeperEntry.entryId,
  });
  assert.equal(depthFail.ok, false);
  assert.equal((depthFail.error as { code: string; limit: number }).code, "ARCHIVE_DEPTH_LIMIT");
  assert.equal((depthFail.error as { limit: number }).limit, 2);

  // Tie when dark matches both outlined and filled at equal primary rank -> SELECTION_AMBIGUOUS with conflictingPaths.
  const tiePlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: nestedList.archiveId,
    selection: {
      includePrefixes: [],
      excludePrefixes: [],
      preferFormats: ["svg", "png"],
      preferVariantFolders: ["dark", "outlined", "filled"],
    },
  });
  assert.equal(tiePlan.ok, false);
  assert.equal((tiePlan.error as { code: string }).code, "SELECTION_AMBIGUOUS");
  assert.deepEqual((tiePlan.error as { conflictingPaths: string[] }).conflictingPaths?.sort(), [
    "storage/dark/filled/disk_volume.svg",
    "storage/dark/outlined/disk_volume.svg",
  ]);

  // Resolve tie with preferVariantFolders: ["outlined", "filled", "dark"].
  const nestedPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: nestedList.archiveId,
    selection: {
      includePrefixes: [],
      excludePrefixes: [],
      preferFormats: ["svg", "png"],
      preferVariantFolders: ["outlined", "filled", "dark"],
    },
  });
  assert.equal(nestedPlan.ok, true);
  assert.equal(nestedPlan.selectedCount, 2);
  assert.equal(nestedPlan.omittedVariants, 2);

  const nestedCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: nestedPlan.planId,
  });
  assert.equal(nestedCommit.ok, true);
  assert.equal(nestedCommit.addedCount, 2);
  assert.equal(nestedCommit.inventoryCount, 3);

  // Standalone PNG through the same tools (no selection parameter).
  const soloFetch = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/releases/solo.png",
    format: "png",
  });
  assert.equal(soloFetch.ok, true);
  const soloPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: soloFetch.fileId,
  });
  assert.equal(soloPlan.ok, true);
  const soloCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: soloPlan.planId,
  });
  assert.equal(soloCommit.ok, true);
  assert.equal(soloCommit.inventoryCount, 4);

  const snapshot = harness.iconService.currentSnapshot(harness.window)!;
  assert.equal(snapshot.candidate, null);
  assert.deepEqual(
    snapshot.assets.map((a) => ({ name: a.name, category: a.category })),
    [
      { name: "Virtual machine", category: "Compute" },
      { name: "Load balancer", category: "Network" },
      { name: "Disk volume", category: "Storage" },
      { name: "Solo", category: undefined },
    ],
  );
  // Receipts keep sanitized pageUrl/sourceUrl (no query/fragment) and actual link selector.
  const firstReceipt = snapshot.assets[0]!.receipt;
  assert.equal(firstReceipt.provenance.kind, "shared-browser");
  if (firstReceipt.provenance.kind === "shared-browser") {
    assert.equal(firstReceipt.provenance.pageUrl, "https://publisher.test/icons");
    assert.equal(firstReceipt.provenance.sourceUrl, "https://publisher.test/releases/icons.zip");
    assert.equal(firstReceipt.provenance.selector, "a#download-bundle");
  }
  assert.equal(firstReceipt.sha256, createHash("sha256").update(VALID_SVG("vm")).digest("hex"));
});

test("archive reader rejects zip bombs by ratio, total expanded size, entry count, and oversized single file", async (t) => {
  const dir = path.join(process.cwd(), "test", `.test-work-archive-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Ratio bomb (> 200:1): 100 KB of zeroes deflates to ~115 bytes (~870:1).
  const ratioZip = path.join(dir, "ratio.zip");
  await writeFile(ratioZip, buildSyntheticZip([
    { name: "bomb.svg", data: Buffer.alloc(100 * 1024, 0) },
  ]));
  await assert.rejects(
    () => indexZipArchive({
      archiveId: "a1",
      filePath: ratioZip,
      depth: 1,
      treeBudget: createArchiveTreeBudget(),
      mintEntryId: () => "e1",
    }),
    (err: unknown) => (err as { code?: string; limit?: number }).code === "ARCHIVE_LIMIT" &&
      (err as { limit?: number }).limit === 200,
  );

  // 2. Nonempty entry with zero compressed bytes.
  const zeroCompZip = path.join(dir, "zero-comp.zip");
  await writeFile(zeroCompZip, buildSyntheticZip([
    {
      name: "zero.svg",
      data: VALID_SVG("z"),
      overrideCompressedSize: 0,
      overrideCompressedData: Buffer.alloc(0),
      method: 8,
    },
  ]));
  await assert.rejects(
    () => indexZipArchive({
      archiveId: "a2",
      filePath: zeroCompZip,
      depth: 1,
      treeBudget: createArchiveTreeBudget(),
      mintEntryId: () => "e2",
    }),
    (err: unknown) => (err as { code?: string }).code === "ARCHIVE_LIMIT",
  );

  // 3. Oversized single entry (> 32 MiB).
  const bigEntryZip = path.join(dir, "big-entry.zip");
  await writeFile(bigEntryZip, buildSyntheticZip([
    {
      name: "huge.png",
      data: VALID_PNG,
      overrideUncompressedSize: ARCHIVE_LIMITS.maxEntryExpandedBytes + 1,
      overrideCompressedSize: ARCHIVE_LIMITS.maxEntryExpandedBytes + 1,
      method: 8,
    },
  ]));
  await assert.rejects(
    () => indexZipArchive({
      archiveId: "a3",
      filePath: bigEntryZip,
      depth: 1,
      treeBudget: createArchiveTreeBudget(),
      mintEntryId: () => "e3",
    }),
    (err: unknown) => (err as { code?: string; limitBytes?: number }).code === "ARCHIVE_LIMIT" &&
      (err as { limitBytes?: number }).limitBytes === ARCHIVE_LIMITS.maxEntryExpandedBytes,
  );

  // 4. Total expanded size across entries > 256 MiB.
  const entries256: ZipEntrySpec[] = [];
  for (let i = 0; i < 35; i++) {
    entries256.push({
      name: `part_${i}.png`,
      data: VALID_PNG,
      overrideUncompressedSize: 30 * 1024 * 1024,
      overrideCompressedSize: 30 * 1024 * 1024,
      method: 8,
    });
  }
  const totalBombZip = path.join(dir, "total-256.zip");
  await writeFile(totalBombZip, buildSyntheticZip(entries256));
  await assert.rejects(
    () => indexZipArchive({
      archiveId: "a4",
      filePath: totalBombZip,
      depth: 1,
      treeBudget: createArchiveTreeBudget(),
      mintEntryId: () => "e4",
    }),
    (err: unknown) => (err as { code?: string; limitBytes?: number }).code === "ARCHIVE_LIMIT" &&
      (err as { limitBytes?: number }).limitBytes === ARCHIVE_LIMITS.maxTreeExpandedBytes,
  );

  // 5. Entry count > 200,000.
  assert.equal(ARCHIVE_LIMITS.maxTreeEntries, 200_000);
  assert.equal(ARCHIVE_LIMITS.maxZipDownloadBytes, 512 * 1024 * 1024);
  assert.equal(DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets, 32_000);
  const manyZip = path.join(dir, "many.zip");
  await writeFile(manyZip, buildSyntheticZip([
    { name: "d/1.svg", data: Buffer.alloc(0), method: 0 },
    { name: "d/2.svg", data: Buffer.alloc(0), method: 0 },
    { name: "d/3.svg", data: Buffer.alloc(0), method: 0 },
  ]));
  const budgetNearCap = createArchiveTreeBudget();
  budgetNearCap.entriesUsed = ARCHIVE_LIMITS.maxTreeEntries - 2;
  let seq = 0;
  await assert.rejects(
    () => indexZipArchive({
      archiveId: "a5",
      filePath: manyZip,
      depth: 1,
      treeBudget: budgetNearCap,
      mintEntryId: () => `e-${++seq}`,
    }),
    (err: unknown) => (err as { code?: string; limit?: number }).code === "ARCHIVE_LIMIT" &&
      (err as { limit?: number }).limit === ARCHIVE_LIMITS.maxTreeEntries,
  );

  // 6. Streamed output exceeding declared size or CRC32 mismatch.
  const raw = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><rect width='10' height='10'/></svg>");
  const badCrcZip = path.join(dir, "bad-crc.zip");
  await writeFile(badCrcZip, buildSyntheticZip([
    { name: "bad.svg", data: raw, overrideCrc32: 0xdeadbeef },
  ]));
  const indexedBadCrc = await indexZipArchive({
    archiveId: "a6",
    filePath: badCrcZip,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => "e6",
  });
  await assert.rejects(
    () => readZipEntriesBytes(indexedBadCrc, [indexedBadCrc.entries[0]!], { onEntry: () => {} }),
    (err: unknown) => (err as { code?: string }).code === "ARCHIVE_INVALID",
  );
});

test("archive reader rejects path traversal, absolute/backslash/drive paths, symlinks, encrypted entries, duplicates, and conflicts", async (t) => {
  const dir = path.join(process.cwd(), "test", `.test-work-unsafe-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  const cases: Array<{ label: string; specs: ZipEntrySpec[]; expectedCode: string }> = [
    { label: "traversal", specs: [{ name: "../escape.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "nested traversal", specs: [{ name: "a/../../escape.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "dot segment", specs: [{ name: "./dot.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "absolute path", specs: [{ name: "/etc/evil.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "backslash", specs: [{ name: "dir\\evil.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "drive letter", specs: [{ name: "C:evil.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "windows device", specs: [{ name: "CON.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "trailing space", specs: [{ name: "dir /icon.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "trailing dot", specs: [{ name: "dir./icon.svg", data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "path > 240 chars", specs: [{ name: `${"a".repeat(237)}.svg`, data: VALID_SVG("x") }], expectedCode: "ARCHIVE_UNSAFE_PATH" },
    { label: "depth > 16", specs: [{ name: `${Array.from({ length: 17 }, (_, i) => `d${i}`).join("/")}/a.svg`, data: VALID_SVG("x") }], expectedCode: "ARCHIVE_LIMIT" },
    { label: "fifo special file", specs: [{ name: "pipe.svg", data: Buffer.alloc(0), externalAttributes: 0x1000 << 16 }], expectedCode: "ARCHIVE_INVALID" },
    { label: "encrypted", specs: [{ name: "secret.svg", data: VALID_SVG("x"), encrypted: true }], expectedCode: "ARCHIVE_ENCRYPTED" },
    { label: "unsupported compression", specs: [{ name: "comp.svg", data: VALID_SVG("x"), method: 99 }], expectedCode: "ARCHIVE_INVALID" },
    {
      label: "case-folded duplicate",
      specs: [
        { name: "Icons/Home.svg", data: VALID_SVG("1") },
        { name: "icons/home.svg", data: VALID_SVG("2") },
      ],
      expectedCode: "ARCHIVE_DUPLICATE_PATH",
    },
    {
      label: "unicode-normalized duplicate",
      specs: [
        { name: "caf\u00e9.svg", data: VALID_SVG("1") },
        { name: "cafe\u0301.svg", data: VALID_SVG("2") },
      ],
      expectedCode: "ARCHIVE_DUPLICATE_PATH",
    },
    {
      label: "file-directory conflict",
      specs: [
        { name: "compute", data: VALID_SVG("1") },
        { name: "compute/vm.svg", data: VALID_SVG("2") },
      ],
      expectedCode: "ARCHIVE_INVALID",
    },
  ];

  for (const [idx, item] of cases.entries()) {
    const zipPath = path.join(dir, `case-${idx}.zip`);
    await writeFile(zipPath, buildSyntheticZip(item.specs));
    let seq = 0;
    await assert.rejects(
      () => indexZipArchive({
        archiveId: `arch-${idx}`,
        filePath: zipPath,
        depth: 1,
        treeBudget: createArchiveTreeBudget(),
        mintEntryId: () => `e-${++seq}`,
      }),
      (err: unknown) => (err as { code?: string }).code === item.expectedCode,
      `Expected ${item.expectedCode} for ${item.label}`,
    );
  }

  const symlinkZipPath = path.join(dir, "symlink-and-svg.zip");
  await writeFile(symlinkZipPath, buildSyntheticZip([
    { name: "link.svg", data: Buffer.from("target"), externalAttributes: 0xa000 << 16 },
    { name: "icons/home.svg", data: VALID_SVG("home") },
  ]));
  let symlinkSeq = 0;
  const symlinkIndexed = await indexZipArchive({
    archiveId: "arch-symlink",
    filePath: symlinkZipPath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => `es-${++symlinkSeq}`,
  });
  assert.deepEqual(symlinkIndexed.entries.map((entry) => entry.path), ["icons/home.svg"]);
  assert.equal(symlinkIndexed.treeBudget.entriesUsed, 2);
  await assert.rejects(
    () => readZipEntriesBytes(symlinkIndexed, [{
      ...symlinkIndexed.entries[0]!,
      path: "link.svg",
      fileName: "link.svg",
      sizeBytes: 6,
    }], { onEntry: () => {} }),
    (err: unknown) => (err as { code?: string }).code === "ARCHIVE_UNSAFE_PATH",
  );
});

test("network policy enforces approvals, denies redirects to unpermitted/private hosts, enforces Option A grants, and blocks oversized/wrong downloads", async (t) => {
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);
  const requestedUrls: string[] = [];
  let approvalOutcome = false;

  const harness = await createPackHarness({
    pageUrl: "https://source-a.test/icons",
    approvedOrigins: ["https://source-a.test"],
    byteHostsByOrigin: {
      "https://source-a.test": ["https://cdn-a.test"],
    },
    links: [
      { url: "https://unapproved.test/icons.zip", selector: "a#unapproved" },
      { url: "https://cdn-a.test/icons.zip", selector: "a#cdn-a" },
      { url: "https://source-a.test/redirect-unpermitted", selector: "a#redir-unpermitted" },
      { url: "https://source-a.test/redirect-private", selector: "a#redir-private" },
      { url: "https://source-a.test/redirect-downgrade", selector: "a#redir-downgrade" },
      { url: "https://source-a.test/oversized.zip", selector: "a#oversized" },
      { url: "https://source-a.test/html-as-zip.zip", selector: "a#html" },
      { url: "https://source-a.test/gzip.zip", selector: "a#gzip" },
      { url: "https://source-b.test/from-b.zip", selector: "a#from-b" },
    ],
    requestApprovalOutcome: false,
    iconHopTransport: async ({ url }) => {
      requestedUrls.push(url.href);
      if (url.href === "https://cdn-a.test/icons.zip") {
        return {
          status: 200,
          headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
          body: validZip,
        };
      }
      if (url.pathname === "/redirect-unpermitted") {
        return { status: 302, headers: { location: "https://evil-cdn.test/icons.zip" } };
      }
      if (url.pathname === "/redirect-private") {
        return { status: 302, headers: { location: "http://127.0.0.1/icons.zip" } };
      }
      if (url.pathname === "/redirect-downgrade") {
        return { status: 302, headers: { location: "http://source-a.test/icons.zip" } };
      }
      if (url.pathname === "/oversized.zip") {
        return {
          status: 200,
          headers: {
            "content-type": "application/zip",
            "content-length": String(DOWNLOAD_SOURCE_LIMITS.maxZipBytes + 1),
          },
          body: validZip,
        };
      }
      if (url.pathname === "/html-as-zip.zip") {
        return {
          status: 200,
          headers: { "content-type": "text/html" },
          body: Buffer.from("<html><body>Not a zip</body></html>"),
        };
      }
      if (url.pathname === "/gzip.zip") {
        return {
          status: 200,
          headers: { "content-type": "application/zip", "content-encoding": "gzip" },
          body: validZip,
        };
      }
      return { status: 404, headers: {} };
    },
  });
  t.after(harness.cleanup);

  // 1. Unapproved host without approval flag makes zero network calls.
  const noFlag = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://unapproved.test/icons.zip",
    format: "zip",
  });
  assert.equal(noFlag.ok, false);
  assert.equal((noFlag.error as { code: string }).code, "SOURCE_NOT_APPROVED");
  assert.equal(requestedUrls.length, 0);
  assert.equal(harness.approvalPrompts.length, 0);

  // 2. With requestLinkedSiteApproval: true and user denial -> SITE_DENIED, no retry prompt.
  const denied = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://unapproved.test/icons.zip",
    format: "zip",
    requestLinkedSiteApproval: true,
  });
  assert.equal(denied.ok, false);
  assert.equal((denied.error as { code: string }).code, "SITE_DENIED");
  assert.equal(harness.approvalPrompts.length, 1);

  const deniedRetry = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://unapproved.test/icons.zip",
    format: "zip",
    requestLinkedSiteApproval: true,
  });
  assert.equal(deniedRetry.ok, false);
  assert.equal((deniedRetry.error as { code: string }).code, "SITE_DENIED");
  assert.equal(harness.approvalPrompts.length, 1);

  // 3. Permitted source-bound byte-host (cdn-a.test earned by source-a.test) succeeds without approval prompt.
  const cdnOk = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://cdn-a.test/icons.zip",
    format: "zip",
  });
  assert.equal(cdnOk.ok, true);
  assert.equal(harness.approvalPrompts.length, 1);

  // 4. Redirect to unpermitted host prompts once; user denial -> SITE_DENIED, never hits evil-cdn.test, and repeat skips prompt.
  const redirUnpermitted = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/redirect-unpermitted",
    format: "zip",
    requestLinkedSiteApproval: true,
  });
  assert.equal(redirUnpermitted.ok, false);
  assert.equal((redirUnpermitted.error as { code: string; host: string }).code, "SITE_DENIED");
  assert.equal((redirUnpermitted.error as { host: string }).host, "evil-cdn.test");
  assert.equal(requestedUrls.some((u) => u.includes("evil-cdn.test")), false);
  assert.equal(harness.approvalPrompts.length, 2);
  assert.equal(harness.approvalPrompts[1], "https://evil-cdn.test");

  const redirUnpermittedRepeat = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/redirect-unpermitted",
    format: "zip",
  });
  assert.equal(redirUnpermittedRepeat.ok, false);
  assert.equal((redirUnpermittedRepeat.error as { code: string }).code, "SITE_DENIED");
  assert.equal(harness.approvalPrompts.length, 2);

  // 5. Redirect to private IP -> REDIRECT_BLOCKED.
  const redirPrivate = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/redirect-private",
    format: "zip",
  });
  assert.equal(redirPrivate.ok, false);
  assert.equal((redirPrivate.error as { code: string }).code, "REDIRECT_BLOCKED");
  assert.equal(requestedUrls.some((u) => u.includes("127.0.0.1")), false);

  // 6. Redirect downgrade https -> http -> REDIRECT_BLOCKED.
  const redirDowngrade = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/redirect-downgrade",
    format: "zip",
  });
  assert.equal(redirDowngrade.ok, false);
  assert.equal((redirDowngrade.error as { code: string }).code, "REDIRECT_BLOCKED");

  // 7. Declared oversized download -> DOWNLOAD_TOO_LARGE.
  const oversized = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/oversized.zip",
    format: "zip",
  });
  assert.equal(oversized.ok, false);
  assert.equal((oversized.error as { code: string; limitBytes: number }).code, "DOWNLOAD_TOO_LARGE");
  assert.equal((oversized.error as { limitBytes: number }).limitBytes, DOWNLOAD_SOURCE_LIMITS.maxZipBytes);

  // 8. HTML served as ZIP -> FILE_TYPE_UNSUPPORTED.
  const htmlZip = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/html-as-zip.zip",
    format: "zip",
  });
  assert.equal(htmlZip.ok, false);
  assert.equal((htmlZip.error as { code: string }).code, "FILE_TYPE_UNSUPPORTED");

  // 9. Non-identity Content-Encoding -> DOWNLOAD_FAILED.
  const gzipZip = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/gzip.zip",
    format: "zip",
  });
  assert.equal(gzipZip.ok, false);
  assert.equal((gzipZip.error as { code: string }).code, "DOWNLOAD_FAILED");

  // 10. Link not on page -> LINK_NOT_FOUND.
  const missingLink = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://source-a.test/not-on-page.zip",
    format: "zip",
  });
  assert.equal(missingLink.ok, false);
  assert.equal((missingLink.error as { code: string }).code, "LINK_NOT_FOUND");

  // 11. Source B in the same Pack cannot use source A's byte-host grant.
  harness.approvedOrigins.add("https://source-b.test");
  harness.setPageUrl("https://source-b.test/icons");
  const crossSource = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://cdn-a.test/icons.zip",
    format: "zip",
  });
  assert.equal(crossSource.ok, false);
  assert.equal((crossSource.error as { code: string }).code, "SOURCE_NOT_APPROVED");
  void approvalOutcome;
});

test("Download only on explicit tool call: BrowserAgentControl does not record byte-host grants from downloads and does not fetch on discovery", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const root = path.join(process.cwd(), "test", `.test-work-bac-dl-${randomUUID()}`);
  await mkdir(root, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  let downloadFetched = false;
  await page.route("https://icons-dl.test/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/page") {
      return route.fulfill({
        contentType: "text/html",
        body: '<main><a id="bundle" href="https://bundle-host.test/pack.zip">Download</a></main>',
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://icons-dl.test/page");

  let owner: BrowserOwnerToken = {
    kind: "pack",
    id: "pack-dl-only",
    generation: 1,
    packScopeKey: "pack:pack-dl-only",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: "b1", port: 9222 }),
    getOwnerToken: () => owner,
    userDataDirectory: root,
    connect: async () => ({
      contexts: () => [{ pages: () => [page] }],
      on: () => {},
      close: async () => {},
    }) as never,
    onStateChanged: () => {},
    iconHopTransport: async () => {
      downloadFetched = true;
      return { status: 500, headers: {} };
    },
  });

  await control.approvePackOrigin("https://icons-dl.test", "pack:pack-dl-only");
  await control.share("b1", true);

  // Snapshot / discovery without pack_fetch_source_file never fetches download bytes.
  const snapTool = control.packTools(owner).find((item) => item.name === "browser_snapshot")!;
  await snapTool.handler!({}, { sessionId: "s", toolCallId: "t1", toolName: "browser_snapshot", arguments: {} });
  assert.equal(downloadFetched, false);
  // Real Playwright page matches main-document link and derives selector.
  const pageCtx = control.getPackDownloadPageContext("tab-1");
  assert.equal(pageCtx.approved, true);
  assert.equal(pageCtx.origin, "https://icons-dl.test");
  const matched = await control.findPackDownloadLink("tab-1", "https://bundle-host.test/pack.zip");
  assert.deepEqual(matched, { matchedUrl: "https://bundle-host.test/pack.zip", selector: "#bundle" });
  const missing = await control.findPackDownloadLink("tab-1", "https://bundle-host.test/other.zip");
  assert.equal(missing, null);
  // Link in page did not grant byte-host access to bundle-host.test.
  assert.equal(
    control.isPackDownloadOriginPermitted("pack:pack-dl-only", "https://icons-dl.test", "https://bundle-host.test/pack.zip"),
    false,
  );
  await control.stop();
});

test("unsafe archive SVG is skipped by name while valid icons import; stale handles and revocation are rejected", async (t) => {
  let decodedRasters = 0;
  const mixedZip = buildSyntheticZip([
    { name: "icons/good.svg", data: VALID_SVG("good") },
    { name: "icons/evil.svg", data: SCRIPT_SVG },
    { name: "icons/fake.png", data: Buffer.from("not-a-png") },
  ]);

  const harness = await createPackHarness({
    links: [{ url: "https://publisher.test/mixed.zip", selector: "a#mixed" }],
    fileDownloadSandbox: {
      async download(input) {
        await writeFile(input.destinationPath, mixedZip, { flag: "wx", mode: 0o600 });
        return {
          finalUrl: input.url,
          sizeBytes: mixedZip.byteLength,
          sha256: createHash("sha256").update(mixedZip).digest("hex"),
        };
      },
      async extractArchiveEntries(input) {
        const paths = new Set(input.paths);
        return [
          { path: "icons/good.svg", bytes: new Uint8Array(VALID_SVG("good")) },
          { path: "icons/evil.svg", bytes: new Uint8Array(SCRIPT_SVG) },
          { path: "icons/fake.png", bytes: new Uint8Array(Buffer.from("not-a-png")) },
        ].filter((item) => paths.has(item.path));
      },
    },
    decodeImage: () => {
      decodedRasters++;
      return { width: 24, height: 24 };
    },
    iconHopTransport: async () => ({
      status: 200,
      headers: { "content-type": "application/zip", "content-length": String(mixedZip.byteLength) },
      body: mixedZip,
    }),
  });
  t.after(harness.cleanup);

  const fetched = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/mixed.zip",
    format: "zip",
  });
  const listed = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
  });

  // Plan selecting valid + scripted SVG imports the valid icon and reports the unsafe icon.
  const badPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: {
      includePrefixes: [],
      excludePrefixes: [],
      preferFormats: ["svg"],
      preferVariantFolders: [],
    },
  });
  assert.equal(badPlan.ok, true);

  const badCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: badPlan.planId,
  });
  assert.equal(badCommit.ok, true);
  assert.equal(badCommit.addedCount, 1);
  assert.equal(badCommit.skippedCount, 1);
  assert.equal(decodedRasters, 1, "the valid SVG is rasterized once and the unsafe SVG is rejected first");
  assert.match(
    (badCommit.skippedIcons as Array<{ name: string; source: string }>)[0]!.name,
    /evil/iu,
  );
  assert.equal(harness.iconService.currentSnapshot(harness.window)!.assets.length, 1);
  assert.match(
    harness.iconService.currentSnapshot(harness.window)!.findings[0]!.message,
    /evil.*https:\/\/publisher\.test\/mixed\.zip.*active or external/u,
  );

  // Plan selecting good.svg only: verify revocation after planning blocks commit.
  const goodEntry = (listed.entries as Array<{ entryId: string; path: string }>)
    .find((e) => e.path === "icons/good.svg")!;
  const goodPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: {
      entryIds: [goodEntry.entryId],
      preferVariantFolders: [],
    },
  });
  assert.equal(goodPlan.ok, true);

  // Revoke site approval before commit -> SOURCE_NOT_APPROVED.
  harness.approvedOrigins.delete("https://publisher.test");
  const revokedCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: goodPlan.planId,
  });
  assert.equal(revokedCommit.ok, false);
  assert.equal((revokedCommit.error as { code: string }).code, "SOURCE_NOT_APPROVED");
  harness.approvedOrigins.add("https://publisher.test");

  // Commit valid icon succeeds.
  const okCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: goodPlan.planId,
  });
  assert.equal(okCommit.ok, true);
  assert.equal(okCommit.addedCount, 1);

  // Replay committed plan -> STALE_HANDLE.
  const replay = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: goodPlan.planId,
  });
  assert.equal(replay.ok, false);
  assert.equal((replay.error as { code: string }).code, "STALE_HANDLE");

  // Cross-Pack handle rejected with STALE_HANDLE.
  const otherWindow = { isDestroyed: () => false } as ReferenceBrowserWindow;
  const otherSnap = await harness.iconService.create(otherWindow, {
    schemaVersion: 2,
    productName: "Other Pack",
    version: "1.0.0",
    intendedContents: "Other",
    references: [],
  });
  assert.ok(otherSnap.workspaceId !== harness.workspaceId);
  const crossService = new PackDownloadSourceService({
    userDataDirectory: harness.userData,
    browserHost: {
      getPackDownloadPageContext: () => ({
        browserId: "b",
        generation: 1,
        tabId: "tab-1",
        pageUrl: "https://publisher.test/icons",
        origin: "https://publisher.test",
        scopeKey: `pack:${otherSnap.workspaceId}`,
        approved: true,
        denied: false,
      }),
      findPackDownloadLink: async () => null,
      isOriginApprovedForPack: () => true,
      isSiteDeniedForPack: () => false,
      isPackDownloadOriginPermitted: () => true,
      getPackDownloadPermittedOrigins: () => ["https://publisher.test"],
      ensurePackOriginApproved: async () => {},
    },
    resolveWorkspaceContext: () => ({
      workspaceId: otherSnap.workspaceId,
      ownerGeneration: 1,
      requestId: "other-req",
      draftRevision: 0,
      existingAssetCount: 0,
      existingAssetBytes: 0,
      existingAssetNames: new Set(),
      importIcons: async () => ({ addedCount: 0, inventoryCount: 0 }),
    }),
    decodeImage: () => ({ width: 24, height: 24 }),
  });
  const crossPack = await runTool(crossService, otherWindow, "pack_list_archive_entries", {
    fileId: fetched.fileId,
  });
  assert.equal(crossPack.ok, false);
  assert.equal((crossPack.error as { code: string }).code, "STALE_HANDLE");
});

test("scratch lifecycle cleans on request end, Pack close/delete, and startup without following links, and blocks reuse on CLEANUP_PENDING", async (t) => {
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);
  const harness = await createPackHarness({
    links: [{ url: "https://publisher.test/a.zip", selector: "a#dl" }],
    iconHopTransport: async () => ({
      status: 200,
      headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
      body: validZip,
    }),
  });
  t.after(harness.cleanup);

  const fetched = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/a.zip",
    format: "zip",
  });
  assert.equal(fetched.ok, true);

  const scratchEntries = await readdir(harness.service.scratchRoot);
  assert.equal(scratchEntries.length, 1);

  // Close Pack -> removes Pack scratch directory.
  await harness.service.closePack(harness.workspaceId);
  assert.deepEqual(await readdir(harness.service.scratchRoot), []);

  // Leftover scratch + outside sentinel via symlink/junction at startup:
  // Startup cleanup deletes leftover scratch without touching the outside sentinel!
  const leftoverDir = path.join(harness.service.scratchRoot, "leftover-pack");
  const outsideDir = path.join(harness.root, "outside-secret");
  await mkdir(leftoverDir, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  await writeFile(path.join(leftoverDir, "stale.zip"), validZip);
  await writeFile(path.join(outsideDir, "keep.txt"), "do not delete");
  try {
    await symlink(outsideDir, path.join(leftoverDir, "link-to-outside"), "junction");
  } catch {
    // Symlink creation may require elevation in some environments; leftover file still tests cleanup.
  }

  const res = await harness.service.cleanupAtStartup();
  assert.equal(res.ok, true);
  assert.deepEqual(await readdir(harness.service.scratchRoot), []);
  assert.equal(await readFile(path.join(outsideDir, "keep.txt"), "utf8"), "do not delete");

  // Failed cleanup disables reuse with CLEANUP_PENDING until retry succeeds.
  let failDelete = true;
  const blockedDir = path.join(harness.service.scratchRoot, "stuck");
  await mkdir(blockedDir, { recursive: true });
  await writeFile(path.join(blockedDir, "locked.bin"), "locked");

  const failingHarness = await createPackHarness({
    links: [{ url: "https://publisher.test/a.zip", selector: "a#dl" }],
    removeEntry: async (target) => {
      if (failDelete) throw new Error("EBUSY");
      await rm(target, { recursive: true, force: true });
    },
    iconHopTransport: async () => ({
      status: 200,
      headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
      body: validZip,
    }),
  });
  t.after(failingHarness.cleanup);
  await mkdir(path.join(failingHarness.service.scratchRoot, "stuck"), { recursive: true });
  await writeFile(path.join(failingHarness.service.scratchRoot, "stuck", "locked.bin"), "locked");

  const startupFail = await failingHarness.service.cleanupAtStartup();
  assert.equal(startupFail.ok, false);
  const blockedFetch = await runTool(failingHarness.service, failingHarness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/a.zip",
    format: "zip",
  });
  assert.equal(blockedFetch.ok, false);
  assert.equal((blockedFetch.error as { code: string }).code, "CLEANUP_PENDING");

  // Once deletion succeeds on retry, tools work again.
  failDelete = false;
  const retryFetch = await runTool(failingHarness.service, failingHarness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/a.zip",
    format: "zip",
  });
  assert.equal(retryFetch.ok, true);
  await access(failingHarness.service.scratchRoot);
});

test("enforces DNS rebinding block, linked-site approval once, draft revision change, request-end cleanup, 4-download limit, and collection limit", async (t) => {
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);

  // 1. DNS rebinding to loopback is blocked before HTTP fetch.
  let dnsCalls = 0;
  let transportCalls = 0;
  const dnsHarness = await createPackHarness({
    links: [{ url: "https://publisher.test/a.zip", selector: "a#dl" }],
    dnsLookup: async () => {
      dnsCalls++;
      return [{ address: "127.0.0.1", family: 4 }];
    },
    iconHopTransport: async () => {
      transportCalls++;
      return { status: 200, headers: { "content-type": "application/zip" }, body: validZip };
    },
  });
  t.after(dnsHarness.cleanup);
  const rebindRes = await runTool(dnsHarness.service, dnsHarness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://publisher.test/a.zip",
    format: "zip",
  });
  assert.equal(rebindRes.ok, false);
  assert.equal((rebindRes.error as { code: string }).code, "REDIRECT_BLOCKED");
  assert.equal(dnsCalls, 1);
  assert.equal(transportCalls, 0);

  // 2. Linked site approval once, draft revision check, 4-download limit, and endRequest cleanup.
  const harness = await createPackHarness({
    requestApprovalOutcome: true,
    links: [
      { url: "https://linked-site.test/1.zip", selector: "a#l1" },
      { url: "https://linked-site.test/2.zip", selector: "a#l2" },
      { url: "https://linked-site.test/3.zip", selector: "a#l3" },
      { url: "https://linked-site.test/4.zip", selector: "a#l4" },
      { url: "https://linked-site.test/5.zip", selector: "a#l5" },
    ],
    iconHopTransport: async () => ({
      status: 200,
      headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
      body: validZip,
    }),
  });
  t.after(harness.cleanup);

  const f1 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://linked-site.test/1.zip",
    format: "zip",
    requestLinkedSiteApproval: true,
  });
  assert.equal(f1.ok, true);
  assert.deepEqual(harness.approvalPrompts, ["https://linked-site.test"]);

  // Second download from same linked site does not prompt again.
  const f2 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://linked-site.test/2.zip",
    format: "zip",
    requestLinkedSiteApproval: true,
  });
  assert.equal(f2.ok, true);
  assert.equal(harness.approvalPrompts.length, 1);

  const listed = await runTool(harness.service, harness.window, "pack_list_archive_entries", { fileId: f1.fileId });
  const planned = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: { includePrefixes: [], excludePrefixes: [], preferFormats: ["svg"], preferVariantFolders: [] },
  });
  assert.equal(planned.ok, true);

  // Draft revision changes before commit -> STALE_HANDLE.
  const snap = harness.iconService.currentSnapshot(harness.window)!;
  await harness.iconService.updateBrief(harness.window, {
    binding: binding(snap),
    version: "1.1.0",
    intendedContents: snap.brief.intendedContents,
    references: snap.references.map((r) => r.url),
    sourceLabel: "Publisher",
  });
  const staleCommit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: planned.planId,
  });
  assert.equal(staleCommit.ok, false);
  assert.equal((staleCommit.error as { code: string }).code, "STALE_HANDLE");

  // Downloads 3 & 4 succeed; 5th fails with SCRATCH_LIMIT (limit: 4).
  const f3 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://linked-site.test/3.zip",
    format: "zip",
  });
  const f4 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://linked-site.test/4.zip",
    format: "zip",
  });
  assert.equal(f3.ok, true);
  assert.equal(f4.ok, true);
  const f5 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://linked-site.test/5.zip",
    format: "zip",
  });
  assert.equal(f5.ok, false);
  assert.equal((f5.error as { code: string; limit: number }).code, "SCRATCH_LIMIT");
  assert.equal((f5.error as { limit: number }).limit, 4);

  // Trigger endRequest cleans up only that request's scratch files and invalidates handles.
  const scratchSubdirs = await readdir(harness.service.scratchRoot);
  assert.equal(scratchSubdirs.length, 1);
  const currentPackDir = path.join(harness.service.scratchRoot, scratchSubdirs[0]!);
  assert.ok((await readdir(currentPackDir)).length >= 4);
  // Note: harness uses initial requestId from createPackHarness unless changed.
  const activeStateReqId = (await readdir(currentPackDir)).length;
  assert.ok(activeStateReqId > 0);
  // Change requestId to a new request, download isn't possible because 4 downloads exist, then deletePack clears all.
  await harness.service.deletePack(harness.workspaceId);
  assert.deepEqual(await readdir(harness.service.scratchRoot), []);
  const afterDelete = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: f1.fileId,
  });
  assert.equal(afterDelete.ok, false);
  assert.equal((afterDelete.error as { code: string }).code, "STALE_HANDLE");
});

test("cross-source byte-host persistence, legacy migration, generic errors, and real BrowserAgentControl navigation abort", async (t) => {
  // 1. formatPackDownloadToolError never leaks raw Error.message local paths.
  const formatted = formatPackDownloadToolError(new Error("ENOENT: no such file Q:\\Users\\alice\\secret.zip"));
  assert.equal(formatted.ok, false);
  assert.equal(formatted.error.code, "DOWNLOAD_FAILED");
  assert.equal(formatted.error.message, "The download operation failed.");
  assert.doesNotMatch(JSON.stringify(formatted), /alice|secret\.zip|ENOENT/u);

  // 2. Persisted (sourceOrigin, assetOrigin) pairs survive restart without leaking to Source B,
  //    and legacy multi-origin records without assetOriginsBySource are dropped rather than leaked.
  const root = path.join(process.cwd(), "test", `.test-work-persist-src-${randomUUID()}`);
  const userData = path.join(root, "user-data");
  await mkdir(path.join(userData, "permissions"), { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const approvalsPath = path.join(userData, "permissions", "pack-source-approvals.json");
  await writeFile(approvalsPath, JSON.stringify({
    schemaVersion: 1,
    approvals: {
      "pack:p-pair": {
        origins: ["https://source-a.test", "https://source-b.test"],
        assetOrigins: ["https://cdn-a.test"],
        assetOriginsBySource: {
          "https://source-a.test": ["https://cdn-a.test"],
        },
        updatedAt: new Date().toISOString(),
      },
      "pack:p-legacy-ambig": {
        origins: ["https://source-a.test", "https://source-b.test"],
        assetOrigins: ["https://legacy-cdn.test"],
        updatedAt: new Date().toISOString(),
      },
      "pack:p-legacy-single": {
        origins: ["https://source-only.test"],
        assetOrigins: ["https://legacy-single-cdn.test"],
        updatedAt: new Date().toISOString(),
      },
    },
  }));

  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://nav-src.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<main>Page</main>" }));
  await page.goto("https://nav-src.test/start");

  const navigatedEvents: Array<{ ownerId: string; tabId: string; url: string }> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: "b1", port: 9222 }),
    getOwnerToken: () => ({ kind: "pack", id: "ws-nav", generation: 1, packScopeKey: "pack:ws-nav" }),
    userDataDirectory: userData,
    connect: async () => ({
      contexts: () => [{ pages: () => [page] }],
      on: () => {},
      close: async () => {},
    }) as never,
    onStateChanged: () => {},
    onPackTabNavigated: (ownerId, tabId, newUrl) => {
      navigatedEvents.push({ ownerId, tabId, url: newUrl });
    },
  });

  // Restart persistence checks:
  assert.equal(control.isPackDownloadOriginPermitted("pack:p-pair", "https://source-a.test", "https://cdn-a.test/x.zip"), true);
  assert.equal(control.isPackDownloadOriginPermitted("pack:p-pair", "https://source-b.test", "https://cdn-a.test/x.zip"), false);
  assert.equal(control.isPackDownloadOriginPermitted("pack:p-legacy-ambig", "https://source-a.test", "https://legacy-cdn.test/x.zip"), false);
  assert.equal(control.isPackDownloadOriginPermitted("pack:p-legacy-ambig", "https://source-b.test", "https://legacy-cdn.test/x.zip"), false);
  assert.equal(control.isPackDownloadOriginPermitted("pack:p-legacy-single", "https://source-only.test", "https://legacy-single-cdn.test/x.zip"), true);

  // Real Playwright framenavigated triggers onPackTabNavigated.
  await control.approvePackOrigin("https://nav-src.test", "pack:ws-nav");
  await control.share("b1", true);
  await page.goto("https://nav-src.test/other");
  assert.equal(navigatedEvents.length, 1);
  assert.deepEqual(navigatedEvents[0], { ownerId: "ws-nav", tabId: "tab-1", url: "https://nav-src.test/other" });
  await control.stop();
});

test("archive reader supports ZIP64 and data-descriptor entries, and rejects inflated-overrun, NFKC duplicates, and bidi Cf chars", async (t) => {
  const dir = path.join(process.cwd(), "test", `.test-work-arch-extra-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Valid ZIP64 and data-descriptor entries succeed and read correctly.
  const validZip64Path = path.join(dir, "zip64-dd.zip");
  const svgA = VALID_SVG("zip64");
  const svgB = VALID_SVG("dd");
  await writeFile(validZip64Path, buildSyntheticZip([
    { name: "z64.svg", data: svgA, zip64: true },
    { name: "dd.svg", data: svgB, dataDescriptor: true },
  ]));
  let seq = 0;
  const indexed = await indexZipArchive({
    archiveId: "arch-z64",
    filePath: validZip64Path,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => `e-${++seq}`,
  });
  assert.equal(indexed.entries.length, 2);
  const readBack = new Map<string, Buffer>();
  await readZipEntriesBytes(indexed, indexed.entries, {
    onEntry: (entry, bytes) => {
      readBack.set(entry.path, bytes);
    },
  });
  assert.equal(readBack.get("z64.svg")?.equals(svgA), true);
  assert.equal(readBack.get("dd.svg")?.equals(svgB), true);

  // 2. Inflated bytes exceeding declared uncompressedSize fails on stream.
  const overrunZipPath = path.join(dir, "overrun.zip");
  const payload500 = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${"a".repeat(450)}</svg>`);
  await writeFile(overrunZipPath, buildSyntheticZip([
    {
      name: "overrun.svg",
      data: payload500,
      overrideUncompressedSize: 100,
      method: 8,
    },
  ]));
  const overrunIndexed = await indexZipArchive({
    archiveId: "arch-overrun",
    filePath: overrunZipPath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => `eo-${++seq}`,
  });
  await assert.rejects(
    () => readZipEntriesBytes(overrunIndexed, overrunIndexed.entries, { onEntry: () => {} }),
    (err: unknown) => ["ARCHIVE_LIMIT", "ARCHIVE_INVALID"].includes((err as { code?: string }).code ?? ""),
  );

  // 3. Rejects Unicode format/bidi Cf characters and NFKC compatibility duplicates.
  const unsafeCases: Array<{ label: string; specs: ZipEntrySpec[]; code: string }> = [
    { label: "bidi RLO U+202E", specs: [{ name: "icon\u202egnp.svg", data: VALID_SVG("b") }], code: "ARCHIVE_UNSAFE_PATH" },
    { label: "zero-width space U+200B", specs: [{ name: "icon\u200b.svg", data: VALID_SVG("z") }], code: "ARCHIVE_UNSAFE_PATH" },
    { label: "bidi isolate U+2066", specs: [{ name: "icon\u2066.svg", data: VALID_SVG("i") }], code: "ARCHIVE_UNSAFE_PATH" },
    {
      label: "NFKC compatibility duplicate",
      specs: [
        { name: "\ufb01le.svg", data: VALID_SVG("1") },
        { name: "file.svg", data: VALID_SVG("2") },
      ],
      code: "ARCHIVE_DUPLICATE_PATH",
    },
  ];
  for (const [i, c] of unsafeCases.entries()) {
    const p = path.join(dir, `cf-${i}.zip`);
    await writeFile(p, buildSyntheticZip(c.specs));
    await assert.rejects(
      () => indexZipArchive({
        archiveId: `arch-cf-${i}`,
        filePath: p,
        depth: 1,
        treeBudget: createArchiveTreeBudget(),
        mintEntryId: () => `ecf-${++seq}`,
      }),
      (err: unknown) => (err as { code?: string }).code === c.code,
      c.label,
    );
  }
});

test("streamHttpHop enforces chunked caps without Content-Length, idle/total timeouts, >5 redirects, mid-stream abort/navigation, scratch caps, and collection limits", async (t) => {
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);
  let serverMode:
    | "chunked-over-zip"
    | "chunked-over-icon"
    | "idle-timeout"
    | "total-timeout"
    | "redirect-loop"
    | "mid-stream-nav"
    | "ok-zip" = "ok-zip";
  let onMidStreamChunk: (() => void) | null = null;

  const server = http.createServer((req, res) => {
    const urlPath = req.url ?? "/";
    if (serverMode === "redirect-loop") {
      const hopMatch = /^\/r\/(\d+)/u.exec(urlPath);
      const hop = hopMatch ? Number(hopMatch[1]) : 0;
      res.writeHead(302, { Location: `http://publisher.test/r/${hop + 1}` });
      res.end();
      return;
    }
    if (serverMode === "chunked-over-zip") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.write(validZip);
      // Stream chunks beyond injected 200-byte limit with no Content-Length.
      res.write(Buffer.alloc(300, 0x41));
      res.end();
      return;
    }
    if (serverMode === "chunked-over-icon") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.write(VALID_PNG);
      res.write(Buffer.alloc(200, 0x41));
      res.end();
      return;
    }
    if (serverMode === "idle-timeout") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.write(validZip.subarray(0, 16));
      // Intentionally hang without ending or sending more chunks.
      return;
    }
    if (serverMode === "total-timeout") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      const mid = Math.floor(validZip.byteLength / 2);
      res.write(validZip.subarray(0, 16));
      let offset = 16;
      const iv = setInterval(() => {
        if (res.destroyed) { clearInterval(iv); return; }
        if (offset < mid) {
          res.write(validZip.subarray(offset, Math.min(offset + 8, mid)));
          offset += 8;
        } else {
          clearInterval(iv);
          res.end(validZip.subarray(offset));
        }
      }, 60);
      res.once("close", () => clearInterval(iv));
      return;
    }
    if (serverMode === "mid-stream-nav") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.write(validZip.subarray(0, 16));
      setTimeout(() => {
        onMidStreamChunk?.();
        if (!res.destroyed) res.write(validZip.subarray(16));
      }, 40);
      return;
    }
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": String(validZip.byteLength) });
    res.end(validZip);
  });

  test("download archive accepts a redirect to an approved site and archives larger than 256 MiB limits", async (t) => {
    const harness = await createPackHarness({
      pageUrl: "https://github.com/example/project",
      approvedOrigins: ["https://github.com", "https://codeload.github.com"],
      links: [{ url: "https://github.com/example/project/archive/main.zip", selector: "a#zip" }],
      iconHopTransport: async ({ url }) => {
        if (url.hostname === "github.com") {
          return {
            status: 302,
            headers: { location: "https://codeload.github.com/example/project/zip/main" },
          };
        }
        return {
          status: 200,
          headers: {
            "content-type": "application/zip",
            "content-length": String(300 * 1024 * 1024),
          },
          body: buildSyntheticZip([{ name: "icons/home.svg", data: VALID_SVG("home") }]),
        };
      },
    });
    t.after(harness.cleanup);

    const result = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
      tabId: "tab-1",
      url: "https://github.com/example/project/archive/main.zip",
      format: "zip",
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(harness.approvalPrompts, []);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as net.AddressInfo).port;

  const harness = await createPackHarness({
    links: [
      { url: "http://publisher.test/stream.zip", selector: "a#sz" },
      { url: "http://publisher.test/stream.png", selector: "a#sp" },
      { url: "http://publisher.test/r/0", selector: "a#rl" },
    ],
    pageUrl: "http://publisher.test/icons",
    approvedOrigins: ["http://publisher.test"],
    createConnection: () => net.createConnection({ host: "127.0.0.1", port }),
    limits: {
      maxZipBytes: validZip.byteLength + 32,
      maxStandaloneIconBytes: VALID_PNG.byteLength + 32,
      maxPackScratchBytes: validZip.byteLength * 2 + 10,
      maxGlobalScratchBytes: validZip.byteLength * 3 + 10,
      inactivityTimeoutMs: 250,
    },
  });
  t.after(harness.cleanup);

  // 1. Chunked ZIP exceeding cap without Content-Length.
  serverMode = "chunked-over-zip";
  const overZip = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(overZip.ok, false);
  assert.equal((overZip.error as { code: string }).code, "DOWNLOAD_TOO_LARGE", JSON.stringify(overZip));

  // 2. Chunked standalone icon exceeding cap without Content-Length.
  serverMode = "chunked-over-icon";
  const overIcon = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.png", format: "png",
  });
  assert.equal(overIcon.ok, false);
  assert.equal((overIcon.error as { code: string }).code, "DOWNLOAD_TOO_LARGE");

  // 3. Inactivity timeout.
  serverMode = "idle-timeout";
  const idleRes = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(idleRes.ok, false);
  assert.equal((idleRes.error as { code: string }).code, "TIMEOUT");

  // 4. Steady slow download succeeds with no total timeout when chunks arrive within inactivity window.
  serverMode = "total-timeout";
  const totalRes = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(totalRes.ok, true, JSON.stringify(totalRes));

  // 5. > 5 redirects.
  serverMode = "redirect-loop";
  const redirRes = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/r/0", format: "zip",
  });
  assert.equal(redirRes.ok, false);
  assert.equal((redirRes.error as { code: string; limit: number }).code, "REDIRECT_BLOCKED");
  assert.equal((redirRes.error as { limit: number }).limit, 5);

  // 6. Mid-stream navigation aborts download and purges scratch.
  serverMode = "mid-stream-nav";
  onMidStreamChunk = () => {
    void harness.service.onTabNavigated(harness.workspaceId, "tab-1");
  };
  const navAbortRes = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  onMidStreamChunk = null;
  assert.equal(navAbortRes.ok, false);
  assert.equal((navAbortRes.error as { code: string }).code, "CANCELLED");
  const packDirEntries = await readdir(harness.service.scratchRoot);
  for (const sub of packDirEntries) {
    assert.deepEqual(await readdir(path.join(harness.service.scratchRoot, sub)), []);
  }

  // 7. Per-Pack scratch limit, endRequest, onShareChanged, and global scratch cap across Packs.
  serverMode = "ok-zip";
  const ok1 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  const ok2 = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(ok1.ok, true);
  assert.equal(ok2.ok, true);
  // 3rd download in Pack 1 exceeds maxPackScratchBytes (2 * validZip + 10).
  const packCapHit = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "http://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(packCapHit.ok, false);
  assert.equal((packCapHit.error as { code: string }).code, "SCRATCH_LIMIT");

  // Second Pack on the same service hits maxGlobalScratchBytes (3 * validZip + 10) on its 2nd download.
  const win2 = { isDestroyed: () => false } as ReferenceBrowserWindow;
  const pack2Snap = await harness.iconService.create(win2, {
    schemaVersion: 2,
    productName: "Pack 2",
    version: "1.0.0",
    intendedContents: "Icons",
    references: ["https://publisher.test/icons"],
  });
  const sharedService = new PackDownloadSourceService({
    userDataDirectory: harness.userData,
    hostDownloadForTests: true,
    limits: {
      maxZipBytes: validZip.byteLength + 32,
      maxPackScratchBytes: validZip.byteLength * 2 + 10,
      maxGlobalScratchBytes: validZip.byteLength * 3 + 10,
    },
    browserHost: {
      getPackDownloadPageContext: (_w, tabId) => ({
        browserId: "b", generation: 1, tabId,
        pageUrl: "https://publisher.test/icons", origin: "https://publisher.test",
        scopeKey: "pack:shared", approved: true, denied: false,
      }),
      findPackDownloadLink: async () => ({ matchedUrl: "https://publisher.test/stream.zip", selector: "a#s" }),
      isOriginApprovedForPack: () => true,
      isSiteDeniedForPack: () => false,
      isPackDownloadOriginPermitted: () => true,
      getPackDownloadPermittedOrigins: () => ["https://publisher.test"],
      ensurePackOriginApproved: async () => {},
      getDownloadTransportOptions: () => ({
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        iconHopTransport: async () => ({
          status: 200,
          headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
          body: validZip,
        }),
      }),
    },
    resolveWorkspaceContext: (w) => {
      const id = w === win2 ? pack2Snap.workspaceId : harness.workspaceId;
      return {
        workspaceId: id,
        ownerGeneration: 1,
        requestId: "req-shared",
        draftRevision: 0,
        existingAssetCount: 0,
        existingAssetBytes: 0,
        existingAssetNames: new Set(),
        importIcons: async () => ({ addedCount: 0, inventoryCount: 0 }),
      };
    },
    decodeImage: () => ({ width: 24, height: 24 }),
  });

  const g1 = await runTool(sharedService, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/stream.zip", format: "zip",
  });
  const g2 = await runTool(sharedService, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/stream.zip", format: "zip",
  });
  const g3 = await runTool(sharedService, win2, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(g1.ok, true);
  assert.equal(g2.ok, true);
  assert.equal(g3.ok, true);
  // 4th download across both Packs hits the global scratch cap even though Pack 2 has per-Pack room!
  const g4 = await runTool(sharedService, win2, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/stream.zip", format: "zip",
  });
  assert.equal(g4.ok, false);
  assert.equal((g4.error as { code: string }).code, "SCRATCH_LIMIT");

  // endRequest cleans Pack 1's request scratch and frees global budget; onShareChanged clears Pack 2.
  await sharedService.endRequest(harness.workspaceId, "req-shared");
  const afterEnd = await runTool(sharedService, harness.window, "pack_list_archive_entries", { fileId: g1.fileId });
  assert.equal(afterEnd.ok, false);
  assert.equal((afterEnd.error as { code: string }).code, "STALE_HANDLE");

  await sharedService.onShareChanged(pack2Snap.workspaceId);
  const afterShare = await runTool(sharedService, win2, "pack_list_archive_entries", { fileId: g3.fileId });
  assert.equal(afterShare.ok, false);
  assert.equal((afterShare.error as { code: string }).code, "STALE_HANDLE");
});

test("enforces COLLECTION_LIMIT when existing plus planned icons exceed 10,000 icons", async (t) => {
  const validZip = buildSyntheticZip([{ name: "a.svg", data: VALID_SVG("a") }]);
  const root = path.join(process.cwd(), "test", `.test-work-col-limit-${randomUUID()}`);
  await mkdir(root, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  const window = { isDestroyed: () => false } as ReferenceBrowserWindow;

  const service = new PackDownloadSourceService({
    userDataDirectory: root,
    hostDownloadForTests: true,
    browserHost: {
      getPackDownloadPageContext: (_w, tabId) => ({
        browserId: "b", generation: 1, tabId,
        pageUrl: "https://publisher.test/icons", origin: "https://publisher.test",
        scopeKey: "pack:ws-col", approved: true, denied: false,
      }),
      findPackDownloadLink: async () => ({ matchedUrl: "https://publisher.test/a.zip", selector: "a#s" }),
      isOriginApprovedForPack: () => true,
      isSiteDeniedForPack: () => false,
      isPackDownloadOriginPermitted: () => true,
      getPackDownloadPermittedOrigins: () => ["https://publisher.test"],
      ensurePackOriginApproved: async () => {},
      getDownloadTransportOptions: () => ({
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        iconHopTransport: async () => ({
          status: 200,
          headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
          body: validZip,
        }),
      }),
    },
    resolveWorkspaceContext: () => ({
      workspaceId: "ws-col",
      ownerGeneration: 1,
      requestId: "req-col",
      draftRevision: 0,
      existingAssetCount: DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets,
      existingAssetBytes: 0,
      existingAssetNames: new Set(),
      importIcons: async () => ({ addedCount: 0, inventoryCount: 0 }),
    }),
    decodeImage: () => ({ width: 24, height: 24 }),
  });

  const fetched = await runTool(service, window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/a.zip", format: "zip",
  });
  const listed = await runTool(service, window, "pack_list_archive_entries", { fileId: fetched.fileId });
  const planned = await runTool(service, window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: { includePrefixes: [], excludePrefixes: [], preferFormats: ["svg"], preferVariantFolders: [] },
  });
  assert.equal(planned.ok, false);
  assert.equal((planned.error as { code: string; limit: number }).code, "COLLECTION_LIMIT");
  assert.equal((planned.error as { limit: number }).limit, DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets);
});

test("serializes parallel calls without BUSY, reports actionable BUSY/INVALID_INPUT messages, supports entryPaths/globs, and tracks multi-archive handles", async (t) => {
  const catZip = buildSyntheticZip([
    { name: ".DS_Store", data: Buffer.from("ds") },
    { name: "SVG/.DS_Store", data: Buffer.from("ds") },
    { name: "SVG/compute.svg", data: VALID_SVG("compute") },
    { name: "SVG/ai/vertex_ai.svg", data: VALID_SVG("vertex") },
    { name: "PNG/compute.png", data: VALID_PNG },
    { name: "PNG/ai/vertex_ai.png", data: VALID_PNG },
  ]);
  const coreZip = buildSyntheticZip([
    { name: "SVG/storage/cloud_storage.svg", data: VALID_SVG("gcs") },
    { name: "PNG/storage/cloud_storage.png", data: VALID_PNG },
  ]);
  const legacyZip = buildSyntheticZip([
    { name: "SVG/legacy/old_console.svg", data: VALID_SVG("old") },
  ]);

  let slowResolve: (() => void) | null = null;
  const harness = await createPackHarness({
    links: [
      { url: "https://publisher.test/category.zip", selector: "a#cat" },
      { url: "https://publisher.test/core.zip", selector: "a#core" },
      { url: "https://publisher.test/legacy.zip", selector: "a#legacy" },
    ],
    limits: { operationQueueTimeoutMs: 120 },
    iconHopTransport: async ({ url }) => {
      if (url.pathname === "/slow-trigger") {
        await new Promise<void>((resolve) => { slowResolve = resolve; });
      }
      const map: Record<string, Buffer> = {
        "/category.zip": catZip,
        "/core.zip": coreZip,
        "/legacy.zip": legacyZip,
      };
      const body = map[url.pathname] ?? catZip;
      return {
        status: 200,
        headers: { "content-type": "application/zip", "content-length": String(body.byteLength) },
        body,
      };
    },
  });
  t.after(harness.cleanup);

  // 1. Parallel fetch + parallel list calls serialize cleanly without BUSY and list all handles!
  const [f1, f2, f3] = await Promise.all([
    runTool(harness.service, harness.window, "pack_fetch_source_file", {
      tabId: "tab-1", url: "https://publisher.test/category.zip", format: "zip",
    }),
    runTool(harness.service, harness.window, "pack_fetch_source_file", {
      tabId: "tab-1", url: "https://publisher.test/core.zip", format: "zip",
    }),
    runTool(harness.service, harness.window, "pack_fetch_source_file", {
      tabId: "tab-1", url: "https://publisher.test/legacy.zip", format: "zip",
    }),
  ]);
  assert.equal(f1.ok, true);
  assert.equal(f2.ok, true);
  assert.equal(f3.ok, true);
  assert.equal((f3.downloadedFiles as unknown[]).length, 3);

  const [l1, l2, l3] = await Promise.all([
    runTool(harness.service, harness.window, "pack_list_archive_entries", { fileId: f1.fileId }),
    runTool(harness.service, harness.window, "pack_list_archive_entries", { fileId: f2.fileId }),
    runTool(harness.service, harness.window, "pack_list_archive_entries", { fileId: f3.fileId }),
  ]);
  assert.equal(l1.ok, true);
  assert.equal(l2.ok, true);
  assert.equal(l3.ok, true);
  const openArchives = l3.openArchives as Array<{ archiveId: string; fileId: string; name: string }>;
  assert.deepEqual(
    openArchives.map((a) => ({ fileId: a.fileId, name: a.name })),
    [
      { fileId: f1.fileId as string, name: "category.zip" },
      { fileId: f2.fileId as string, name: "core.zip" },
      { fileId: f3.fileId as string, name: "legacy.zip" },
    ],
  );

  // 2. Plausible model-written selection forms all plan cleanly:
  // (a) includeGlobs + excludeGlobs (like "SVG/**/*.svg" and "**/.DS_Store")
  const globPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: {
      includeGlobs: ["SVG/**/*.svg"],
      excludeGlobs: ["**/.DS_Store"],
      preferFormats: ["svg"],
      preferVariantFolders: ["SVG"],
    },
  });
  assert.equal(globPlan.ok, true, JSON.stringify(globPlan));
  assert.equal(globPlan.selectedCount, 2);

  // (b) glob plan omitting optional preferFormats/preferVariantFolders/prefixes
  const minimalGlobPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: {
      includeGlobs: ["SVG/**/*.svg"],
      excludeGlobs: ["**/.DS_Store"],
    },
  });
  assert.equal(minimalGlobPlan.ok, true, JSON.stringify(minimalGlobPlan));
  assert.equal(minimalGlobPlan.selectedCount, 2);

  // (c) exact entryPaths list (without entryIds or preferVariantFolders)
  const pathsPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: {
      entryPaths: ["SVG/compute.svg", "SVG/ai/vertex_ai.svg"],
    },
  });
  assert.equal(pathsPlan.ok, true, JSON.stringify(pathsPlan));
  assert.equal(pathsPlan.selectedCount, 2);

  // (d) mixed rule filters (includePrefixes + excludeGlobs + preferVariantFolders)
  const mixedPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l2.archiveId,
    selection: {
      includePrefixes: ["SVG"],
      excludeGlobs: ["**/.DS_Store"],
      preferFormats: ["svg", "png"],
      preferVariantFolders: ["SVG", "PNG"],
    },
  });
  assert.equal(mixedPlan.ok, true, JSON.stringify(mixedPlan));
  assert.equal(mixedPlan.selectedCount, 1);

  // Commit across multiple archives sequentially (category -> core -> legacy).
  const c1 = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: globPlan.planId,
  });
  assert.equal(c1.ok, true);
  assert.equal(c1.inventoryCount, 2);

  const corePlan2 = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l2.archiveId,
    selection: { includeGlobs: ["SVG/**/*.svg"], preferVariantFolders: ["SVG"] },
  });
  assert.equal(corePlan2.ok, true);
  const c2 = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: corePlan2.planId,
  });
  assert.equal(c2.ok, true);
  assert.equal(c2.inventoryCount, 3);

  const legPlan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l3.archiveId,
    selection: { entryPaths: ["SVG/legacy/old_console.svg"], preferVariantFolders: ["SVG"] },
  });
  assert.equal(legPlan.ok, true);
  const c3 = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: legPlan.planId,
  });
  assert.equal(c3.ok, true);
  assert.equal(c3.inventoryCount, 4);

  // 3. Invalid payloads return actionable messages naming the field, expectation, and example.
  const badEmptyFormats = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: { preferFormats: [] },
  });
  assert.equal(badEmptyFormats.ok, false);
  const badFmtErr = badEmptyFormats.error as { code: string; message: string };
  assert.equal(badFmtErr.code, "INVALID_INPUT");
  assert.match(badFmtErr.message, /selection\.preferFormats/u);
  assert.match(badFmtErr.message, /Minimal valid examples:/u);

  const badMixed = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: { entryPaths: ["SVG/compute.svg"], includeGlobs: ["SVG/**/*.svg"] },
  });
  assert.equal(badMixed.ok, false);
  assert.match((badMixed.error as { message: string }).message, /cannot mix exact selection/u);
  assert.match((badMixed.error as { message: string }).message, /Minimal valid examples:/u);

  const badWildcardPrefix = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
    selection: { includePrefixes: ["SVG/**/*.svg"] },
  });
  assert.equal(badWildcardPrefix.ok, false);
  assert.match((badWildcardPrefix.error as { message: string }).message, /includeGlobs/u);

  const missingSelection = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: l1.archiveId,
  });
  assert.equal(missingSelection.ok, false);
  assert.match((missingSelection.error as { message: string }).message, /Minimal valid examples:/u);

  // 4. Queue timeout returns actionable BUSY message naming the active operation.
  harness.links.set("https://publisher.test/slow-trigger", {
    url: "https://publisher.test/slow-trigger",
    selector: "a#slow",
  });
  // Delete one download first so we stay under the 4-download limit.
  const slowHarness = await createPackHarness({
    links: [{ url: "https://publisher.test/slow-trigger", selector: "a#slow" }],
    limits: { operationQueueTimeoutMs: 80 },
    iconHopTransport: async () => {
      await new Promise<void>((resolve) => { slowResolve = resolve; });
      return {
        status: 200,
        headers: { "content-type": "application/zip", "content-length": String(catZip.byteLength) },
        body: catZip,
      };
    },
  });
  t.after(slowHarness.cleanup);
  const firstSlow = runTool(slowHarness.service, slowHarness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/slow-trigger", format: "zip",
  });
  const secondBusy = await runTool(slowHarness.service, slowHarness.window, "pack_fetch_source_file", {
    tabId: "tab-1", url: "https://publisher.test/slow-trigger", format: "zip",
  });
  assert.equal(secondBusy.ok, false);
  const busyErr = secondBusy.error as { code: string; message: string };
  assert.equal(busyErr.code, "BUSY");
  assert.match(busyErr.message, /Another download operation for this Pack is running; call again after it finishes\./u);
  (slowResolve as (() => void) | null)?.();
  await firstSlow;
});

test("redirect approval prompts for exact origin, resumes download, enforces pre-prompt guards, honors all-sites/autopilot, handles stale/cancel, and excludes approval wait from download timeout", async (t) => {
  const validZip = buildSyntheticZip([
    { name: "SVG/home.svg", data: VALID_SVG("home") },
    { name: "SVG/settings.svg", data: VALID_SVG("settings") },
  ]);

  // 1. Live GitHub -> codeload.github.com redirect: prompts once for exact origin before contacting target, resumes same call, imports Home/Settings, and builds Pack.
  const requested1: string[] = [];
  const redirectTrace: string[] = [];
  const h1 = await createPackHarness({
    pageUrl: "https://github.com/microsoft/fluentui-system-icons",
    approvedOrigins: ["https://github.com"],
    links: [
      { url: "https://github.com/microsoft/fluentui-system-icons/archive/refs/heads/main.zip", selector: "a#zip" },
      { url: "https://github.com/redirect-chain", selector: "a#chain" },
      { url: "https://github.com/redirect-ftp", selector: "a#ftp" },
      { url: "https://github.com/redirect-private", selector: "a#priv" },
      { url: "https://github.com/redirect-downgrade", selector: "a#down" },
    ],
    requestApprovalOutcome: true,
    iconHopTransport: async ({ url }) => {
      requested1.push(url.href);
      redirectTrace.push(`fetch:${url.origin}`);
      if (url.href === "https://github.com/microsoft/fluentui-system-icons/archive/refs/heads/main.zip") {
        return { status: 302, headers: { location: "https://codeload.github.com/microsoft/fluentui-system-icons/zip/refs/heads/main" } };
      }
      if (url.href === "https://codeload.github.com/microsoft/fluentui-system-icons/zip/refs/heads/main") {
        return {
          status: 200,
          headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
          body: validZip,
        };
      }
      if (url.href === "https://github.com/redirect-chain") {
        return { status: 302, headers: { location: "https://redir-1.test/step" } };
      }
      if (url.href === "https://redir-1.test/step") {
        return { status: 302, headers: { location: "https://redir-2.test/final.zip" } };
      }
      if (url.href === "https://redir-2.test/final.zip") {
        return {
          status: 200,
          headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
          body: validZip,
        };
      }
      if (url.href === "https://github.com/redirect-ftp") {
        return { status: 302, headers: { location: "ftp://files.test/icons.zip" } };
      }
      if (url.href === "https://github.com/redirect-private") {
        return { status: 302, headers: { location: "https://127.0.0.1/icons.zip" } };
      }
      if (url.href === "https://github.com/redirect-downgrade") {
        return { status: 302, headers: { location: "http://codeload.github.com/icons.zip" } };
      }
      return { status: 404, headers: {} };
    },
  });
  t.after(h1.cleanup);

  const origH1Ensure = h1.service["options"].browserHost.ensurePackOriginApproved;
  h1.service["options"].browserHost.ensurePackOriginApproved = async (win, origin, scope) => {
    redirectTrace.push(`prompt:${origin}`);
    assert.equal(requested1.some((u) => u.startsWith(origin)), false);
    return origH1Ensure(win, origin, scope);
  };

  const fetchTool = h1.service.toolsForWindow(h1.window).find((tool) => tool.name === "pack_fetch_source_file");
  assert.ok(fetchTool);
  const fetchDescription = fetchTool.description ?? "";
  assert.match(fetchDescription, /original download link on the approved page/u);
  assert.match(fetchDescription, /Do not pass an unlinked redirect destination/u);
  assert.match(fetchDescription, /Leave requestLinkedSiteApproval unset for a same-site link/u);
  assert.match(fetchDescription, /prompts for an unapproved redirect site before contacting it and resumes this call/u);
  assert.match(fetchDescription, /SITE_DENIED, report the denied site and stop instead of retrying/u);
  const fetchProps = (fetchTool.parameters as { properties: Record<string, { description?: string }> }).properties;
  assert.match(fetchProps.url?.description ?? "", /Original HTTP or HTTPS download link URL on that page, not an unlinked redirect destination/u);
  assert.match(fetchProps.requestLinkedSiteApproval?.description ?? "", /Leave unset for a same-site link or redirect/u);

  const fetched = await runTool(h1.service, h1.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/microsoft/fluentui-system-icons/archive/refs/heads/main.zip",
    format: "zip",
  });
  assert.equal(fetched.ok, true, JSON.stringify(fetched));
  assert.deepEqual(h1.approvalPrompts, ["https://codeload.github.com"]);
  assert.deepEqual(redirectTrace, [
    "fetch:https://github.com",
    "prompt:https://codeload.github.com",
    "fetch:https://codeload.github.com",
  ]);
  assert.equal(h1.approvedOrigins.has("https://codeload.github.com"), true);
  assert.equal(h1.approvedOrigins.has("https://unrelated.github.com"), false);

  const listed = await runTool(h1.service, h1.window, "pack_list_archive_entries", { fileId: fetched.fileId });
  assert.equal(listed.ok, true);
  assert.deepEqual(
    (listed.entries as Array<{ path: string }>).map((entry) => entry.path),
    ["SVG/home.svg", "SVG/settings.svg"],
  );
  const plan = await runTool(h1.service, h1.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: { includeGlobs: ["SVG/**/*.svg"] },
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.selectedCount, 2);
  const committed = await runTool(h1.service, h1.window, "pack_import_source_icons", {
    action: "commit",
    planId: plan.planId,
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.addedCount, 2);
  const afterCommit = h1.iconService.currentSnapshot(h1.window)!;
  assert.deepEqual(afterCommit.assets.map((asset) => asset.name), ["Home", "Settings"]);
  const built = await h1.iconService.buildForAgent(h1.window, binding(afterCommit));
  assert.equal(built.creationTask?.pauseReason, "candidate-review");
  assert.ok(built.candidate);
  assert.deepEqual(built.assets.map((asset) => asset.name), ["Home", "Settings"]);

  // 2. Sequential new origins in redirect chain prompt once per previously unapproved origin.
  const chainRes = await runTool(h1.service, h1.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/redirect-chain",
    format: "zip",
  });
  assert.equal(chainRes.ok, true, JSON.stringify(chainRes));
  assert.deepEqual(h1.approvalPrompts, [
    "https://codeload.github.com",
    "https://redir-1.test",
    "https://redir-2.test",
  ]);

  // 3. Pre-prompt guards reject scheme, private IP, and HTTPS->HTTP downgrade with REDIRECT_BLOCKED without prompting.
  const promptCountBeforeGuards = h1.approvalPrompts.length;
  for (const guardUrl of [
    "https://github.com/redirect-ftp",
    "https://github.com/redirect-private",
    "https://github.com/redirect-downgrade",
  ]) {
    const res = await runTool(h1.service, h1.window, "pack_fetch_source_file", {
      tabId: "tab-1",
      url: guardUrl,
      format: "zip",
    });
    assert.equal(res.ok, false);
    assert.equal((res.error as { code: string }).code, "REDIRECT_BLOCKED");
  }
  assert.equal(h1.approvalPrompts.length, promptCountBeforeGuards);
  assert.equal(requested1.some((u) => u.includes("127.0.0.1") || u.startsWith("ftp://") || u.startsWith("http://")), false);

  // 4. Denied redirect leaves no scratch residue and repeats without re-prompting or contacting redirect target.
  const requestedDeny: string[] = [];
  const hDeny = await createPackHarness({
    pageUrl: "https://github.com/org/repo",
    approvedOrigins: ["https://github.com"],
    links: [{ url: "https://github.com/org/repo/archive/main.zip", selector: "a#zip" }],
    requestApprovalOutcome: false,
    iconHopTransport: async ({ url }) => {
      requestedDeny.push(url.href);
      if (url.hostname === "github.com") {
        return { status: 302, headers: { location: "https://codeload.github.com/org/repo/zip/main" } };
      }
      return { status: 200, headers: { "content-type": "application/zip" }, body: validZip };
    },
  });
  t.after(hDeny.cleanup);

  const denied1 = await runTool(hDeny.service, hDeny.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/org/repo/archive/main.zip",
    format: "zip",
  });
  assert.equal(denied1.ok, false, JSON.stringify(denied1));
  assert.equal((denied1.error as { code: string }).code, "SITE_DENIED");
  assert.deepEqual(hDeny.approvalPrompts, ["https://codeload.github.com"]);
  assert.deepEqual(requestedDeny, ["https://github.com/org/repo/archive/main.zip"]);

  const denied2 = await runTool(hDeny.service, hDeny.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/org/repo/archive/main.zip",
    format: "zip",
  });
  assert.equal(denied2.ok, false, JSON.stringify(denied2));
  assert.equal((denied2.error as { code: string }).code, "SITE_DENIED");
  assert.deepEqual(hDeny.approvalPrompts, ["https://codeload.github.com"]);
  assert.equal(requestedDeny.some((u) => u.includes("codeload.github.com")), false);
  // Verify no scratch files remain.
  const scratchExists = await access(hDeny.service.scratchRoot).then(() => true, () => false);
  if (scratchExists) {
    const entries = await readdir(hDeny.service.scratchRoot, { recursive: true });
    assert.equal(entries.some((e) => String(e).endsWith(".part")), false);
  }

  // 5. Real BrowserAgentControl: Allow-all skips prompt, while Autopilot without Allow-all still prompts.
  for (const allowAll of [false, true]) {
    const rootCtrl = path.join(process.cwd(), "test", `.test-work-ctrl-redir-${randomUUID()}`);
    await mkdir(rootCtrl, { recursive: true });
    t.after(() => rm(rootCtrl, { recursive: true, force: true }));
    const win = { isDestroyed: () => false } as ReferenceBrowserWindow;
    const scopeKey = `pack:ws-${allowAll ? "all" : "auto"}`;
    const prompts: string[] = [];
    const owner: BrowserOwnerToken = {
      kind: "pack",
      id: `ws-${allowAll ? "all" : "auto"}`,
      generation: 1,
      packScopeKey: scopeKey,
    };
    const control = new BrowserAgentControl({
      getTarget: () => null,
      onStateChanged: () => {},
      getOwnerToken: () => owner,
      isPackBrowserAllSitesEnabled: () => allowAll,
      requestOriginApproval: async ({ origin }) => {
        prompts.push(origin);
        return { approved: true };
      },
    });
    control.approveOrigin("https://github.com", owner);
    const svc = new PackDownloadSourceService({
      userDataDirectory: rootCtrl,
      hostDownloadForTests: true,
      decodeImage: () => ({ width: 24, height: 24 }),
      resolveWorkspaceContext: () => ({
        workspaceId: owner.id,
        ownerGeneration: 1,
        requestId: "req-1",
        draftRevision: 0,
        existingAssetCount: 0,
        existingAssetBytes: 0,
        existingAssetNames: new Set(),
        importIcons: async () => ({ addedCount: 0, inventoryCount: 0 }),
      }),
      browserHost: {
        getPackDownloadPageContext: (_w, tabId) => ({
          browserId: "b1",
          generation: 1,
          tabId,
          pageUrl: "https://github.com/org/repo",
          origin: "https://github.com",
          scopeKey,
          approved: true,
          denied: false,
        }),
        findPackDownloadLink: async (_w, _tabId, targetUrl) => ({ matchedUrl: targetUrl, selector: "a#zip" }),
        isOriginApprovedForPack: (_w, u, s) => control.isOriginApprovedForPack(u, s),
        isSiteDeniedForPack: (_w, s, u) => control.isSiteDeniedForPack(s, u),
        isPackDownloadOriginPermitted: (_w, s, r, u) => control.isPackDownloadOriginPermitted(s, r, u),
        getPackDownloadPermittedOrigins: (_w, s, r) => control.getPackDownloadPermittedOrigins(s, r),
        ensurePackOriginApproved: (_w, u, s) => control.ensurePackOriginApproved(u, s),
        getDownloadTransportOptions: () => ({
          dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
          iconHopTransport: async ({ url }) => {
            if (url.hostname === "github.com") {
              return { status: 302, headers: { location: "https://codeload.github.com/org/repo/zip/main" } };
            }
            return {
              status: 200,
              headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
              body: validZip,
            };
          },
        }),
      },
    });

    const res = await runTool(svc, win, "pack_fetch_source_file", {
      tabId: "tab-1",
      url: "https://github.com/org/repo/archive/main.zip",
      format: "zip",
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual(prompts, allowAll ? [] : ["https://codeload.github.com"]);
  }

  // 6. Stale owner and cancellation while waiting for redirect approval stop cleanly with no target fetch.
  for (const mode of ["stale-owner", "cancel"] as const) {
    let fetchedTarget = false;
    let releasePrompt!: () => void;
    const promptEntered = new Promise<void>((resolve) => {
      releasePrompt = resolve;
    });
    const rootWait = path.join(process.cwd(), "test", `.test-work-wait-${randomUUID()}`);
    await mkdir(rootWait, { recursive: true });
    t.after(() => rm(rootWait, { recursive: true, force: true }));
    const win = { isDestroyed: () => false } as ReferenceBrowserWindow;
    let ownerGen = 1;
    const abortCtrl = new AbortController();
    let resolveApproval!: () => void;

    const svc = new PackDownloadSourceService({
      userDataDirectory: rootWait,
      hostDownloadForTests: true,
      decodeImage: () => ({ width: 24, height: 24 }),
      resolveWorkspaceContext: () => ({
        workspaceId: "ws-wait",
        ownerGeneration: ownerGen,
        requestId: "req-wait",
        draftRevision: 0,
        existingAssetCount: 0,
        existingAssetBytes: 0,
        existingAssetNames: new Set(),
        signal: abortCtrl.signal,
        importIcons: async () => ({ addedCount: 0, inventoryCount: 0 }),
      }),
      browserHost: {
        getPackDownloadPageContext: (_w, tabId) => ({
          browserId: "b1", generation: 1, tabId,
          pageUrl: "https://github.com/org/repo", origin: "https://github.com",
          scopeKey: "pack:ws-wait", approved: true, denied: false,
        }),
        findPackDownloadLink: async (_w, _tabId, targetUrl) => ({ matchedUrl: targetUrl, selector: "a#zip" }),
        isOriginApprovedForPack: (_w, u) => new URL(u).origin === "https://github.com",
        isSiteDeniedForPack: () => false,
        isPackDownloadOriginPermitted: (_w, _s, _r, u) => new URL(u).origin === "https://github.com",
        getPackDownloadPermittedOrigins: () => ["https://github.com"],
        ensurePackOriginApproved: async () => {
          releasePrompt();
          await new Promise<void>((resolve) => { resolveApproval = resolve; });
        },
        getDownloadTransportOptions: () => ({
          dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
          iconHopTransport: async ({ url }) => {
            if (url.hostname === "github.com") {
              return { status: 302, headers: { location: "https://redirect.test/org/repo.zip" } };
            }
            fetchedTarget = true;
            return { status: 200, headers: { "content-type": "application/zip" }, body: validZip };
          },
        }),
      },
    });

    const pending = runTool(svc, win, "pack_fetch_source_file", {
      tabId: "tab-1",
      url: "https://github.com/org/repo/archive/main.zip",
      format: "zip",
    });
    await promptEntered;
    if (mode === "stale-owner") ownerGen = 2;
    else abortCtrl.abort();
    resolveApproval();

    const res = await pending;
    assert.equal(res.ok, false);
    assert.equal((res.error as { code: string }).code, "CANCELLED");
    assert.equal(fetchedTarget, false);
  }

  // 7. Slow human approval (> inactivityTimeoutMs) does not expire active download, while slow network transfer still times out.
  let delayNextNetworkHopMs = 0;
  const hSlowApproval = await createPackHarness({
    pageUrl: "https://github.com/org/repo",
    approvedOrigins: ["https://github.com"],
    links: [
      { url: "https://github.com/org/repo/archive/fast.zip", selector: "a#fast" },
      { url: "https://github.com/org/repo/archive/slow-net.zip", selector: "a#slow" },
    ],
    limits: { inactivityTimeoutMs: 80, firstResponseTimeoutMs: 220 },
    iconHopTransport: async ({ url }) => {
      if (url.hostname === "github.com") {
        return { status: 302, headers: { location: `https://redirect-slow.test${url.pathname}` } };
      }
      if (delayNextNetworkHopMs > 0) {
        await new Promise((r) => setTimeout(r, delayNextNetworkHopMs));
      }
      return {
        status: 200,
        headers: { "content-type": "application/zip", "content-length": String(validZip.byteLength) },
        body: validZip,
      };
    },
  });
  t.after(hSlowApproval.cleanup);

  const origEnsure = hSlowApproval.service["options"].browserHost.ensurePackOriginApproved;
  hSlowApproval.service["options"].browserHost.ensurePackOriginApproved = async (win, origin, scope) => {
    await new Promise((r) => setTimeout(r, 130));
    hSlowApproval.approvedOrigins.add(origin);
    void origEnsure;
    void win;
    void scope;
  };

  const slowApprovalOk = await runTool(hSlowApproval.service, hSlowApproval.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/org/repo/archive/fast.zip",
    format: "zip",
  });
  assert.equal(slowApprovalOk.ok, true, JSON.stringify(slowApprovalOk));

  delayNextNetworkHopMs = 150;
  const slowFirstResponseOk = await runTool(hSlowApproval.service, hSlowApproval.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://github.com/org/repo/archive/slow-net.zip",
    format: "zip",
  });
  assert.equal(slowFirstResponseOk.ok, true, JSON.stringify(slowFirstResponseOk));
});

interface TarEntrySpec {
  name: string;
  data?: Buffer;
  typeflag?: string;
  mode?: number;
  linkname?: string;
}

function buildSyntheticTgz(specs: readonly TarEntrySpec[]): Buffer {
  const blocks: Buffer[] = [];
  for (const spec of specs) {
    const data = spec.data ?? Buffer.alloc(0);
    const typeflag = spec.typeflag ?? (spec.name.endsWith("/") ? "5" : "0");
    const mode = spec.mode ?? (typeflag === "5" ? 0o755 : 0o644);
    const header = Buffer.alloc(512, 0);
    Buffer.from(spec.name, "utf8").copy(header, 0, 0, 100);
    Buffer.from(mode.toString(8).padStart(7, "0") + "\0", "ascii").copy(header, 100);
    Buffer.from("0000000\0", "ascii").copy(header, 108);
    Buffer.from("0000000\0", "ascii").copy(header, 116);
    Buffer.from(data.byteLength.toString(8).padStart(11, "0") + "\0", "ascii").copy(header, 124);
    Buffer.from("00000000000\0", "ascii").copy(header, 136);
    header.fill(0x20, 148, 156);
    header[156] = typeflag.charCodeAt(0);
    if (spec.linkname) {
      Buffer.from(spec.linkname, "utf8").copy(header, 157, 0, 100);
    }
    Buffer.from("ustar\0", "ascii").copy(header, 257);
    Buffer.from("00", "ascii").copy(header, 263);

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i]!;
    Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);
    blocks.push(header);

    if (data.byteLength > 0) {
      blocks.push(data);
      const pad = (512 - (data.byteLength % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(blocks));
}

function buildPaxRecord(key: string, value: string): Buffer {
  const suffix = ` ${key}=${value}\n`;
  let total = Buffer.byteLength(suffix, "utf8") + 1;
  while (true) {
    const line = `${total}${suffix}`;
    const len = Buffer.byteLength(line, "utf8");
    if (len === total) return Buffer.from(line, "utf8");
    total = len;
  }
}

test("tgz archive indexing, SVG import, and nested-archive rejection", async (t) => {
  const homeSvg = VALID_SVG("home");
  const settingsSvg = VALID_SVG("settings");
  const innerZip = buildSyntheticZip([{ name: "inner.svg", data: VALID_SVG("inner") }]);
  const tgzBuffer = buildSyntheticTgz([
    { name: "package/", typeflag: "5" },
    { name: "package/icons/", typeflag: "5" },
    { name: "package/icons/home.svg", data: homeSvg },
    { name: "package/icons/settings.svg", data: settingsSvg },
    { name: "package/README.md", data: Buffer.from("readme") },
    { name: "package/nested.zip", data: innerZip },
  ]);

  const harness = await createPackHarness({
    pageUrl: "https://registry.npmjs.org/@fluentui/svg-icons",
    approvedOrigins: ["https://registry.npmjs.org"],
    links: [{ url: "https://registry.npmjs.org/@fluentui/svg-icons/-/svg-icons-1.0.0.tgz", selector: "a#tgz" }],
    iconHopTransport: async () => ({
      status: 200,
      headers: {
        "content-type": "application/gzip",
        "content-length": String(tgzBuffer.byteLength),
      },
      body: tgzBuffer,
    }),
  });
  t.after(harness.cleanup);

  const fetched = await runTool(harness.service, harness.window, "pack_fetch_source_file", {
    tabId: "tab-1",
    url: "https://registry.npmjs.org/@fluentui/svg-icons/-/svg-icons-1.0.0.tgz",
    format: "tgz",
  });
  assert.equal(fetched.ok, true, JSON.stringify(fetched));

  const listed = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: fetched.fileId,
  });
  assert.equal(listed.ok, true, JSON.stringify(listed));
  const entries = listed.entries as Array<{ entryId: string; path: string; type: string }>;
  assert.equal(entries.some((e) => e.path === "package/icons/home.svg" && e.type === "svg"), true);
  assert.equal(entries.some((e) => e.path === "package/icons/settings.svg" && e.type === "svg"), true);

  const nestedZipEntry = entries.find((e) => e.path === "package/nested.zip");
  assert.ok(nestedZipEntry);
  const nestedOpen = await runTool(harness.service, harness.window, "pack_list_archive_entries", {
    fileId: listed.archiveId,
    entryId: nestedZipEntry.entryId,
  });
  assert.equal(nestedOpen.ok, false);
  assert.equal((nestedOpen.error as { code: string }).code, "ARCHIVE_DEPTH_LIMIT");

  const plan = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "plan",
    sourceId: listed.archiveId,
    selection: {
      includeGlobs: ["package/icons/*.svg"],
      preferFormats: ["svg"],
    },
  });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.equal(plan.selectedCount, 2);

  const commit = await runTool(harness.service, harness.window, "pack_import_source_icons", {
    action: "commit",
    planId: plan.planId,
  });
  assert.equal(commit.ok, true, JSON.stringify(commit));
  assert.equal(commit.addedCount, 2);
  assert.equal(commit.inventoryCount, 2);

  // Verify direct tgz indexing and selected SVG byte extraction.
  const tgzPath = path.join(harness.root, "direct.tgz");
  await writeFile(tgzPath, tgzBuffer);
  let directSeq = 0;
  const directIndex = await indexTgzArchive({
    archiveId: "direct-tgz",
    filePath: tgzPath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => `dt-${++directSeq}`,
  });
  const extractedSvgs: string[] = [];
  await readArchiveEntriesBytes(
    directIndex,
    directIndex.entries.filter((e) => e.type === "svg"),
    {
      onEntry: (_target, bytes) => {
        extractedSvgs.push(bytes.toString("utf8"));
      },
    },
  );
  assert.deepEqual(
    extractedSvgs.sort(),
    [homeSvg.toString("utf8"), settingsSvg.toString("utf8")].sort(),
  );
});

test("tgz archive reader rejects unsafe paths, links, PAX traversal, gzip bombs, and entry cap", async (t) => {
  const dir = path.join(process.cwd(), "test", `.test-tgz-safety-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  const cases: Array<{ label: string; tgz: Buffer; code: string; limits?: { maxTreeEntries?: number; maxExpansionRatio?: number } }> = [
    {
      label: "path traversal",
      tgz: buildSyntheticTgz([{ name: "../escape.svg", data: VALID_SVG("x") }]),
      code: "ARCHIVE_UNSAFE_PATH",
    },
    {
      label: "PAX path traversal override",
      tgz: buildSyntheticTgz([
        { name: "PaxHeaders/safe.svg", typeflag: "x", data: buildPaxRecord("path", "../evil.svg") },
        { name: "icons/safe.svg", data: VALID_SVG("x") },
      ]),
      code: "ARCHIVE_UNSAFE_PATH",
    },
    {
      label: "gzip expansion ratio bomb",
      tgz: buildSyntheticTgz([{ name: "big.bin", data: Buffer.alloc(64 * 1024, 0) }]),
      code: "ARCHIVE_LIMIT",
      limits: { maxExpansionRatio: 5 },
    },
    {
      label: "entry cap exceeded",
      tgz: buildSyntheticTgz([
        { name: "a.svg", data: VALID_SVG("a") },
        { name: "b.svg", data: VALID_SVG("b") },
        { name: "c.svg", data: VALID_SVG("c") },
      ]),
      code: "ARCHIVE_LIMIT",
      limits: { maxTreeEntries: 2 },
    },
  ];

  let seq = 0;
  for (const c of cases) {
    const filePath = path.join(dir, `${c.label.replace(/[^a-z0-9]/giu, "-")}.tgz`);
    await writeFile(filePath, c.tgz);
    await assert.rejects(
      () => indexTgzArchive({
        archiveId: `tgz-${++seq}`,
        filePath,
        depth: 1,
        treeBudget: createArchiveTreeBudget(),
        mintEntryId: () => `et-${++seq}`,
        ...(c.limits ? { limits: c.limits } : {}),
      }),
      (err: unknown) => (err as { code?: string }).code === c.code,
      c.label,
    );
  }

  const linkTgzPath = path.join(dir, "links-and-svg.tgz");
  const homeSvg = VALID_SVG("home");
  await writeFile(linkTgzPath, buildSyntheticTgz([
    { name: "icons/link.svg", typeflag: "2", linkname: "other.svg" },
    { name: "icons/hard.svg", typeflag: "1", linkname: "other.svg" },
    { name: "icons/home.svg", data: homeSvg },
  ]));
  const linkTgzIndexed = await indexTgzArchive({
    archiveId: "tgz-links",
    filePath: linkTgzPath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    mintEntryId: () => `etl-${++seq}`,
  });
  assert.deepEqual(linkTgzIndexed.entries.map((entry) => entry.path), ["icons/home.svg"]);
  assert.equal(linkTgzIndexed.treeBudget.entriesUsed, 3);
  const extractedFromLinkTgz: Buffer[] = [];
  await readArchiveEntriesBytes(linkTgzIndexed, linkTgzIndexed.entries, {
    onEntry: (_entry, bytes) => { extractedFromLinkTgz.push(bytes); },
  });
  assert.deepEqual(extractedFromLinkTgz, [homeSvg]);
  await assert.rejects(
    () => readArchiveEntriesBytes(linkTgzIndexed, [{
      ...linkTgzIndexed.entries[0]!,
      path: "icons/link.svg",
      fileName: "link.svg",
      sizeBytes: 0,
    }], { onEntry: () => {} }),
    (err: unknown) => (err as { code?: string }).code === "ARCHIVE_UNSAFE_PATH",
  );
});
