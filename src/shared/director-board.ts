export const directorBoardIpcChannels = {
  list: "director:board:list",
  updateTicketKind: "director:board:update-kind",
  moveNext: "director:board:move-next",
} as const;

export type DirectorBoardTicketKind = "Bug" | "Request";
export type DirectorBoardRunState =
  | "queued"
  | "starting"
  | "running"
  | "interrupted"
  | "completed"
  | "failed";

export interface DirectorBoardOwner {
  id: string;
  kind: "project" | "pack";
  label: string;
  routeKey: string;
}

export interface DirectorBoardTicket {
  id: string;
  owner: DirectorBoardOwner;
  title: string;
  detail: string;
  routeKey: string;
  kind: DirectorBoardTicketKind;
  creationOrder: number;
  createdAt: string;
  priorityOverride?: number | undefined;
  runState: DirectorBoardRunState;
  revision: number;
  runtimeRequestId?: string | undefined;
  controllable: boolean;
  canStop: boolean;
}

export interface DirectorBoardSnapshot {
  revision: number;
  tickets: DirectorBoardTicket[];
  error?: string;
  retryable?: boolean;
}

export interface DirectorBoardTicketMutation {
  ownerId: string;
  ticketId: string;
  expectedRevision: number;
}

export interface DirectorBoardMoveNextRequest extends DirectorBoardTicketMutation {
  queueRevision: number;
}
