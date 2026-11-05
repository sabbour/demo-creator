import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractLocalVideoEvidence } from "../src/main/video-context.js";

async function main() {
  const [source, tools, output] = process.argv.slice(2);
  if (!source || !tools || !output || ![source, tools, output].every(path.isAbsolute)) {
    throw new Error("Provide explicit absolute input, fixed tool directory, and new evidence output directory.");
  }
  const evidence = await extractLocalVideoEvidence(source, {
    sourceSha256: createHash("sha256").update(await readFile(source)).digest("hex"),
    toolDirectory: tools, workDirectory: path.join(path.dirname(output), "local-video-work"), outputDirectory: output,
    packaged: false, binding: { resourceId: "explicit-local-evaluation", projectPath: source, projectVersion: "local-only" },
    assertCurrent: async () => {}
  });
  const summary = {
    sourceSha256: evidence.sourceSha256, duration: evidence.probe.duration,
    changeCandidates: evidence.candidates.length,
    topChanges: [...evidence.candidates].sort((a, b) => b.score - a.score).slice(0, 10),
    comparison: evidence.comparison,
    ocrSamples: evidence.frames.filter((frame) => frame.method === "adaptive").map((frame) => ({
      timestamp: frame.timestampSeconds, words: frame.ocr.slice(0, 50).map((word) => word.text).join(" "),
      crop: frame.crop?.file
    })),
    audio: evidence.audio, measurements: evidence.measurements,
    quality: "Automatic candidates only; no reviewer-labelled transition recall or OCR error-rate claim. No cloud requests.",
    packagedGate: "Local existing GPL build evaluated only. Distribution approval remains false."
  };
  await writeFile(path.join(output, "quality-summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
