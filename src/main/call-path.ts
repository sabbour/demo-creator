/** Returns the function names of a stack trace, without file paths, for lifecycle diagnostics. */
export function callPathOf(stack: string | undefined, limit = 12): string {
  return (stack ?? "").split("\n").slice(1)
    .map((line) => /^\s*at (?:async )?([^\s(]+)/u.exec(line)?.[1] ?? "")
    .filter((name) => name && name !== "callPathOf" && !name.includes(":") && !name.includes("\\") && !name.includes("/"))
    .slice(0, limit)
    .join(" < ");
}
