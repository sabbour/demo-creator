import type { Tool } from "@microsoft/copilot-sdk";
import type { BrowserOwnerToken } from "./browser-owner-adapters.js";
import { componentCaptureToolNames } from "./component-capture-tools.js";

export const browserToolNames = [
  "browser_list_tabs",
  "browser_list_viewports",
  "browser_set_viewport",
  "browser_open_tab",
  "browser_switch_tab",
  "browser_close_tab",
  "browser_snapshot",
  "browser_screenshot",
  "browser_icon_candidates",
  "browser_discover_icon_inventory",
  "browser_click",
  "browser_type",
  "browser_hover",
  "browser_select",
  "browser_scroll_to_element",
  "browser_press",
  "browser_scroll",
  "browser_navigate",
  "browser_explore",
  ...componentCaptureToolNames,
] as const;

export type BrowserToolName = typeof browserToolNames[number];

export interface BrowserToolCatalog {
  packTools(owner?: BrowserOwnerToken | null): Tool[];
  demoTools(owner?: BrowserOwnerToken | null): Tool[];
  tools(): Tool[];
}

export interface BrowserToolBinding {
  owner: BrowserOwnerToken | null;
  mode?: "pack" | "project" | "shared";
  taskTools?: ReadonlySet<BrowserToolName>;
}

const allBrowserTools = new Set<BrowserToolName>(browserToolNames);

export function ownerBrowserTools(_owner: BrowserOwnerToken | null): ReadonlySet<BrowserToolName> {
  if (_owner?.kind === "project") {
    return new Set([...allBrowserTools].filter((name) =>
      !(componentCaptureToolNames as readonly string[]).includes(name)));
  }
  return allBrowserTools;
}

export function bindBrowserTools(
  catalog: BrowserToolCatalog,
  request: BrowserToolBinding,
  onRetry?: (rebind: () => void) => void,
): Tool[] {
  if (onRetry) {
    // The SDK retains its definitions on idle retry. Keep the original owner and tool list.
    let current = bindBrowserTools(catalog, request);
    onRetry(() => { current = bindBrowserTools(catalog, request); });
    return current.map((tool) => ({
      ...tool,
      handler: (args, invocation) => {
        const handler = current.find(({ name }) => name === tool.name)?.handler;
        if (!handler) throw new Error("The browser tool is no longer available.");
        return handler(args, invocation);
      },
    }));
  }
  const mode = request.mode ?? request.owner?.kind ?? "shared";
  const tools = mode === "pack"
    ? catalog.packTools(request.owner)
    : mode === "project"
      ? catalog.demoTools(request.owner)
      : catalog.tools();
  const ownerTools = ownerBrowserTools(request.owner);
  const taskTools = request.taskTools ?? ownerTools;
  return tools.filter((tool) =>
    isBrowserToolName(tool.name) && ownerTools.has(tool.name) && taskTools.has(tool.name));
}

export function isBrowserToolName(value: string): value is BrowserToolName {
  return (allBrowserTools as ReadonlySet<string>).has(value);
}
