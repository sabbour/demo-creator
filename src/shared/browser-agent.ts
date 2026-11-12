export const browserAgentChannels = {
  share: "browser-agent:share",
  state: "browser-agent:state",
  stateChanged: "browser-agent:state-changed"
} as const;

export interface BrowserAgentState {
  browserId: string | null;
  sharing: boolean;
  error: string | null;
}

export interface BrowserAgentApi {
  share(browserId: string, enabled: boolean): Promise<BrowserAgentState>;
  state(): Promise<BrowserAgentState>;
  onStateChanged(listener: (state: BrowserAgentState) => void): () => void;
}
