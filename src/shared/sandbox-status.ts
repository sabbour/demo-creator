export type SandboxStatus = "idle" | "launching" | "active" | "cleaning" | "cleanup-unconfirmed";
export const sandboxStatusChannels = { get: "sandbox:status", changed: "sandbox:status-changed" } as const;
