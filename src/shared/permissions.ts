export const permissionCapabilities = [
  "network.fetch",
  "external.open",
  "clipboard.write",
  "project.apply"
] as const;

export type PermissionCapability = typeof permissionCapabilities[number];
export type PermissionChoice = "deny" | "once" | "session" | "workspace" | "always";
export type PermissionGrantScope = Exclude<PermissionChoice, "deny" | "once">;

export interface NetworkFetchPermissionFacts {
  kind: "network.fetch";
  origin: string;
  protocol: "http:" | "https:";
  method: "GET";
  hasCredentials: boolean;
  httpAllowed: boolean;
}

export interface ExternalOpenPermissionFacts {
  kind: "external.open";
  origin: string;
  protocol: "http:" | "https:";
  hasCredentials: boolean;
}

export interface ClipboardWritePermissionFacts {
  kind: "clipboard.write";
  format: string;
  mimeTypes: string[];
}

export interface ProjectApplyPermissionFacts {
  kind: "project.apply";
  format: string;
  projectId: string;
  targetIds: string[];
  currentTargetIds: string[];
  expectedRevision: string;
  currentRevision: string;
  proposalDigestValid: boolean;
}

export type PermissionFacts =
  | NetworkFetchPermissionFacts
  | ExternalOpenPermissionFacts
  | ClipboardWritePermissionFacts
  | ProjectApplyPermissionFacts;

export type PermissionRequest =
  | {
      capability: "network.fetch";
      target: string;
      workspace?: string;
      facts: NetworkFetchPermissionFacts;
    }
  | {
      capability: "external.open";
      target: string;
      workspace?: string;
      facts: ExternalOpenPermissionFacts;
    }
  | {
      capability: "clipboard.write";
      target: string;
      workspace?: string;
      facts: ClipboardWritePermissionFacts;
    }
  | {
      capability: "project.apply";
      target: string;
      workspace?: string;
      facts: ProjectApplyPermissionFacts;
    };

export type PermissionPolicyOutcome = "allow" | "request-approval" | "deny";

export type PermissionPolicyReason =
  | "matching-grant"
  | "missing-grant"
  | "invalid-network-request"
  | "invalid-external-url"
  | "invalid-clipboard-payload"
  | "invalid-proposal-format"
  | "invalid-proposal-target"
  | "invalid-proposal-digest"
  | "stale-proposal"
  | "unsupported-capability";

export interface PermissionPolicyDecision {
  outcome: PermissionPolicyOutcome;
  reason: PermissionPolicyReason;
}

export interface PermissionGrant {
  id: string;
  capability: PermissionCapability;
  target: string;
  scope: PermissionGrantScope;
  workspace?: string;
  createdAt: string;
}

export interface PackSiteApprovalEntry {
  origins: string[];
  assetOrigins: string[];
  assetOriginsBySource?: Record<string, string[]>;
  frameOrigins?: string[];
  frameOriginsBySource?: Record<string, string[]>;
  deniedOrigins?: string[];
  updatedAt: string;
}

export interface PackSiteApprovalsDocument {
  schemaVersion: 1;
  approvals: Record<string, PackSiteApprovalEntry>;
}
