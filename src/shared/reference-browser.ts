export const referenceBrowserChannels = {
  open: "reference-browser:open",
  layout: "reference-browser:layout",
  focus: "reference-browser:focus",
  captureLocal: "reference-browser:capture-local",
  cancel: "reference-browser:cancel",
  close: "reference-browser:close",
  state: "reference-browser:state",
  tabOut: "reference-browser:tab-out"
} as const;

export const referenceBrowserFixtureIds = ["synthetic-reference"] as const;
export type ReferenceBrowserFixtureId = typeof referenceBrowserFixtureIds[number];

export interface ReferenceBrowserLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  sequence: number;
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
        | "initialization-failed";
    };

export type ReferenceBrowserCloseResult =
  | { kind: "closed" }
  | { kind: "cleanup-pending" };

export interface ReferenceBrowserState {
  kind: "ready";
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  visible: boolean;
  supplyState: "unreviewed";
  maySend: false;
}

export interface ReferenceBrowserTabOut {
  browserId: string;
  direction: "next" | "previous";
}

export interface ReferenceBrowserApi {
  open(fixtureId: ReferenceBrowserFixtureId): Promise<ReferenceBrowserOpenResult>;
  layout(browserId: string, layout: ReferenceBrowserLayout): Promise<void>;
  focus(browserId: string): Promise<void>;
  captureLocal(browserId: string): Promise<ReferenceBrowserCapture>;
  cancel(browserId: string): Promise<ReferenceBrowserCloseResult>;
  close(browserId: string): Promise<ReferenceBrowserCloseResult>;
  state(browserId: string): Promise<ReferenceBrowserState>;
  onTabOut(listener: (event: ReferenceBrowserTabOut) => void): () => void;
}
