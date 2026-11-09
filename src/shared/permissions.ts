export const permissionCapabilities = [
  "network.fetch",
  "external.open",
  "clipboard.write"
] as const;

export type PermissionCapability = typeof permissionCapabilities[number];
export type PermissionChoice = "deny" | "once" | "session" | "workspace" | "always";
export type PermissionGrantScope = Exclude<PermissionChoice, "deny" | "once">;

export interface PermissionGrant {
  id: string;
  capability: PermissionCapability;
  target: string;
  scope: PermissionGrantScope;
  workspace?: string;
  createdAt: string;
}
