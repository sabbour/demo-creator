import { fluentButton, fluentText } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import type { DesktopApi } from "../shared/ipc.js";
import { rendererErrorText } from "./renderer-error-text.js";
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
  let focusAfterRenderId: string | null = null;
  function render(): void {
    const focusedId = focusAfterRenderId ?? (host.contains(document.activeElement)
      ? (document.activeElement as HTMLElement | null)?.id
      : null);
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    const section = settingsSection(
      "Saved grants",
      "Shows this app’s grants. Each grant applies to its scope, and revocation saves automatically."
    );
    const status = fluentText("p", busy ? "Loading permissions..." : error ||
      (grants.length === 1 ? "1 active permission." :
        grants.length ? `${grants.length} active permissions.` : "No permissions are saved."));
    status.className = `settings-status${error ? " settings-status-error" : ""}`;
    status.setAttribute("role", error ? "alert" : "status");
    status.setAttribute("aria-live", error ? "assertive" : "polite");
    section.append(status);
    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(fluentButton("Refresh", {
      id: "permissions-refresh",
      disabled: busy,
      onClick: () => {
        focusAfterRenderId = "permissions-refresh";
        void refresh();
      }
    }));
    section.append(actions);
    if (!error && !busy) for (const [index, grant] of grants.entries()) {
      const row = settingsRow(labels[grant.capability], `Target: ${grant.target}. Scope: ${scopes[grant.scope]}.`);
      const description = row.copy.querySelector<HTMLElement>(".settings-row-description");
      if (description) description.style.overflowWrap = "anywhere";
      if (grant.workspace) {
        const workspace = fluentText("p", `Workspace ID: ${grant.workspace}`);
        workspace.style.overflowWrap = "anywhere";
        row.copy.append(workspace);
      }
      const nextGrant = grants[index + 1] ?? grants[index - 1];
      row.controls.append(fluentButton("Revoke", {
        id: `permissions-revoke-${grant.id}`,
        "aria-label": `Revoke ${labels[grant.capability]} for ${grant.target}`,
        onClick: () => {
          focusAfterRenderId = nextGrant ? `permissions-revoke-${nextGrant.id}` : "permissions-refresh";
          void change(() => api.revokePermissionGrant(grant.id));
        }
      }));
      section.append(row.element);
    }
    host.append(section);
    if (!busy && focusedId) {
      (document.getElementById(focusedId) ?? document.getElementById("permissions-refresh"))?.focus();
      focusAfterRenderId = null;
    }
  }
  async function change(action?: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; error = ""; render();
    try { await action?.(); grants = await api.getPermissionGrants(); }
    catch (failure) { error = rendererErrorText(failure, "Permissions could not be loaded."); }
    finally { busy = false; render(); }
  }
  const refresh = () => change();
  render();
  return { host, refresh };
}
