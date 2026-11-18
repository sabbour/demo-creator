import { isAbsolute, join } from "node:path";

export function packBuildWorkerEsbuildPath(runtimeDirectory: string, platform: string, arch: string): string {
  if (!isAbsolute(runtimeDirectory) || platform !== "win32" || arch !== "x64") {
    throw new Error("The Pack build worker requires the packaged Windows x64 compiler.");
  }
  return join(runtimeDirectory, "node_modules", "@esbuild", "win32-x64", "esbuild.exe");
}
