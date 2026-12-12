import type { SessionEvent } from "@microsoft/copilot-sdk";

export const sdkCanvasNavigationChannel = "sdk-canvas:navigation";
export const sdkCanvasNavigationAckChannel = "sdk-canvas:navigation-ack";
export const sdkCanvasStatusChannel = "sdk-canvas:status";
export const sdkSessionEventChannel = "sdk-session:event";

export type SdkCanvasNavigation =
  | {
      type: "open";
      navigationId: string;
      requestId: string;
      projectId: string;
      projectVersion: string;
      editionId: string;
      instanceId: string;
      ownerEpoch: number;
      selectedCueId?: string;
      selectedActionId?: string;
    }
  | {
      type: "close";
      navigationId: string;
      requestId: string;
      projectId: string;
      projectVersion: string;
      editionId: string;
      instanceId: string;
      ownerEpoch: number;
    };

export interface SdkCanvasStatus {
  requestId: string;
  sessionId: string;
  ownerEpoch: number;
  extensionId: string;
  canvasId: string;
  instanceId: string;
  status: "available" | "unavailable" | "closed";
}

export interface SdkSessionEventFact {
  requestId: string;
  sessionId: string;
  ownerEpoch: number;
  event: Pick<SessionEvent, "id" | "type" | "timestamp" | "parentId" | "agentId" | "ephemeral">;
}

export type SdkCanvasStatusListener = (status: SdkCanvasStatus) => void;
export type SdkCanvasNavigationListener = (
  navigation: SdkCanvasNavigation,
  signal: AbortSignal
) => Promise<void>;
export type SdkCanvasNavigationHandler = (navigation: SdkCanvasNavigation) => boolean;
export type SdkSessionEventListener = (fact: SdkSessionEventFact) => void;
