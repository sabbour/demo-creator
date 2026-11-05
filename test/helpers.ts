import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { DemoProject } from "../src/shared/model.js";

const dataRoot = path.join(process.cwd(), "test", ".test-data");

export async function makeTestDirectory(): Promise<{ path: string; cleanup: () => Promise<void> }> {
  await mkdir(dataRoot, { recursive: true });
  const directory = path.join(dataRoot, randomUUID());
  await mkdir(directory);
  return {
    path: directory,
    cleanup: () => rm(directory, { recursive: true, force: true })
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
