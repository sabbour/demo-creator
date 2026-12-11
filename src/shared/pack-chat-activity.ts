import { z } from "zod";
import { packWorkspaceBindingSchemaV1, type PackWorkspaceBindingV1 } from "./pack-creator.js";
import { packIdSchema, packRevisionSchema } from "./packs.js";
import {
  chatToolExecutionContextSchema,
  type ChatStreamEvent,
  type ChatTaskBinding,
  type ChatToolExecutionContext,
} from "./chat-stream.js";

const maxActivityTextLength = 160;
const maxToolCallIdLength = 128;
const maxTrackedTools = 50;
const maxTrackedSkills = 20;
const validSkillNamePattern = /^[a-z0-9-]+$/u;

export function sanitizePackChatSkillName(skillName: unknown): string | undefined {
  if (typeof skillName !== "string") return undefined;
  const cleaned = skillName.trim();
  if (!cleaned || cleaned.length > maxToolCallIdLength || !validSkillNamePattern.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

const trustedToolLabels: Record<string, string> = {
  browser_snapshot: "Inspecting shared page",
  browser_explore: "Exploring shared page",
  canvas_list_capabilities: "Inspecting Canvas actions",
  canvas_get_state: "Reading Canvas state",
  canvas_invoke_action: "Updating Canvas",
  director_get_work_state: "Checking workspace state",
  director_coordinate_request: "Delegating request to owner",
  director_propose_worker_plan: "Planning worker tasks",
  director_report_status: "Reporting task progress",
  browser_open_tab: "Opening target tab",
  browser_list_tabs: "Listing target tabs",
  browser_switch_tab: "Switching target tab",
  browser_close_tab: "Closing target tab",
  browser_icon_candidates: "Finding icons on page",
  browser_discover_icon_inventory: "Discovering icon library",
  browser_list_viewports: "Listing page viewports",
  browser_set_viewport: "Changing browser viewport",
  browser_screenshot: "Capturing browser screenshot",
  browser_click: "Clicking page element",
  browser_type: "Entering text on page",
  browser_press: "Pressing key on page",
  browser_hover: "Hovering over element",
  browser_select: "Selecting page option",
  browser_scroll: "Scrolling shared page",
  browser_scroll_to_element: "Scrolling to element",
  browser_navigate: "Opening page in browser",
  browser_state: "Reading browser state",
  browser_read_page: "Reading page details",
  browser_viewport_screenshot: "Capturing viewport screenshot",
  browser_component_styles: "Reading component styles",
  browser_component_fonts: "Reading component fonts",
  browser_component_snapshot: "Measuring component structure",
  browser_component_state: "Inspecting component state",
  browser_component_breakpoints: "Measuring responsive breakpoints",
  browser_component_css: "Reading source CSS rules",
  browser_compare_component_screenshots: "Comparing component screenshots",
  browser_compare_pattern_screenshots: "Comparing pattern screenshots",
  pack_fetch_source_file: "Downloading icon source",
  pack_list_archive_entries: "Checking icon archive",
  pack_import_source_icons: "Importing selected icons",
  pack_list_dependency_choices: "Listing accepted icon Packs",
  pack_propose_dependency_pin: "Pinning icon Pack dependency",
  pack_search_dependency_icons: "Searching pinned icon library",
  pack_workspace_list: "Listing Pack files",
  pack_workspace_read: "Reading Pack file",
  pack_workspace_write: "Writing Pack file",
  pack_component_write: "Saving component record",
  pack_component_remove: "Removing component record",
  pack_pattern_write: "Saving page pattern",
  pack_pattern_remove: "Removing page pattern",
  pack_record_schema: "Reading record schema",
  pack_capture_evidence: "Capturing evidence",
  pack_evidence_list: "Listing Pack evidence",
  pack_evidence_read: "Reading Pack evidence",
  pack_workspace_run: "Running Pack script",
  pack_inventory_status: "Checking icon inventory",
  pack_download_icons: "Downloading icon Pack",
  pack_request_download: "Requesting icon download",
  pack_build: "Building Pack",
};

const secretReplacementPatterns: RegExp[] = [
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/giu,
  /\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{12,})\b/gu,
  /\b(?:sk-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{8,}|AIza[0-9A-Za-z_-]{12,})\b/gu,
  /(https?:\/\/)([^/\s@:]+):([^/\s@]+)@/giu,
];

const keySecretPattern =
  /\b(password|secret|token|api[-_]?key|authorization|cookie)\s*([:=])\s*([^\s,;]+)/giu;

export function trustedPackChatToolLabel(toolName: unknown): string {
  if (typeof toolName !== "string") return "Running tool";
  return trustedToolLabels[toolName.trim()] ?? "Running tool";
}

export function isKnownPackChatHostTool(toolName: unknown): boolean {
  if (typeof toolName !== "string") return false;
  return Object.hasOwn(trustedToolLabels, toolName.trim());
}

/** Returns the short, sanitized failure reason from a known host tool, or undefined. */
export function packChatToolFailureReason(toolName: unknown, failure: unknown): string | undefined {
  if (!isKnownPackChatHostTool(toolName) || typeof failure !== "string") return undefined;
  let text = failure.trim();
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as { error?: { message?: unknown } };
      if (typeof parsed.error?.message === "string") text = parsed.error.message;
    } catch {
      // Keep the plain text.
    }
  }
  text = text.replace(/^The browser action failed:\s*/u, "");
  return sanitizePackChatActivityText(text);
}

