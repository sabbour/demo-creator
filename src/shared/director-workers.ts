import { z } from "zod";

export const directorWorkerStatusSchema = z.enum([
  "queued",
  "starting",
  "running",
  "needs-input",
  "stopping",
  "done",
  "failed",
  "interrupted",
  "recovery-required",
  "not-sent",
]);
export type DirectorWorkerStatus = z.infer<typeof directorWorkerStatusSchema>;

export const directorWorkerOutputSchema = z.strictObject({
  ownerId: z.string().min(1),
  workerId: z.string().min(1),
  attemptId: z.string().min(1),
  slot: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  ref: z.string().min(1),
  hash: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const directorWorkerDependencySchema = z.strictObject({
  ownerId: z.string().min(1),
  workerId: z.string().min(1),
  attemptId: z.string().min(1),
  slot: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  resultHash: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const directorWorkerProposalSchema = z.strictObject({
  workerId: z.string().min(1),
  ownerId: z.string().min(1),
  ownerKind: z.enum(["project", "pack"]),
  ownerLabel: z.string().min(1),
  operation: z.string().min(1),
  agent: z.string().min(1),
  input: z.string().min(1),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
  expectedSlot: z.string().min(1),
  dependencies: z.array(directorWorkerDependencySchema).max(100),
  claims: z.array(z.strictObject({
    id: z.string().min(1),
    access: z.enum(["read", "write", "exclusive"]),
    unknown: z.literal(true).optional(),
  })).max(100),
});
export type DirectorWorkerProposal = z.infer<typeof directorWorkerProposalSchema>;

export const directorWorkerPlanSchema = z.strictObject({
  id: z.string().min(1),
  revision: z.number().int().nonnegative(),
  confirmedAt: z.string().datetime(),
  workers: z.array(directorWorkerProposalSchema).min(1).max(100),
});
export type DirectorWorkerPlan = z.infer<typeof directorWorkerPlanSchema>;
export const directorWorkerPlanProposalSchema = directorWorkerPlanSchema.omit({
  confirmedAt: true,
});
export type DirectorWorkerPlanProposal = z.infer<typeof directorWorkerPlanProposalSchema>;

export const directorWorkerApprovalSchema = z.strictObject({
  id: z.string().min(1),
  ownerId: z.string().min(1),
  ownerEpoch: z.string().min(1),
  workerId: z.string().min(1),
  attemptId: z.string().min(1),
  requestId: z.string().min(1),
  toolCallId: z.string().min(1),
  action: z.string().min(1),
  actionHash: z.string().regex(/^[a-f0-9]{64}$/u),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
  approvedAt: z.string().datetime(),
  state: z.enum(["pending", "approved", "denied", "consumed", "invalidated"]),
});

export const directorWorkerAttemptSchema = z.strictObject({
  id: z.string().min(1),
  planId: z.string().min(1),
  planRevision: z.number().int().nonnegative(),
  workerId: z.string().min(1),
  ownerId: z.string().min(1),
  ownerEpoch: z.string().min(1),
  attemptNumber: z.number().int().positive(),
  sdkSessionId: z.string().min(1),
  dispatchIntent: z.boolean(),
  runtimeMessageId: z.string().min(1).optional(),
  status: directorWorkerStatusSchema,
  inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
  claims: z.array(z.string()).max(100),
  dependencyBindings: z.array(directorWorkerDependencySchema).max(100),
  stopRequested: z.boolean(),
  cleanupSettled: z.boolean(),
  terminalJournaled: z.boolean(),
  result: directorWorkerOutputSchema.optional(),
  checkpoint: z.string().max(1_048_576).optional(),
  error: z.string().max(16_384).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type DirectorWorkerAttempt = z.infer<typeof directorWorkerAttemptSchema>;

export interface DirectorWorkerSnapshot {
  plans: DirectorWorkerPlan[];
  attempts: DirectorWorkerAttempt[];
  approvals: z.infer<typeof directorWorkerApprovalSchema>[];
}

export const directorWorkerIpcChannels = {
  list: "director:workers:list",
  startPlan: "director:workers:start-plan",
  stop: "director:workers:stop",
  resume: "director:workers:resume",
  approve: "director:workers:approve",
  changed: "director:workers:changed",
} as const;
