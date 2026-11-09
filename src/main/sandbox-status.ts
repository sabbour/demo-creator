import { EventEmitter } from "node:events";
import type { SandboxStatus } from "../shared/sandbox-status.js";

const states = new Map<object, SandboxStatus>();
const events = new EventEmitter();
export function getSandboxStatus(): SandboxStatus {
  for (const status of ["cleanup-unconfirmed", "cleaning", "launching", "active"] as const) {
    if ([...states.values()].includes(status)) return status;
  }
  return "idle";
}
export function reportSandboxStatus(owner: object, status: SandboxStatus): void {
  const previous = getSandboxStatus();
  if (status === "idle") states.delete(owner);
  else states.set(owner, status);
  const current = getSandboxStatus();
  if (previous !== current) events.emit("changed", current);
}
export function onSandboxStatus(listener: (status: SandboxStatus) => void): () => void {
  events.on("changed", listener);
  return () => { events.off("changed", listener); };
}
