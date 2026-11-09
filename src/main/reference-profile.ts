import { randomUUID } from "node:crypto";
import path from "node:path";

export interface ReferenceProfileLeaseV3 {
  leaseId: string;
  browserId: string;
  ownerGeneration: number;
  connectionRevision: number;
  profilePath: string;
}

export class ReferenceProfileProviderV3 {
  private readonly leases = new Map<string, ReferenceProfileLeaseV3>();

  acquire(input: Omit<ReferenceProfileLeaseV3, "leaseId">): ReferenceProfileLeaseV3 {
    if (!input.browserId || !Number.isSafeInteger(input.ownerGeneration) ||
        input.ownerGeneration < 1 || !Number.isSafeInteger(input.connectionRevision) ||
        input.connectionRevision < 1 || !path.isAbsolute(input.profilePath)) {
      throw new Error("The isolated site profile is unavailable.");
    }
    if ([...this.leases.values()].some((lease) =>
      path.resolve(lease.profilePath).toLowerCase() === path.resolve(input.profilePath).toLowerCase())) {
      throw new Error("The isolated site profile is already in use.");
    }
    const lease = { ...input, leaseId: randomUUID() };
    this.leases.set(lease.leaseId, lease);
    return { ...lease };
  }

  isCurrent(lease: ReferenceProfileLeaseV3): boolean {
    const current = this.leases.get(lease.leaseId);
    return Boolean(current &&
      current.browserId === lease.browserId &&
      current.ownerGeneration === lease.ownerGeneration &&
      current.connectionRevision === lease.connectionRevision &&
      current.profilePath === lease.profilePath);
  }

  release(lease: ReferenceProfileLeaseV3): void {
    if (this.isCurrent(lease)) this.leases.delete(lease.leaseId);
  }
}