export function extractStructuredPackChatToolProgress(
  toolName: unknown,
  structuredContent: unknown,
): { completed: number; total?: number; unit?: "bytes" } | undefined {
  if (!isKnownPackChatHostTool(toolName)) return undefined;
  if (!structuredContent || typeof structuredContent !== "object" || Array.isArray(structuredContent)) {
    return undefined;
  }
  const record = structuredContent as Record<string, unknown>;
  const completed = record.completed;
  const total = record.total;
  if (toolName === "pack_fetch_source_file" &&
      typeof completed === "number" &&
      Number.isInteger(completed) &&
      completed >= 0 &&
      (total === undefined || typeof total === "number" && Number.isInteger(total) &&
        total > 0 && completed <= total)) {
    return {
      completed,
      ...(total === undefined ? {} : { total }),
      unit: "bytes",
    };
  }
  if (
    typeof completed !== "number" ||
    typeof total !== "number" ||
    !Number.isInteger(completed) ||
    !Number.isInteger(total) ||
    completed < 0 ||
    total <= 0 ||
    completed > total
  ) {
    return undefined;
  }
  return { completed, total };
}

export function sanitizePackChatToolCallId(toolCallId: unknown): string | undefined {
  if (typeof toolCallId !== "string") return undefined;
  const cleaned = toolCallId.replace(/[\u0000-\u001f\u007f]/gu, "").trim();
  if (!cleaned || cleaned.length > maxToolCallIdLength) return undefined;
  return cleaned;
}

export function sanitizePackChatActivityText(
  text: unknown,
  maxLength = maxActivityTextLength,
): string | undefined {
  if (typeof text !== "string") return undefined;
  let cleaned = text.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (!cleaned) return undefined;

  cleaned = cleaned.replace(
    /(https?:\/\/)([^/\s@:]+):([^/\s@]+)@/giu,
    "$1[redacted]@",
  );
  for (const pattern of secretReplacementPatterns) {
    if (pattern.source.includes("@")) continue;
    cleaned = cleaned.replace(pattern, (match, schemeOrAuth?: string) => {
      if (typeof schemeOrAuth === "string" && /^(Bearer|Basic)$/iu.test(schemeOrAuth)) {
        return `${schemeOrAuth} [redacted]`;
      }
      return "[redacted]";
    });
  }
  cleaned = cleaned.replace(keySecretPattern, "$1$2[redacted]");
  cleaned = cleaned.trim();
  if (!cleaned) return undefined;

  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export const packChatActivityScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("intake"),
    intakeId: packIdSchema,
    intakeRevision: packRevisionSchema,
  }),
  z.strictObject({
    kind: z.literal("workspace"),
    workspaceKind: z.enum(["components", "icons"]),
    binding: packWorkspaceBindingSchemaV1,
  }),
]);
export type PackChatActivityScope = z.infer<typeof packChatActivityScopeSchema>;

