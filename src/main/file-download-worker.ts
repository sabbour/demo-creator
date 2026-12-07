import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import { createWriteStream } from "node:fs";
import { rename } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  createArchiveTreeBudget,
  indexTgzArchive,
  indexZipArchive,
  readArchiveEntriesBytes,
} from "./archive-reader.js";

type Request = {
  url: string;
  format: "zip" | "tgz" | "svg" | "png" | "webp" | "jpeg";
  maxBytes: number;
  outputPath: string;
};

const mode = process.argv[2];
if (mode !== "download" && mode !== "inspect-archive" && mode !== "extract-archive") {
  process.stderr.write("The fixed file sandbox command is invalid.\n");
  process.exitCode = 1;
} else {
  void (mode === "download" ? main() : archiveMain(mode)).catch((error: unknown) => {
    write({ kind: "failure", message: error instanceof Error ? error.message : "The sandbox download failed." });
    process.exitCode = 1;
  });
}

async function archiveMain(action: "inspect-archive" | "extract-archive"): Promise<void> {
  const request = await readLine<{
    format: "zip" | "tgz";
    paths?: string[];
    limits?: {
      maxZipDownloadBytes?: number;
      maxTreeEntries?: number;
      maxTreeExpandedBytes?: number;
      maxEntryExpandedBytes?: number;
      maxExpansionRatio?: number;
      maxArchiveLevels?: number;
    };
  }>();
  const filePath = path.join(process.cwd(), "source.bin");
  const index = request.format === "tgz"
    ? await indexTgzArchive({
      archiveId: "archive", filePath, depth: 1, treeBudget: createArchiveTreeBudget(),
      mintEntryId: (() => { let id = 0; return () => `entry-${++id}`; })(),
      ...(request.limits ? { limits: request.limits } : {}),
    })
    : await indexZipArchive({
      archiveId: "archive", filePath, depth: 1, treeBudget: createArchiveTreeBudget(),
      mintEntryId: (() => { let id = 0; return () => `entry-${++id}`; })(),
      ...(request.limits ? { limits: request.limits } : {}),
    });
  if (action === "inspect-archive") {
    write({ kind: "result", archive: {
      entries: index.entries,
      entriesUsed: index.treeBudget.entriesUsed,
      declaredExpandedBytesUsed: index.treeBudget.declaredExpandedBytesUsed,
      streamedBytesUsed: index.treeBudget.streamedBytesUsed,
    } });
    return;
  }
  const selected = (request.paths ?? []).map((entryPath) => {
    const entry = index.entriesByPath.get(entryPath);
    if (!entry) throw new Error("A selected archive path does not exist.");
    return entry;
  });
  const outputs: Array<{ path: string; file: string; sizeBytes: number }> = [];
  await readArchiveEntriesBytes(index, selected, {
    onEntry: async (entry, bytes) => {
      const file = `output-${outputs.length}.bin`;
      await writeFile(path.join(process.cwd(), file), bytes, { flag: "wx", mode: 0o600 });
      outputs.push({ path: entry.path, file, sizeBytes: bytes.byteLength });
    },
  });
  await writeFile(path.join(process.cwd(), "manifest.json"), JSON.stringify(outputs), { mode: 0o600 });
  write({ kind: "result", archive: { outputCount: outputs.length } });
}

async function main(): Promise<void> {
  const request = await readLine<Request>();
  let current = new URL(request.url);
  let sawHttps = false;
  let redirect = false;
  for (let hop = 0; hop <= 5; hop++) {
    if (!["http:", "https:"].includes(current.protocol) || current.username || current.password) {
      throw new Error("The sandbox download URL is invalid.");
    }
    if (sawHttps && current.protocol === "http:") {
      throw new Error("The sandbox download attempted an HTTPS downgrade.");
    }
    write({
      kind: "origin",
      request: {
        url: current.href,
        origin: current.origin,
        hostname: current.hostname,
        redirect,
      },
    });
    const decision = await readLine<{ approved: boolean }>();
    if (!decision.approved) throw Object.assign(new Error("The download origin was not approved."), { code: "SOURCE_NOT_APPROVED" });
    const address = await resolvePublicAddress(current.hostname);
    if (current.protocol === "https:") sawHttps = true;
    const response = await fetchHop(current, address, request, hop === 5);
    if (response.location) {
      current = new URL(response.location, current);
      redirect = true;
      continue;
    }
    write({
      kind: "result",
      result: {
        finalUrl: current.href,
        sizeBytes: response.sizeBytes,
        sha256: response.sha256,
      },
    });
    return;
  }
  throw new Error("The sandbox download exceeded the redirect limit.");
}

