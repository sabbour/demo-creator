export const referenceBrowserChannels = {
  open: "reference-browser:open",
  layout: "reference-browser:layout",
  focus: "reference-browser:focus",
  captureLocal: "reference-browser:capture-local",
  cancel: "reference-browser:cancel",
  close: "reference-browser:close",
  state: "reference-browser:state",
  tabOut: "reference-browser:tab-out",
  takeOver: "reference-browser:take-over",
  giveControlBack: "reference-browser:give-control-back",
  hideForOverlay: "reference-browser:hide-for-overlay",
  releaseOverlay: "reference-browser:release-overlay",
  stateChanged: "reference-browser:state-changed"
} as const;

export const referenceBrowserFixtureIds = ["synthetic-reference"] as const;
export type ReferenceBrowserFixtureId = typeof referenceBrowserFixtureIds[number];

export interface ReferenceBrowserLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  sequence: number;
  overlayEpoch: number;
}

export interface ReferenceBrowserCapture {
  kind: "local-only";
  captureId: string;
  browserId: string;
  png: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  capturedAt: string;
  sha256: string;
  ownerGeneration: number;
  navigationGeneration: number;
  supplyState: "unreviewed";
  maySend: false;
}

export type ReferenceBrowserOpenResult =
  | { kind: "ready"; browserId: string; state: ReferenceBrowserState }
  | {
      kind: "unavailable";
      reason:
        | "unsupported-platform"
        | "native-addon-missing"
        | "runtime-missing"
        | "observation-driver-unavailable"
        | "initialization-failed";
    };

export type ReferenceBrowserCloseResult =
  | { kind: "closed" }
  | { kind: "cleanup-pending" };

export type ReferenceBrowserControlState =
  | "agent"
  | "taking-over"
  | "manual"
  | "returning"
  | "stopped";

export type ReferenceBrowserDriverKind = "none" | "synthetic-fixture";

export interface ReferenceBrowserReadyState {
  kind: "ready";
  protocolVersion: 2;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  visible: boolean;
  supplyState: "unreviewed";
  maySend: false;
  controlState: Exclude<ReferenceBrowserControlState, "stopped">;
  controlEpoch: number;
  driverKind: ReferenceBrowserDriverKind;
  taskBound: boolean;
  overlayHidden: boolean;
  overlayEpoch: number;
}

export interface ReferenceBrowserStoppedState {
  kind: "stopped";
  protocolVersion: 2;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  visible: false;
  supplyState: "unreviewed";
  maySend: false;
  controlState: "stopped";
  controlEpoch: number;
  driverKind: ReferenceBrowserDriverKind;
  taskBound: false;
  overlayHidden: boolean;
  overlayEpoch: number;
  reason: "cancelled" | "context-changed" | "task-ended" | "operation-failed";
}

export type ReferenceBrowserState = ReferenceBrowserReadyState | ReferenceBrowserStoppedState;

export interface ReferenceBrowserTabOut {
  browserId: string;
  direction: "next" | "previous";
}

export interface ReferenceBrowserStateChanged {
  state: ReferenceBrowserState;
}

export interface ReferenceBrowserApi {
  open(fixtureId: ReferenceBrowserFixtureId): Promise<ReferenceBrowserOpenResult>;
  layout(browserId: string, layout: ReferenceBrowserLayout): Promise<void>;
  focus(browserId: string): Promise<void>;
  captureLocal(browserId: string): Promise<ReferenceBrowserCapture>;
  cancel(browserId: string): Promise<ReferenceBrowserCloseResult>;
  close(browserId: string): Promise<ReferenceBrowserCloseResult>;
  state(browserId: string): Promise<ReferenceBrowserState>;
  takeOver(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserState>;
  giveControlBack(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserState>;
  hideForOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserState>;
  releaseOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserState>;
  onTabOut(listener: (event: ReferenceBrowserTabOut) => void): () => void;
  onStateChanged(listener: (state: ReferenceBrowserState) => void): () => void;
}
