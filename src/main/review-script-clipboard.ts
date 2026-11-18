import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { actionKinds, type ActionKind } from "../shared/model.js";
import {
  reviewScriptClipboardChannel,
  type ReviewScriptPayload
} from "../shared/ipc.js";

type ReviewClipboard = {
  write?: (data: { html: string; text: string }) => void | Promise<void>;
  writeText: (text: string) => void | Promise<void>;
};

const actionLabels: Record<ActionKind, string> = {
  click: "Click",
  type: "Type",
  select: "Select",
  scroll: "Scroll",
  altTab: "AltTab",
  zoom: "Zoom",
  hover: "Hover",
  hold: "Hold"
};

function isRecordWithKeys(
  value: unknown,
  required: string[],
  optional: string[] = []
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    keys.every((key) => typeof key === "string" && allowed.has(key));
}

function validateReviewScriptPayload(value: unknown): ReviewScriptPayload {
  if (!isRecordWithKeys(value, ["projectName", "editionName", "cues"]) ||
      typeof value.projectName !== "string" ||
      typeof value.editionName !== "string" ||
      !Array.isArray(value.cues) ||
      value.cues.length === 0) {
    throw new Error("The review script is unavailable or invalid.");
  }

  for (const cue of value.cues) {
    if (!isRecordWithKeys(cue, ["narration", "actions"]) ||
        typeof cue.narration !== "string" ||
        !Array.isArray(cue.actions)) {
      throw new Error("The review script is unavailable or invalid.");
    }

    for (const action of cue.actions) {
      if (!isRecordWithKeys(action, ["kind", "summary"], ["target"]) ||
          typeof action.kind !== "string" ||
          !(actionKinds as readonly string[]).includes(action.kind) ||
          typeof action.summary !== "string" ||
          ("target" in action && typeof action.target !== "string")) {
        throw new Error("The review script is unavailable or invalid.");
      }
    }
  }

  return value as unknown as ReviewScriptPayload;
}

function displayedText(value: string): string {
  return value.length === 0 ? "(empty)" : value;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
}

function htmlText(value: string): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, "<br>");
}

export function formatReviewScript(value: unknown): { html: string; text: string } {
  const payload = validateReviewScriptPayload(value);
  const html = [
    `<h1>${htmlText(displayedText(payload.projectName))}</h1>`,
    `<p><strong>Edition:</strong> ${htmlText(displayedText(payload.editionName))}</p>`
  ];
  const text = [
    displayedText(payload.projectName),
    `Edition: ${displayedText(payload.editionName)}`
  ];

  payload.cues.forEach((cue, cueIndex) => {
    const cueNumber = cueIndex + 1;
    html.push(
      `<h2>Cue ${cueNumber}</h2>`,
      "<p><strong>Narration</strong></p>",
      `<p>${htmlText(displayedText(cue.narration))}</p>`,
      "<p><strong>Planned actions</strong></p>"
    );
    text.push(
      "",
      `Cue ${cueNumber}`,
      "Narration",
      displayedText(cue.narration),
      "",
      "Planned actions"
    );

    if (cue.actions.length === 0) {
      html.push("<p>No planned actions.</p>");
      text.push("No planned actions.");
      return;
    }

    html.push("<ol>");
    cue.actions.forEach((action, actionIndex) => {
      const actionNumber = actionIndex + 1;
      html.push(
        "<li>",
        `<p><strong>Action type:</strong> ${actionLabels[action.kind]}</p>`
      );
      text.push(
        ...(actionIndex === 0 ? [] : [""]),
        `Action ${actionNumber}`,
        `Action type: ${actionLabels[action.kind]}`
      );
      if (action.target?.trim()) {
        html.push(`<p><strong>Target:</strong> ${htmlText(action.target)}</p>`);
        text.push(`Target: ${action.target}`);
      }
      html.push(`<p><strong>Action summary:</strong> ${htmlText(displayedText(action.summary))}</p>`, "</li>");
      text.push(`Action summary: ${displayedText(action.summary)}`);
    });
    html.push("</ol>");
  });

  return { html: html.join(""), text: text.join("\n") };
}

export function registerReviewScriptClipboardHandler(
  ipcMain: Pick<IpcMain, "handle">,
  requireTrusted: (event: IpcMainInvokeEvent) => unknown,
  clipboard: ReviewClipboard,
  authorize: () => Promise<void> = async () => {},
  recordOutcome: (outcome: "succeeded" | "failed") => Promise<void> = async () => {}
): void {
  ipcMain.handle(reviewScriptClipboardChannel, async (event, value: unknown) => {
    requireTrusted(event);
    const { html, text } = formatReviewScript(value);
    await authorize();
    requireTrusted(event);
    let formatted = false;
    if (typeof clipboard.write === "function") {
      try {
        await clipboard.write({ html, text });
        formatted = true;
      } catch {
        // Fall through to the same captured text if rich clipboard writing is unavailable.
      }
    }
    if (!formatted) {
      try { await clipboard.writeText(text); }
      catch (error) { await recordOutcome("failed"); throw error; }
    }
    await recordOutcome("succeeded");
    return { kind: formatted ? "formatted" : "plain" } as const;
  });
}
