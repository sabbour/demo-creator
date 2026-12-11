import { readFile } from "node:fs/promises";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts\\analyze-copilot-diagnostics.mjs <copilot.jsonl> [start] [end]");
  process.exitCode = 1;
} else {
  const start = process.argv[3] ? Date.parse(process.argv[3]) : Number.NEGATIVE_INFINITY;
  const end = process.argv[4] ? Date.parse(process.argv[4]) : Number.POSITIVE_INFINITY;
  const records = (await readFile(file, "utf8")).trim().split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((record) => {
      const time = Date.parse(record.timestamp);
      return time >= start && time <= end;
    });
  const tools = records.filter((record) => record.event === "copilot-tool-call");
  const intervals = tools.map((record) => {
    const ended = Date.parse(record.timestamp);
    return [Math.max(start, ended - record.durationMs), Math.min(end, ended)];
  }).filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((left, right) => left[0] - right[0]);
  let toolWallMs = 0;
  let current;
  for (const interval of intervals) {
    if (!current) current = interval;
    else if (interval[0] <= current[1]) current[1] = Math.max(current[1], interval[1]);
    else {
      toolWallMs += current[1] - current[0];
      current = interval;
    }
  }
  if (current) toolWallMs += current[1] - current[0];
  const providerCalls = records.filter((record) => record.event === "copilot-model-usage");
  const tokens = {
    input: providerCalls.reduce((sum, record) => sum + (record.inputTokens ?? 0), 0),
    output: providerCalls.reduce((sum, record) => sum + (record.outputTokens ?? 0), 0),
    cachedInput: providerCalls.reduce((sum, record) => sum + (record.cachedInputTokens ?? 0), 0),
    reasoning: providerCalls.reduce((sum, record) => sum + (record.reasoningTokens ?? 0), 0),
    unavailable: providerCalls.filter((record) =>
      record.inputTokens === null || record.outputTokens === null).length,
  };
  const resultChars = tools.reduce((sum, record) => sum + record.resultChars, 0);
  const requestStarts = records.filter((record) => record.event === "copilot-request-start");
  const first = requestStarts.at(0)?.timestamp ?? records.at(0)?.timestamp;
  const last = records.at(-1)?.timestamp;
  const wallMs = first && last ? Math.max(0, Date.parse(last) - Date.parse(first)) : 0;
  console.log(JSON.stringify({
    first,
    last,
    wallTimeMs: wallMs,
    toolWallTimeMs: toolWallMs,
    outsideToolCallsMs: Math.max(0, wallMs - toolWallMs),
    summedToolTimeMs: tools.reduce((sum, record) => sum + record.durationMs, 0),
    toolCalls: tools.length,
    resultChars,
    resultCharsPerTool: tools.length ? resultChars / tools.length : 0,
    providerCalls: providerCalls.length,
    providerTokens: tokens,
  }, null, 2));
}
