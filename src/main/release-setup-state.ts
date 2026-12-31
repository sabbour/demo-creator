import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import manifest from "../../scripts/windows-release/manifest.json";

export function releaseUserDataArguments(args: string[]): string[] {
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value?.startsWith("--user-data-dir=")) return [value];
    if (value === "--user-data-dir" && args[index + 1]) return [value, args[index + 1]!];
  }
  return [];
}

export function releaseSetupNeeded(root: string, pins = manifest): boolean {
  const resources = path.join(root, "resources");
  const matches = (directory: string, name: string, hash: string) => {
    const file = path.join(directory, name);
    return existsSync(file) && createHash("sha256").update(readFileSync(file)).digest("hex") === hash;
  };
  return Object.entries(pins.copilot.files).some(([name, hash]) =>
    !matches(path.join(resources, "copilot-runtime", "win32-x64"), name, hash)) ||
    Object.entries(pins.foundry.files).some(([name, hash]) =>
      !matches(path.join(resources, "app.asar.unpacked", "node_modules", "foundry-local-sdk", "prebuilds", "win32-x64"), name, hash));
}
