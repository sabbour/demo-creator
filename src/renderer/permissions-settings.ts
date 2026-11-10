import { fluentButton, fluentText } from "./fluent.js";
import type { DesktopApi } from "../shared/ipc.js";
import type { PermissionGrant } from "../shared/permissions.js";

export function permissionsSettings(api: DesktopApi): { host: HTMLElement; refresh: () => Promise<void> } {
  const host = document.createElement("section");
  host.id = "permissions-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Permissions");
  let grants: PermissionGrant[] = [];
  let busy = false;
  let error = "";
  const labels = { "network.fetch": "Fetch public metadata", "external.open": "Open browser links",
    "clipboard.write": "Write to the clipboard", "project.apply": "Apply generated changes" } as const;
  const scopes = { session: "This app session", workspace: "This workspace", always: "Always allow" } as const;
  function render(): void {
    host.replaceChildren(fluentText("h3", "Permissions"),
      fluentText("p", "Manage access for public link previews, browser links, review-script copying, and project changes. Project changes still require a valid format, target, and current revision."));
    host.setAttribute("aria-busy", String(busy));
    const status = fluentText("p", busy ? "Loading permissions..." : error ||
      (grants.length ? `${grants.length} active permissions.` : "No permissions are saved."));
    status.setAttribute("role", error ? "alert" : "status");
    host.append(status, fluentButton("Refresh", { disabled: busy, onClick: () => { void refresh(); } }));
    if (error || busy) return;
    for (const grant of grants) {
      const row = document.createElement("div");
      row.className = "panel-section";
      const description = fluentText("p", `${labels[grant.capability]}: ${grant.target} - ${scopes[grant.scope]}`);
      description.style.overflowWrap = "anywhere";
      row.append(description);
      if (grant.workspace) {
        const workspace = fluentText("p", `Workspace ID: ${grant.workspace}`);
        workspace.style.overflowWrap = "anywhere";
        row.append(workspace);
      }
      row.append(fluentButton("Revoke", { "aria-label": `Revoke ${labels[grant.capability]} for ${grant.target}`,
        onClick: () => { void change(() => api.revokePermissionGrant(grant.id)); } }));
      host.append(row);
    }
  }
  async function change(action?: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; error = ""; render();
    try { await action?.(); grants = await api.getPermissionGrants(); }
    catch (failure) { error = failure instanceof Error ? failure.message : "Permissions could not be loaded."; }
    finally { busy = false; render(); }
  }
  const refresh = () => change();
  render();
  return { host, refresh };
}
