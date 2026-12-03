import type { DirectorBoardResourceClaim } from "./director-board.js";
import path from "node:path";

export interface DirectorAdmissionReservation {
  id: string;
  claims: readonly DirectorBoardResourceClaim[];
  kind: "director" | "board" | "worker";
}

export class DirectorAdmissionGuard {
  private readonly reservations = new Map<string, DirectorAdmissionReservation>();
  private readonly listeners = new Set<() => void>();
  private queue = Promise.resolve();

  constructor(readonly capacity = 2) {}

  snapshot(): DirectorAdmissionReservation[] {
    return [...this.reservations.values()].map((item) => ({
      ...item,
      claims: structuredClone(item.claims),
    }));
  }

  claims(excludeId?: string): DirectorBoardResourceClaim[] {
    return [...this.reservations.values()]
      .filter((item) => item.id !== excludeId)
      .flatMap((item) => item.claims);
  }

  async inGuard<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }

  blocker(
    candidate: Omit<DirectorAdmissionReservation, "id"> & { id: string },
  ): "no-capacity" | "claim-conflict" | undefined {
    if (this.reservations.has(candidate.id)) return undefined;
    if (this.reservations.size >= this.capacity) return "no-capacity";
    const active = [...this.reservations.values()].flatMap((item) => item.claims);
    for (const claim of candidate.claims) {
      if (claim.unknown) return "claim-conflict";
      for (const held of active) {
        if (held.unknown) return "claim-conflict";
        if (claimsConflict(claim, held)) return "claim-conflict";
      }
    }
    return undefined;
  }

  async reserve<T>(
    candidate: DirectorAdmissionReservation,
    commit: () => Promise<T>,
  ): Promise<{ result: T } | { blocker: "no-capacity" | "claim-conflict" }> {
    return this.inGuard(async () => {
      const blocker = this.blocker(candidate);
      if (blocker) return { blocker };
      this.reservations.set(candidate.id, {
        ...candidate,
        claims: structuredClone(candidate.claims),
      });
      try {
        return { result: await commit() };
      } catch (error) {
        this.reservations.delete(candidate.id);
        throw error;
      }
    });
  }

  async release(id: string): Promise<void> {
    await this.inGuard(async () => { this.reservations.delete(id); });
    for (const listener of this.listeners) listener();
  }

  onReleased(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async restore(reservations: readonly DirectorAdmissionReservation[]): Promise<void> {
    await this.inGuard(async () => {
      for (const reservation of reservations) {
        this.reservations.set(reservation.id, structuredClone(reservation));
      }
    });
  }
}

function claimsConflict(
  left: DirectorBoardResourceClaim,
  right: DirectorBoardResourceClaim,
): boolean {
  if (!physicalConflict(left.id, right.id) && left.id !== right.id) return false;
  return left.access !== "read" || right.access !== "read";
}

function physicalConflict(left: string, right: string): boolean {
  const parse = (value: string) => {
    const match = /^(project-(root|file)):(.+)$/u.exec(value);
    return match?.[2] && match[3]
      ? { kind: match[2], value: path.resolve(match[3]).toLowerCase() }
      : undefined;
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return false;
  if (a.kind === "file" && b.kind === "file") return a.value === b.value;
  const root = a.kind === "root" ? a : b.kind === "root" ? b : undefined;
  const other = root === a ? b : a;
  return Boolean(root && (other.value === root.value ||
    other.value.startsWith(`${root.value}${path.sep}`)));
}
