export function selectPackPreviewBuildOutputs<T extends { path: string }>(
  outputs: readonly T[],
  entryPath: string,
): T[] {
  return outputs.filter((output) =>
    output.path === entryPath ||
    output.path === entryPath.replace(/\.js$/u, ".css") ||
    output.path.startsWith("build/chunk-"));
}
