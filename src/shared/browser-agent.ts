export const browserAgentChannels = {
  share: "browser-agent:share",
  selectTab: "browser-agent:select-tab",
  selectViewport: "browser-agent:select-viewport",
  state: "browser-agent:state",
  stateChanged: "browser-agent:state-changed",
  originApprovalRequested: "browser-agent:origin-approval-requested",
  originApprovalCancelled: "browser-agent:origin-approval-cancelled",
  pendingOriginApprovals: "browser-agent:pending-origin-approvals",
  resolveOriginApproval: "browser-agent:resolve-origin-approval",
  allowPackSite: "browser-agent:allow-pack-site"
} as const;

export type BrowserComponentActionChoice = "approve-once" | "open-myself" | "skip";

export interface BrowserComponentActionApprovalPayload {
  site: string;
  controlLabel: string;
  action: "hover" | "focus" | "open" | "click" | "type" | "select" | "scroll";
  inputKind: "hover" | "focus" | "click" | "type" | "select" | "scroll";
  value?: string;
  reason: string;
}

export interface BrowserOriginApprovalRequest {
  requestId: string;
  origin: string;
  ownerKind?: "pack" | "resource" | "reference";
  packScopeKey?: string;
  kind?: "origin" | "component-action";
  embeddingOrigin?: string;
  frameOrigins?: string[];
  componentAction?: BrowserComponentActionApprovalPayload;
}

export interface BrowserAgentState {
  browserId: string | null;
  sharing: boolean;
  error: string | null;
  backgroundEligible?: boolean;
  viewport?: BrowserViewport;
  /** `requiresVisibleBrowser` is set while the agent needs the Browser tab on screen, for example to open a tab. */
  action?: { label: string; sequence: number; requiresVisibleBrowser?: true } | null;
  tabs?: Array<{
    tabId: string;
    address: string;
    active: boolean;
    agentOpened: boolean;
  }>;
}

export const browserViewportPresets = [
  { id: "desktop-1280", label: "Desktop 1280 × 800", width: 1280, height: 800 },
  { id: "full-hd-1920", label: "Full HD 1920 × 1080", width: 1920, height: 1080 },
  { id: "desktop-1440", label: "Desktop 1440 × 900", width: 1440, height: 900 },
  { id: "wide-1600", label: "Wide 1600 × 900", width: 1600, height: 900 },
] as const;

export type BrowserViewportPreset = typeof browserViewportPresets[number];

/** A preset, or a render-profile viewport that a Pack capture applies for one screenshot. */
export interface BrowserViewport {
  id: string;
  label: string;
  width: number;
  height: number;
}

export type BrowserOriginApprovalFailureReason =
  | "denied"
  | "previously-denied"
  | "ui-unavailable"
  | "request-ended"
  | "owner-changed";

export type BrowserOriginApprovalResult =
  | { approved: true }
  | { approved: false; reason: BrowserOriginApprovalFailureReason };

export type BrowserOriginApprovalResolution =
  | boolean
  | { approved: true }
  | { approved: false; reason: "denied" | "ui-unavailable" }
  | { choice: BrowserComponentActionChoice };

export type BrowserComponentActionApprovalResult =
  | { decision: "approve-once" }
  | { decision: "open-myself" }
  | { decision: "skip" }
  | {
      decision: "cancelled";
      reason:
        | "ui-unavailable"
        | "request-ended"
        | "owner-changed"
        | "timeout"
        | "permission-revoked"
        | "target-invalidated";
    };

export interface BrowserAgentApi {
  share(browserId: string, enabled: boolean): Promise<BrowserAgentState>;
  selectTab(tabId: string): Promise<BrowserAgentState>;
  selectViewport(presetId: string): Promise<BrowserAgentState>;
  state(): Promise<BrowserAgentState>;
  onStateChanged(listener: (state: BrowserAgentState) => void): () => void;
  onOriginApprovalRequested(listener: (request: BrowserOriginApprovalRequest) => void): () => void;
  onOriginApprovalCancelled(listener: (requestId: string) => void): () => void;
  pendingOriginApprovals(packScopeKey?: string): Promise<BrowserOriginApprovalRequest[]>;
  resolveOriginApproval(requestId: string, resolution: BrowserOriginApprovalResolution): Promise<void>;
  allowPackSite(origin: string, packScopeKey: string): Promise<void>;
}