async function fetchHop(
  url: URL,
  address: { address: string; family: number },
  request: Request,
  rejectRedirect: boolean,
): Promise<{ location?: string; sizeBytes: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_hostname, options, callback) => {
      if (typeof options === "object" && options.all) callback(null, [address]);
      else callback(null, address.address, address.family);
    };
    const req = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET",
      agent: false,
      lookup,
      headers: {
        "User-Agent": "Demo Creator sandbox download",
        "Accept-Encoding": "identity",
      },
    }, async (res) => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        res.resume();
        if (rejectRedirect || !res.headers.location) {
          reject(new Error("The sandbox download exceeded the redirect limit."));
          return;
        }
        resolve({ location: res.headers.location, sizeBytes: 0, sha256: "" });
        return;
      }
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`The sandbox download failed with HTTP ${status}.`));
        return;
      }
      if (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity") {
        res.resume();
        reject(new Error("Compressed HTTP transfer encodings are not supported."));
        return;
      }
      const declared = Number(res.headers["content-length"] ?? 0);
      const totalBytes = Number.isFinite(declared) && declared > 0 ? declared : undefined;
      if (Number.isFinite(declared) && declared > request.maxBytes) {
        res.resume();
        reject(new Error("The sandbox download exceeds its byte limit."));
        return;
      }
      const hash = createHash("sha256");
      let size = 0;
      const part = `${request.outputPath}.part`;
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.byteLength;
          if (size > request.maxBytes) {
            callback(new Error("The sandbox download exceeds its byte limit."));
            return;
          }
          hash.update(chunk);
          writeProgress(size, totalBytes);
          callback(null, chunk);
        },
      });
      try {
        await pipeline(res, limit, createWriteStream(part, { flags: "wx", mode: 0o600 }));
        await rename(part, request.outputPath);
        const header = String(res.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
        if (!validResponse(request.format, header)) throw new Error("The downloaded file type is not supported.");
        resolve({ sizeBytes: size, sha256: hash.digest("hex") });
      } catch (error) {
        reject(error);
      }
    });
    req.setTimeout(120_000, () => req.destroy(new Error("The sandbox download timed out.")));
    req.once("error", reject);
    req.end();
  });
}

function validResponse(format: Request["format"], contentType: string): boolean {
  if (format === "zip") return ["application/zip", "application/x-zip-compressed", "application/octet-stream"].includes(contentType);
  if (format === "tgz") return ["application/gzip", "application/x-gzip", "application/octet-stream"].includes(contentType);
  return contentType === (format === "svg" ? "image/svg+xml"
    : format === "jpeg" ? "image/jpeg" : `image/${format}`);
}

async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: number }> {
  const literal = isIP(hostname);
  const values = literal
    ? [{ address: hostname, family: literal }]
    : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!values.length || values.some((value) => !isPublicAddress(value.address))) {
    throw new Error("The sandbox download host did not resolve to a public address.");
  }
  return values[0]!;
}

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a! >= 224 ||
      (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168));
  }
  if (isIP(address) !== 6) return false;
  const ip = address.toLowerCase();
  return !(ip === "::1" || ip === "::" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe8") ||
    ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb") || ip.startsWith("ff"));
}

function write(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

let lastProgressAt = 0;
function writeProgress(bytes: number, totalBytes?: number): void {
  const now = Date.now();
  if (now - lastProgressAt < 100 && (totalBytes === undefined || bytes < totalBytes)) return;
  lastProgressAt = now;
  write({
    kind: "progress",
    progress: {
      phase: "downloading",
      bytes,
      ...(totalBytes === undefined ? {} : {
        totalBytes,
        percent: Math.min(100, Math.floor(bytes * 100 / totalBytes)),
      }),
    },
  });
}

let input = Buffer.alloc(0);
const waiters: Array<(value: string) => void> = [];
process.stdin.on("data", (chunk: Buffer) => {
  input = Buffer.concat([input, chunk]);
  for (;;) {
    const end = input.indexOf("\n");
    if (end < 0) break;
    waiters.shift()?.(input.subarray(0, end).toString("utf8"));
    input = input.subarray(end + 1);
  }
});

async function readLine<T>(): Promise<T> {
  const line = await new Promise<string>((resolve) => {
    const end = input.indexOf("\n");
    if (end >= 0) {
      const line = input.subarray(0, end).toString("utf8");
      input = input.subarray(end + 1);
      resolve(line);
    } else {
      waiters.push(resolve);
    }
  });
  return JSON.parse(line) as T;
}