const boundedActivityTextSchema = z.string().min(1).max(maxActivityTextLength);
const boundedToolCallIdSchema = z.string().min(1).max(maxToolCallIdLength);

export const packChatActivityPayloadSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start") }),
  z.strictObject({ type: z.literal("intent"), intent: boundedActivityTextSchema }),
  z.strictObject({
    type: z.literal("tool-start"),
    toolCallId: boundedToolCallIdSchema,
    label: boundedActivityTextSchema,
    executionContext: chatToolExecutionContextSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("tool-progress"),
    toolCallId: boundedToolCallIdSchema,
    completed: z.number().int().nonnegative(),
    total: z.number().int().positive().optional(),
    unit: z.literal("bytes").optional(),
  }),
  z.strictObject({
    type: z.literal("tool-status"),
    toolCallId: boundedToolCallIdSchema,
    message: boundedActivityTextSchema,
  }),
  z.strictObject({
    type: z.literal("tool-complete"),
    toolCallId: boundedToolCallIdSchema,
    success: z.boolean(),
    reason: boundedActivityTextSchema.optional(),
    executionContext: chatToolExecutionContextSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("skill-invoked"),
    skillName: z.string().regex(/^[a-z0-9-]+$/u).max(maxToolCallIdLength),
  }),
  z.strictObject({ type: z.literal("complete") }),
  z.strictObject({ type: z.literal("error") }),
  z.strictObject({ type: z.literal("stopped") }),
]);
export type PackChatActivityPayload = z.infer<typeof packChatActivityPayloadSchema>;

export type PackChatActivityUpdate =
  | { type: "intent"; intent: string }
  | { type: "tool-start"; toolCallId: string; label: string; executionContext?: ChatToolExecutionContext }
  | { type: "tool-progress"; toolCallId: string; completed: number; total?: number; unit?: "bytes" }
  | { type: "tool-status"; toolCallId: string; message: string }
  | { type: "tool-complete"; toolCallId: string; success: boolean; reason?: string; executionContext?: ChatToolExecutionContext }
  | { type: "skill-invoked"; skillName: string };

export const packChatActivityEventSchema = z.intersection(
  z.strictObject({
    requestId: packIdSchema,
    sequence: z.number().int().positive(),
    scope: packChatActivityScopeSchema,
  }),
  packChatActivityPayloadSchema,
);
export type PackChatActivityEvent = z.infer<typeof packChatActivityEventSchema>;

export interface PackChatActivityToolItem {
  toolCallId: string;
  label: string;
  status: "running" | "complete" | "failed" | "stopped" | "unknown";
  executionContext?: ChatToolExecutionContext;
  progressMessage?: string;
  progressCompleted?: number;
  progressTotal?: number;
  progressUnit?: "bytes";
  /** Short reason that a host tool returned for a failed call. */
  failureReason?: string;
}

export interface PackChatActivityState {
  requestId: string;
  agent?: "Pack" | "Demo";
  scope: PackChatActivityScope | ChatTaskBinding;
  status: "running" | "complete" | "error" | "stopped";
  lastSequence: number;
  intent?: string;
  skills?: string[];
  tools: PackChatActivityToolItem[];
}

export type PackChatActivityViewState = Omit<PackChatActivityState, "scope"> & {
  nextStep?: string;
};

export type PackChatActivityOutcome = "complete" | "error" | "stopped";

export function finalizePackChatActivity(
  state: PackChatActivityState,
  outcome: PackChatActivityOutcome,
): PackChatActivityState {
  if (state.status !== "running") return state;
  const toolStatus: PackChatActivityToolItem["status"] =
    outcome === "complete" ? "unknown" : outcome === "stopped" ? "stopped" : "failed";
  return {
    ...state,
    status: outcome,
    tools: state.tools.map((tool) =>
      tool.status === "running"
        ? {
            toolCallId: tool.toolCallId,
            label: tool.label,
            status: toolStatus,
            ...(tool.executionContext ? { executionContext: tool.executionContext } : {}),
          }
        : tool,
    ),
  };
}

