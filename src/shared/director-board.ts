export const directorBoardIpcChannels = {
  list: "director:board:list",
  enqueue: "director:board:enqueue",
  start: "director:board:start",
  restart: "director:board:restart",
  wait: "director:board:wait",
  cancelWait: "director:board:cancel-wait",
  stopRun: "director:board:stop-run",
  getRun: "director:board:get-run",
  applyRun: "director:board:apply-run",
  updateTicketKind: "director:board:update-kind",
  moveNext: "director:board:move-next",
  reviewTicket: "director:board:review-ticket",
} as const;

export type DirectorBoardTicketKind = "Bug" | "Request";
export type DirectorBoardRunState =
  | "queued"
  | "starting"
  | "running"
  | "interrupted"
  | "completed"
  | "failed";
export type DirectorBoardOperation = "draft-narration" | "draft-captions";
export type DirectorBoardBlockerCode =
  | "claim-conflict"
  | "dependency"
  | "no-capacity"
  | "permission"
  | "owner-changed"
  | "input-changed"
  | "runtime-unavailable";

export interface DirectorBoardOwner {
  id: string;
  kind: "project";
  label: string;
  routeKey: string;
  epoch: string;
}

export interface DirectorBoardPackPin {
  packId: string;
  packVersion: string;
}

export interface DirectorBoardFrozenInput {
  id: string;
  ownerId: string;
  ownerEpoch: string;
  editionId: string;
  projectVersion: string;
  packPins: DirectorBoardPackPin[];
  operation: DirectorBoardOperation;
  hash: string;
  reviewedAt: string;
  inputRef: string;
  dependency?: DirectorBoardDependency | undefined;
}

export interface DirectorBoardDependency {
  producerRunId: string;
  outputRef: string;
  outputHash?: string | undefined;
}

export interface DirectorBoardBlocker {
  code: DirectorBoardBlockerCode;
  message: string;
  relatedRunId?: string | undefined;
}

export interface DirectorBoardWait {
  actionId: string;
  ownerId: string;
  ticketId: string;
  ticketRevision: number;
  frozenInputId: string;
  blocker: DirectorBoardBlocker;
  createdAt: string;
}

export interface DirectorBoardRun {
  id: string;
  ticketId: string;
  ownerId: string;
  ownerEpoch: string;
  attempt: number;
  actionId: string;
  frozenInputId: string;
  runtimeSessionId: string;
  resourceClaims: string[];
  runtimeModelId?: string | undefined;
  runtimeReasoningEffort?: string | undefined;
  runtimeMessageId?: string | undefined;
  state: "starting" | "running" | "stopping" | "unknown" | "interrupted" | "completed" | "failed";
  stopPreviousState?: "starting" | "running" | undefined;
  createdAt: string;
  startedAt?: string | undefined;
  completedAt?: string | undefined;
  resultRef?: string | undefined;
  resultHash?: string | undefined;
  error?: string | undefined;
  cleanupError?: string | undefined;
}

export interface DirectorBoardTicket {
  id: string;
  owner: DirectorBoardOwner;
  editionId: string;
  operation: DirectorBoardOperation;
  title: string;
  detail: string;
  routeKey: string;
  kind: DirectorBoardTicketKind;
  creationOrder: number;
  createdAt: string;
  priorityOverride?: number | undefined;
  frozenInput: DirectorBoardFrozenInput;
  runState: DirectorBoardRunState;
  currentRunId?: string | undefined;
  revision: number;
  controllable: true;
  canStart: boolean;
  canStop: boolean;
  eligible: boolean;
  blocker?: DirectorBoardBlocker | undefined;
  upNext: boolean;
  wait?: DirectorBoardWait | undefined;
}

export interface DirectorBoardSnapshot {
  revision: number;
  queueRevisions: Record<string, number>;
  tickets: DirectorBoardTicket[];
  runs: DirectorBoardRun[];
  details?: DirectorBoardRunDetails | undefined;
  error?: string;
  retryable?: boolean;
}

export interface DirectorBoardActionResult {
  actionId: string;
  outcome: "queued" | "started" | "stopped" | "cancelled" | "blocked" | "duplicate" | "read" | "applied";
  blocker?: DirectorBoardBlocker | undefined;
  runId?: string | undefined;
  snapshot: DirectorBoardSnapshot;
}

export interface DirectorBoardTicketMutation {
  ownerId: string;
  ticketId: string;
  expectedRevision: number;
}

export interface DirectorBoardEnqueueRequest {
  actionId: string;
  ownerId: string;
  editionId: string;
  operation: DirectorBoardOperation;
  title: string;
  detail?: string | undefined;
  dependency?: DirectorBoardDependency | undefined;
}

export interface DirectorBoardStartRequest extends DirectorBoardTicketMutation {
  actionId: string;
  frozenInputId: string;
}

export interface DirectorBoardWaitRequest extends DirectorBoardStartRequest {}

export interface DirectorBoardCancelWaitRequest {
  ownerId: string;
  ticketId: string;
  actionId: string;
}

export interface DirectorBoardStopRunRequest {
  ownerId: string;
  runId: string;
  actionId: string;
  expectedRunState: "starting" | "running";
}

export interface DirectorBoardGetRunRequest {
  ownerId: string;
  runId: string;
}

export interface DirectorBoardApplyRunRequest {
  ownerId: string;
  runId: string;
  actionId: string;
  expectedResultHash: string;
  expectedProjectVersion: string;
}

export interface DirectorBoardRunDetails {
  runId: string;
  ownerId: string;
  operation: DirectorBoardOperation;
  input: {
    ref: string;
    hash: string;
  };
  result?: {
    ref: string;
    hash: string;
    value: unknown;
  } | undefined;
}

export interface DirectorBoardMoveNextRequest extends DirectorBoardTicketMutation {
  queueRevision: number;
}

export interface DirectorBoardReviewRequest extends DirectorBoardTicketMutation {
  actionId: string;
  editionId: string;
}
