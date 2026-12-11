import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { DemoProject } from "../src/shared/model.js";
import type {
  PairRequest, VideoToolFileSnapshot, VideoToolPairGuard, VideoToolsPathHelper
} from "../src/main/video-tools-paths.js";

export async function makeTestDirectory(
  t?: Pick<TestContext, "after">,
  prefix = "demo-creator-test-",
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const directory = await mkdtemp(path.join(tmpdir(), prefix));
  const cleanup = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  };
  t?.after(cleanup);
  return {
    path: directory,
    cleanup,
  };
}

export function makeVideoToolPathHelper(options: {
  localAppDataPath: string;
  packageBuilds?: string[];
  packagesComplete?: boolean;
  packageIssue?: string;
  alias?: { path: string; target: string };
  onOpen?: (request: PairRequest) => void;
  onClose?: () => void;
}): VideoToolsPathHelper {
  return {
    async localAppDataPath() { return options.localAppDataPath; },
    async listWinGetBuilds() {
      return { names: [...(options.packageBuilds ?? [])], complete: options.packagesComplete ?? true,
        ...(options.packageIssue ? { issue: options.packageIssue } : {}) };
    },
    async openPair(request: PairRequest): Promise<VideoToolPairGuard> {
      options.onOpen?.(request);
      if (request.kind === "winget-alias" && !options.alias) {
        throw Object.assign(new Error("No synthetic WinGet alias exists."), { code: "absent" });
      }
      const discoveredPath = request.kind === "winget-alias" ? options.alias!.path : request.ffmpegPath;
      const ffmpegPath = request.kind === "winget-alias" ? options.alias!.target : request.ffmpegPath;
      const paths = [ffmpegPath, path.join(path.dirname(ffmpegPath), "ffprobe.exe")] as const;
      const snapshots: [VideoToolFileSnapshot, VideoToolFileSnapshot] = await Promise.all(paths.map(async (file, index) => {
        try {
          const info = await lstat(file);
          if (!info.isFile() || info.isSymbolicLink() || !info.size) {
            throw Object.assign(new Error("A synthetic decoder file is unsafe."), { code: "unsafe" });
          }
          return {
            name: index === 0 ? "ffmpeg.exe" : "ffprobe.exe",
            volumeId: String(info.dev), fileId: String(info.ino), byteLength: info.size
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            throw Object.assign(new Error("A synthetic decoder file is absent."), { code: "absent" });
          }
          throw error;
        }
      })) as [VideoToolFileSnapshot, VideoToolFileSnapshot];
      let closed = false;
      const checkPair = async () => {
        if (closed) throw new Error("Synthetic guard is closed.");
        const current = await Promise.all(paths.map((file) => lstat(file)));
        current.forEach((info, index) => {
          if (!info.isFile() || info.isSymbolicLink() || String(info.dev) !== snapshots[index]!.volumeId ||
              String(info.ino) !== snapshots[index]!.fileId || info.size !== snapshots[index]!.byteLength) {
            throw Object.assign(new Error("A synthetic decoder identity changed."), { code: "unsafe" });
          }
        });
      };
      return {
        actualPaths: [...paths],
        discoveredPath,
        aliasPath: request.kind === "winget-alias" ? options.alias!.path : null,
        files: snapshots,
        checkPair,
        async hashPair() {
          await checkPair();
          const result = await Promise.all(paths.map(async (file) => {
            const bytes = await readFile(file);
            return { sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
          }));
          await checkPair();
          return result as [{ sha256: string; byteLength: number }, { sha256: string; byteLength: number }];
        },
        async close() {
          if (closed) return;
          closed = true;
          options.onClose?.();
        }
      };
    }
  };
}

export function sampleProject(): DemoProject {
  return {
    schemaVersion: 1,
    id: "project-1",
    name: "Sample project",
    description: "A sample project description.",
    references: [],
    editions: [
      {
        schemaVersion: 1,
        id: "edition-1",
        name: "Main edition",
        referenceIds: [],
        reviewState: "draft",
        story: {
          cues: [
            {
              id: "cue-1",
              narration: "Introduce the product.",
              actions: [
                { id: "action-1", kind: "click", summary: "Open the overview." }
              ]
            }
          ]
        }
      }
    ]
  };
}
