export const chatStreamChannel = "chat:stream";

interface ChatStreamContext {
  requestId: string;
  projectId: string;
  projectVersion: string;
  editionIds: string[];
  sequence: number;
}

export type ChatStreamPayload =
  | { type: "start" }
  | { type: "delta"; delta: string }
  | { type: "complete"; message: string }
  | { type: "error"; message: string }
  | { type: "cancelled" };

export type ChatStreamEvent = ChatStreamContext & ChatStreamPayload;