export function samePackChatActivityScope(
  left: PackChatActivityScope | ChatTaskBinding,
  right: PackChatActivityScope | ChatTaskBinding,
): boolean {
  if (left.kind === "demo-welcome" || left.kind === "demo-project" ||
      right.kind === "demo-welcome" || right.kind === "demo-project" ||
      left.kind === "pack-intake" || left.kind === "pack-workspace" ||
      right.kind === "pack-intake" || right.kind === "pack-workspace") {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  if (left.kind !== right.kind) return false;
  if (left.kind === "intake" && right.kind === "intake") {
    return left.intakeId === right.intakeId && left.intakeRevision === right.intakeRevision;
  }
  if (left.kind === "workspace" && right.kind === "workspace") {
    return (
      left.workspaceKind === right.workspaceKind &&
      sameWorkspaceBinding(left.binding, right.binding)
    );
  }
  return false;
}

function sameWorkspaceBinding(left: PackWorkspaceBindingV1, right: PackWorkspaceBindingV1): boolean {
  return (
    left.workspaceId === right.workspaceId &&
    left.expectedWorkspaceRevision === right.expectedWorkspaceRevision &&
    left.requestId === right.requestId &&
    left.candidateId === right.candidateId &&
    left.expectedCandidateRevision === right.expectedCandidateRevision &&
    left.candidateHash === right.candidateHash &&
    left.browserEpoch === right.browserEpoch
  );
}

export function createPackChatActivityState(
  requestId: string,
  scope: PackChatActivityScope | ChatTaskBinding,
): PackChatActivityState {
  return {
    requestId,
    scope,
    status: "running",
    lastSequence: 0,
    tools: [],
  };
}

export function applyPackChatActivityEvent(
  state: PackChatActivityState,
  event: PackChatActivityEvent | ChatStreamEvent,
): PackChatActivityState {
  if (event.requestId !== state.requestId) return state;
  if ("agent" in event && state.agent && event.agent !== state.agent) return state;
  const scope = "scope" in event ? event.scope : event.binding;
  if (!samePackChatActivityScope(state.scope, scope)) return state;
  if (event.sequence <= state.lastSequence) return state;
  if (state.status !== "running") return state;

  const base = { ...state, lastSequence: event.sequence };
  switch (event.type) {
    case "start":
      return base;
    case "delta":
      return base;
    case "intent": {
      const intent = sanitizePackChatActivityText(event.intent);
      return intent ? { ...base, intent } : base;
    }
    case "tool-start": {
      const toolCallId = sanitizePackChatToolCallId(event.toolCallId);
      const label = sanitizePackChatActivityText(event.label);
      if (!toolCallId || !label) return base;
      const existing = base.tools.find((tool) => tool.toolCallId === toolCallId);
      if (existing) {
        if (existing.status === "running" && event.executionContext === "sandbox" &&
            existing.executionContext !== "sandbox") {
          return {
            ...base,
            tools: base.tools.map((tool) =>
              tool.toolCallId === toolCallId
                ? { ...tool, executionContext: "sandbox" as const }
                : tool,
            ),
          };
        }
        return base;
      }
      if (base.tools.length >= maxTrackedTools) return base;
      return {
        ...base,
        tools: [
          ...base.tools,
          {
            toolCallId,
            label,
            status: "running",
            ...(event.executionContext === "sandbox" ? { executionContext: "sandbox" as const } : {}),
          },
        ],
      };
    }
    case "tool-progress": {
      const toolCallId = sanitizePackChatToolCallId(event.toolCallId);
      if (!toolCallId ||
          event.total !== undefined && event.completed > event.total) return base;
      const message = event.unit === "bytes"
        ? event.total === undefined
          ? `${formatPackChatBytes(event.completed)} received`
          : `${formatPackChatBytes(event.completed)} of ${formatPackChatBytes(event.total)}`
        : event.total === undefined
          ? `${event.completed}`
          : `${event.completed} of ${event.total}`;
      let changed = false;
      const tools = base.tools.map((tool) => {
        if (tool.toolCallId !== toolCallId || tool.status !== "running") return tool;
        changed = true;
        return {
          ...tool,
          progressMessage: message,
          progressCompleted: event.completed,
          ...(event.total === undefined ? {} : { progressTotal: event.total }),
          ...(event.unit ? { progressUnit: event.unit } : {}),
        };
      });
      return changed ? { ...base, tools } : base;
    }
    case "tool-status": {
      const toolCallId = sanitizePackChatToolCallId(event.toolCallId);
      const message = sanitizePackChatActivityText(event.message);
      if (!toolCallId || !message) return base;
      let changed = false;
      const tools = base.tools.map((tool) => {
        if (tool.toolCallId !== toolCallId || tool.status !== "running") return tool;
        if (tool.progressMessage === message) return tool;
        changed = true;
        return { ...tool, progressMessage: message };
      });
      return changed ? { ...base, tools } : base;
    }
    case "tool-complete": {
      const toolCallId = sanitizePackChatToolCallId(event.toolCallId);
      if (!toolCallId) return base;
      let changed = false;
      const tools = base.tools.map((tool) => {
        if (tool.toolCallId !== toolCallId) return tool;
        changed = true;
        const failureReason = event.success ? undefined : sanitizePackChatActivityText(event.reason);
        return {
          toolCallId: tool.toolCallId,
          label: tool.label,
          status: event.success ? ("complete" as const) : ("failed" as const),
          ...(tool.executionContext === "sandbox" || event.executionContext === "sandbox"
            ? { executionContext: "sandbox" as const }
            : {}),
          ...(failureReason ? { failureReason } : {}),
        };
      });
      return changed ? { ...base, tools } : base;
    }
    case "skill-invoked": {
      const skillName = sanitizePackChatSkillName(event.skillName);
      if (!skillName) return base;
      const existing = base.skills ?? [];
      if (existing.includes(skillName) || existing.length >= maxTrackedSkills) return base;
      return { ...base, skills: [...existing, skillName] };
    }
    case "complete":
      return finalizePackChatActivity(base, "complete");
    case "error":
      return finalizePackChatActivity(base, "error");
    case "stopped":
    case "cancelled":
      return finalizePackChatActivity(base, "stopped");
  }
}

export function formatPackChatBytes(bytes: number): string {
  const value = Math.max(0, bytes);
  if (value < 1024) return `${value} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let unit = units[0]!;
  for (let index = 1; index < units.length && size >= 1024; index++) {
    size /= 1024;
    unit = units[index]!;
  }
  const digits = size >= 10 ? 0 : 1;
  return `${size.toFixed(digits).replace(/\.0$/u, "")} ${unit}`;
}

export function summarizePackChatActivity(state: PackChatActivityViewState): string {
  const count = state.tools.length;
  const countText = count === 1 ? "1 tool" : `${count} tools`;
  if (state.status === "running") {
    const activeTool = [...state.tools].reverse().find((tool) => tool.status === "running");
    if (activeTool) {
      return activeTool.progressMessage
        ? `${activeTool.label}: ${activeTool.progressMessage}`
        : `${activeTool.label}…`;
    }
    if (state.intent) return state.intent;
    return count > 0 ? `Running (${countText})` : "Working…";
  }
  if (state.status === "complete") {
    return count > 0 ? `Used ${countText}` : "Finished";
  }
  if (state.status === "stopped") {
    return count > 0 ? `Stopped (${countText})` : "Stopped";
  }
  return count > 0 ? `Failed (${countText})` : "Failed";
}

/**
 * Returns true when `event` ends a Pack Chat request that the renderer adopted from a tool status
 * update. Main starts such a request itself, for example when Pack setup continues in the Pack
 * stage, so no renderer call settles it; its terminal stream event must end the busy state.
 */
export function endsAdoptedPackChatRequest(
  adoptedRequestId: string | null,
  event: Pick<ChatStreamEvent, "type" | "requestId">,
): boolean {
  return adoptedRequestId !== null && event.requestId === adoptedRequestId &&
    (event.type === "complete" || event.type === "error" || event.type === "cancelled");
}
