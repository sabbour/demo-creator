import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, statSync } from "node:fs";
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { loadPolicy, type LoadedPolicy } from "@open-policy-agent/opa-wasm";
import path from "node:path";
import {
  permissionCapabilities,
  type PackSiteApprovalEntry,
  type PackSiteApprovalsDocument,
  type PermissionCapability,
  type PermissionChoice,
  type PermissionFacts,
  type PermissionGrant,
  type PermissionGrantScope,
  type PermissionPolicyDecision,
  type PermissionPolicyReason,
  type PermissionRequest
} from "../shared/permissions.js";

type PermissionPromptRequest = {
  capability: PermissionCapability;
  target: string;
  workspace?: string;
};

type PermissionPrompt = (request: PermissionPromptRequest) => Promise<PermissionChoice>;

interface PolicyInput {
  capability: PermissionCapability;
  target: string;
  workspace?: string;
  facts: PermissionFacts;
  grants: Array<{
    capability: PermissionCapability;
    target: string;
    scope: PermissionGrantScope | "once";
    workspace?: string;
  }>;
}

interface PolicyEvaluator {
  evaluate(input: PolicyInput): unknown | Promise<unknown>;
}

interface AuditRecord {
  at: string;
  event: "request" | "decision" | "grant-created" | "grant-revoked" |
    "outcome" | "stale" | "evaluation-failed";
  capability: PermissionCapability;
  target: string;
  workspace?: string;
  policyReason?: PermissionPolicyReason;
  decision?: PermissionChoice | "existing" | "allow-all";
  scope?: PermissionGrantScope | "once";
  outcome?: "succeeded" | "failed";
}

interface PermissionDocument {
  schemaVersion: 1;
  grants: PermissionGrant[];
  audit: AuditRecord[];
}

interface PermissionFileSystem {
  lstat: typeof lstat;
  mkdir: typeof mkdir;
  open: typeof open;
  readFile: typeof readFile;
  rename: typeof rename;
  renameSync: typeof renameSync;
  rm: typeof rm;
}

export interface PermissionServiceDependencies {
  policyEvaluator?: PolicyEvaluator;
  fileSystem?: Partial<PermissionFileSystem>;
  now?: () => Date;
  createId?: () => string;
  isToolPermissionsAllowAllEnabled?: () => boolean;
}

const maximumTargetLength = 2048;
const maximumGrants = 1000;
const maximumAuditRecords = 1000;
const maximumDocumentBytes = 8 * 1024 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const emptyDocument: PermissionDocument = { schemaVersion: 1, grants: [], audit: [] };

export class PermissionService {
  private readonly permissionsDirectory: string;
  private readonly documentPath: string;
  private readonly fileSystem: PermissionFileSystem;
  private readonly policyEvaluator: PolicyEvaluator | undefined;
  private readonly now: () => Date;
  private readonly createId: () => string;
  private readonly prompt: PermissionPrompt;
  private readonly isToolPermissionsAllowAllEnabled: (() => boolean) | undefined;
  private sessionGrants: PermissionGrant[] = [];
  private policyPromise: Promise<PolicyEvaluator> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private readonly packApprovals: PackSiteApprovalStore;

  constructor(
    userDataDirectory: string,
    prompt: PermissionPrompt,
    dependencies: PermissionServiceDependencies = {}
  ) {
    if (!path.isAbsolute(userDataDirectory)) {
      throw new Error("Permission storage needs an absolute app data path.");
    }
    this.permissionsDirectory = path.join(userDataDirectory, "permissions");
    this.documentPath = path.join(this.permissionsDirectory, "permissions.json");
    this.fileSystem = {
      lstat: dependencies.fileSystem?.lstat ?? lstat,
      mkdir: dependencies.fileSystem?.mkdir ?? mkdir,
      open: dependencies.fileSystem?.open ?? open,
      readFile: dependencies.fileSystem?.readFile ?? readFile,
      rename: dependencies.fileSystem?.rename ?? rename,
      renameSync: dependencies.fileSystem?.renameSync ?? renameSync,
      rm: dependencies.fileSystem?.rm ?? rm
    };
    this.policyEvaluator = dependencies.policyEvaluator;
    this.now = dependencies.now ?? (() => new Date());
    this.createId = dependencies.createId ?? randomUUID;
    this.prompt = prompt;
    this.isToolPermissionsAllowAllEnabled = dependencies.isToolPermissionsAllowAllEnabled;
    this.packApprovals = new PackSiteApprovalStore(
      path.join(this.permissionsDirectory, "pack-source-approvals.json"),
      { fileSystem: this.fileSystem, now: this.now }
    );
  }

  authorize(
    input: PermissionRequest,
    stillCurrent?: () => boolean
  ): Promise<void> {
    return this.serialize(async () => {
      const { capability, target, workspace, facts } = input;
      const request = normalizeRequest(capability, target, workspace);
      let document = await this.readDocument();
      const auditWorkspace = request.workspaceHash
        ? { workspace: request.workspaceHash }
        : {};
      document = await this.saveDocument({
        ...document,
        audit: appendAudit(document.audit, this.auditRecord({
          event: "request",
          capability,
          target: request.target,
          ...auditWorkspace
        }))
      });

      if (!isCurrent(stillCurrent)) {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "stale",
            capability,
            target: request.target,
            ...auditWorkspace
          }))
        });
        throw new Error("The permission request is no longer current.");
      }

      const currentGrants = [...document.grants, ...this.sessionGrants];
      let policyDecision: PermissionPolicyDecision;
      try {
        policyDecision = await this.evaluatePolicy({
          capability,
          target: request.target,
          ...(request.workspaceHash ? { workspace: request.workspaceHash } : {}),
          facts,
          grants: currentGrants.map((grant) => policyGrant(grant))
        });
      } catch {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "evaluation-failed",
            capability,
            target: request.target,
            ...auditWorkspace
          }))
        });
        throw new Error("The permission policy could not be evaluated.");
      }

      if (policyDecision.outcome === "allow") {
        document = await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: "existing",
            policyReason: policyDecision.reason,
            ...auditWorkspace
          }))
        });
        if (!isCurrent(stillCurrent)) {
          await this.saveDocument({
            ...document,
            audit: appendAudit(document.audit, this.auditRecord({
              event: "stale",
              capability,
              target: request.target,
              ...auditWorkspace
            }))
          });
          throw new Error("The permission request is no longer current.");
        }
        return;
      }

      if (policyDecision.outcome === "deny") {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: "deny",
            policyReason: policyDecision.reason,
            ...auditWorkspace
          }))
        });
        throw permissionDenial(policyDecision.reason);
      }

      if (this.isToolPermissionsAllowAllEnabled?.() === true) {
        document = await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: "allow-all",
            policyReason: policyDecision.reason,
            ...auditWorkspace
          }))
        });
        if (this.isToolPermissionsAllowAllEnabled?.() === true) {
          if (!isCurrent(stillCurrent)) {
            await this.saveDocument({
              ...document,
              audit: appendAudit(document.audit, this.auditRecord({
                event: "stale",
                capability,
                target: request.target,
                ...auditWorkspace
              }))
            });
            throw new Error("The permission request is no longer current.");
          }
          return;
        }
      }

      let choice: PermissionChoice;
      try {
        choice = await this.prompt({
          capability,
          target: request.target,
          ...(workspace !== undefined ? { workspace } : {})
        });
      } catch {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: "deny",
            ...auditWorkspace
          }))
        });
        throw new Error("Permission was denied.");
      }

      if (!isPermissionChoice(choice) || choice === "deny" ||
          (choice === "workspace" && !request.workspaceHash)) {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: "deny",
            ...auditWorkspace
          }))
        });
        throw new Error("Permission was denied.");
      }

      if (!isCurrent(stillCurrent)) {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit,
            this.auditRecord({
              event: "decision",
              capability,
              target: request.target,
              decision: choice,
              ...auditWorkspace
            }),
            this.auditRecord({
              event: "stale",
              capability,
              target: request.target,
              ...auditWorkspace
            }))
        });
        throw new Error("The permission request is no longer current.");
      }

      const scope = choiceToScope(choice);
      const grant: PermissionGrant = {
        id: this.createId(),
        capability,
        target: request.target,
        scope: scope ?? "session",
        ...(choice === "workspace" && request.workspaceHash
          ? { workspace: request.workspaceHash }
          : {}),
        createdAt: this.timestamp()
      };
      if (!uuidPattern.test(grant.id)) {
        throw new Error("A permission grant could not be created.");
      }

      let grantDecision: PermissionPolicyDecision;
      try {
        grantDecision = await this.evaluatePolicy({
          capability,
          target: request.target,
          ...(request.workspaceHash ? { workspace: request.workspaceHash } : {}),
          facts,
          grants: [
            ...currentGrants.map((currentGrant) => policyGrant(currentGrant)),
            policyGrant(grant, choice === "once")
          ]
        });
      } catch {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit,
            this.auditRecord({
              event: "decision",
              capability,
              target: request.target,
              decision: choice,
              ...auditWorkspace
            }),
            this.auditRecord({
              event: "evaluation-failed",
              capability,
              target: request.target,
              ...auditWorkspace
            }))
        });
        throw new Error("The permission policy could not approve this grant.");
      }
      if (grantDecision.outcome !== "allow") {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "decision",
            capability,
            target: request.target,
            decision: choice,
            policyReason: grantDecision.reason,
            ...auditWorkspace
          }))
        });
        throw new Error("The permission policy could not approve this grant.");
      }

      const audit = [
        this.auditRecord({
          event: "decision",
          capability,
          target: request.target,
          decision: choice,
          ...auditWorkspace
        }),
        this.auditRecord({
          event: "grant-created",
          capability,
          target: request.target,
          scope: choice === "once" ? "once" : scope!,
          ...auditWorkspace
        })
      ];
      const persistent = choice === "always" || choice === "workspace";
      const next = {
        ...document,
        grants: persistent ? [...document.grants, grant] : document.grants,
        audit: appendAudit(document.audit, ...audit)
      };
      if (next.grants.length + this.sessionGrants.length +
          (choice === "session" ? 1 : 0) > maximumGrants) {
        throw new Error("The permission grant limit was reached.");
      }

      document = await this.saveDocument(next, stillCurrent);
      if (!isCurrent(stillCurrent)) {
        const staleDocument = {
          ...document,
          grants: persistent
            ? document.grants.filter((item) => item.id !== grant.id)
            : document.grants,
          audit: appendAudit(document.audit, this.auditRecord({
            event: "stale",
            capability,
            target: request.target,
            ...auditWorkspace
          }))
        };
        try {
          await this.saveDocument(staleDocument);
        } catch {
          throw new Error("The stale permission grant could not be removed.");
        }
        throw new Error("The permission request is no longer current.");
      }
      if (choice === "session") {
        this.sessionGrants = [...this.sessionGrants, grant];
      }
    });
  }

  list(): Promise<PermissionGrant[]> {
    return this.serialize(async () => {
      const document = await this.readDocument();
      return structuredClone([...document.grants, ...this.sessionGrants]);
    });
  }

  revoke(id: string): Promise<void> {
    return this.serialize(async () => {
      if (typeof id !== "string" || !uuidPattern.test(id)) {
        throw new Error("The permission grant ID is invalid.");
      }
      const document = await this.readDocument();
      const saved = document.grants.find((grant) => grant.id === id);
      const session = this.sessionGrants.find((grant) => grant.id === id);
      const grant = saved ?? session;
      if (!grant) {
        throw new Error("The permission grant was not found.");
      }
      const audit = this.auditRecord({
        event: "grant-revoked",
        capability: grant.capability,
        target: grant.target,
        scope: grant.scope,
        ...(grant.workspace ? { workspace: grant.workspace } : {})
      });
      if (saved) {
        await this.saveDocument({
          ...document,
          grants: document.grants.filter((item) => item.id !== id),
          audit: appendAudit(document.audit, audit)
        });
      } else {
        await this.saveDocument({
          ...document,
          audit: appendAudit(document.audit, audit)
        });
        this.sessionGrants = this.sessionGrants.filter((item) => item.id !== id);
      }
    });
  }

  recordOutcome(
    capability: PermissionCapability,
    target: string,
    outcome: "succeeded" | "failed"
  ): Promise<void> {
    return this.serialize(async () => {
      if (outcome !== "succeeded" && outcome !== "failed") {
        throw new Error("The operation outcome is invalid.");
      }
      const request = normalizeRequest(capability, target);
      const document = await this.readDocument();
      await this.saveDocument({
        ...document,
        audit: appendAudit(document.audit, this.auditRecord({
          event: "outcome",
          capability,
          target: request.target,
          outcome
        }))
      });
    });
  }

  readPackSiteApprovalsSync(): PackSiteApprovalsDocument {
    return this.packApprovals.readDocumentSync();
  }

  listPackSiteApprovals(): ReturnType<PackSiteApprovalStore["listAll"]> {
    return this.packApprovals.listAll();
  }

  getPackSiteApprovals(
    packScopeKey: string
  ): ReturnType<PackSiteApprovalStore["get"]> {
    return this.packApprovals.get(packScopeKey);
  }

  approvePackSiteOrigin(
    packScopeKey: string,
    origin: string,
    kind: "origin" | "asset" | "frame" = "origin",
    sourceOrigin?: string
  ): Promise<void> {
    return this.packApprovals.approve(packScopeKey, origin, kind, sourceOrigin);
  }

  denyPackSiteOrigin(packScopeKey: string, origin: string): Promise<void> {
    return this.packApprovals.deny(packScopeKey, origin);
  }

  forgetPackSiteApprovals(packScopeKey: string): Promise<void> {
    return this.packApprovals.remove(packScopeKey);
  }

  promotePackSiteApprovals(fromScopeKey: string, toScopeKey: string): Promise<void> {
    return this.packApprovals.promote(fromScopeKey, toScopeKey);
  }

  private async evaluatePolicy(input: PolicyInput): Promise<PermissionPolicyDecision> {
    const evaluator = await this.getEvaluator();
    const result = await evaluator.evaluate(input);
    if (!Array.isArray(result) || result.length !== 1 || !isRecord(result[0]) ||
        !isRecord(result[0].result) ||
        !isPermissionPolicyDecision(result[0].result)) {
      throw new Error("The permission policy returned an invalid result.");
    }
    return result[0].result;
  }

  private getEvaluator(): Promise<PolicyEvaluator> {
    if (this.policyEvaluator) return Promise.resolve(this.policyEvaluator);
    this.policyPromise ??= (async () => {
      const wasm = await this.fileSystem.readFile(
        path.join(__dirname, "permissions-policy.wasm")
      );
      const policy: LoadedPolicy = await loadPolicy(wasm);
      return policy;
    })();
    return this.policyPromise;
  }

  private async readDocument(): Promise<PermissionDocument> {
    await this.ensureStorageDirectory();
    try {
      const info = await this.fileSystem.lstat(this.documentPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maximumDocumentBytes) {
        throw new Error("The permission file is unsafe or too large.");
      }
      return parseDocument((await this.fileSystem.readFile(this.documentPath, "utf8")) as string);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return structuredClone(emptyDocument);
      throw new Error("Permission data could not be loaded.");
    }
  }

  private async saveDocument(
    document: PermissionDocument,
    stillCurrent?: () => boolean
  ): Promise<PermissionDocument> {
    if (document.grants.length > maximumGrants) {
      throw new Error("The permission grant limit was reached.");
    }
    const bounded: PermissionDocument = {
      schemaVersion: 1,
      grants: document.grants,
      audit: document.audit.slice(-maximumAuditRecords)
    };
    const contents = `${JSON.stringify(bounded, null, 2)}\n`;
    if (Buffer.byteLength(contents, "utf8") > maximumDocumentBytes) {
      throw new Error("Permission data is too large to save.");
    }
    await this.ensureStorageDirectory();
    const temporaryPath = path.join(this.permissionsDirectory, `.permissions.${randomUUID()}.tmp`);
    let handle: FileHandle | undefined;
    let committed = false;
    try {
      handle = await this.fileSystem.open(temporaryPath, "wx", 0o600);
      await handle.writeFile(contents, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;

      const written = await this.fileSystem.readFile(temporaryPath, "utf8");
      if (JSON.stringify(parseDocument(written as string)) !== JSON.stringify(bounded)) {
        throw new Error("The saved permission data did not match.");
      }
      if (!isCurrent(stillCurrent)) {
        throw new Error("The permission request is no longer current.");
      }
      if (stillCurrent) {
        // Keep the final context check and grant commit in the same event-loop turn.
        this.fileSystem.renameSync(temporaryPath, this.documentPath);
      } else {
        await this.fileSystem.rename(temporaryPath, this.documentPath);
      }
      committed = true;
      return bounded;
    } catch {
      throw new Error("Permission data could not be saved.");
    } finally {
      await handle?.close().catch(() => undefined);
      if (!committed) {
        await this.fileSystem.rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }

  private async ensureStorageDirectory(): Promise<void> {
    try {
      await this.fileSystem.mkdir(this.permissionsDirectory, { recursive: true, mode: 0o700 });
      const info = await this.fileSystem.lstat(this.permissionsDirectory);
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new Error("The permission folder is not a regular folder.");
      }
    } catch {
      throw new Error("Permission storage is not available.");
    }
  }

  private auditRecord(
    record: Omit<AuditRecord, "at"> & { at?: string }
  ): AuditRecord {
    return { ...record, at: record.at ?? this.timestamp() };
  }

  private timestamp(): string {
    const value = this.now().toISOString();
    if (!Number.isFinite(Date.parse(value))) {
      throw new Error("The permission clock returned an invalid time.");
    }
    return value;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

function normalizeRequest(
  capability: PermissionCapability,
  target: string,
  workspace?: string
): { target: string; workspaceHash?: string } {
  if (!(permissionCapabilities as readonly string[]).includes(capability)) {
    throw new Error("The permission capability is not supported.");
  }
  if (typeof target !== "string" || target.length === 0 || target.length > maximumTargetLength) {
    throw new Error("The permission target is invalid.");
  }

  if (capability === "clipboard.write") {
    if (target !== "review-script") {
      throw new Error("The clipboard permission target is invalid.");
    }
  } else if (capability === "project.apply") {
    if (/[\u0000-\u001f\u007f]/.test(target)) {
      throw new Error("The project permission target is invalid.");
    }
  } else {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      throw new Error("The permission target must be an origin.");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.origin !== target) {
      throw new Error("The permission target must be a safe HTTP or HTTPS origin.");
    }
  }

  if (workspace === undefined) return { target };
  if (typeof workspace !== "string" || !path.isAbsolute(workspace)) {
    throw new Error("The trusted workspace identity is invalid.");
  }
  const canonical = path.normalize(path.resolve(workspace));
  const identity = process.platform === "win32" ? canonical.toLowerCase() : canonical;
  return {
    target,
    workspaceHash: createHash("sha256").update(identity, "utf8").digest("hex")
  };
}

function policyGrant(
  grant: PermissionGrant,
  once = false
): PolicyInput["grants"][number] {
  return {
    capability: grant.capability,
    target: grant.target,
    scope: once ? "once" : grant.scope,
    ...(grant.workspace ? { workspace: grant.workspace } : {})
  };
}

function choiceToScope(choice: PermissionChoice): PermissionGrantScope | undefined {
  switch (choice) {
    case "once":
      return undefined;
    case "session":
    case "workspace":
    case "always":
      return choice;
    case "deny":
      return undefined;
  }
}

function isPermissionChoice(value: unknown): value is PermissionChoice {
  return value === "deny" || value === "once" || value === "session" ||
    value === "workspace" || value === "always";
}

function isCurrent(stillCurrent?: () => boolean): boolean {
  if (!stillCurrent) return true;
  try {
    return stillCurrent() === true;
  } catch {
    return false;
  }
}

function appendAudit(audit: AuditRecord[], ...records: AuditRecord[]): AuditRecord[] {
  return [...audit, ...records].slice(-maximumAuditRecords);
}

function parseDocument(contents: string): PermissionDocument {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new Error("The permission file is not valid JSON.");
  }
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "grants", "audit"]) ||
      value.schemaVersion !== 1 || !Array.isArray(value.grants) || !Array.isArray(value.audit) ||
      value.grants.length > maximumGrants || value.audit.length > maximumAuditRecords) {
    throw new Error("The permission file has an invalid format.");
  }

  const grants = value.grants.map(parseGrant);
  const keys = grants.map((grant) =>
    `${grant.capability}\0${grant.target}\0${grant.scope}\0${grant.workspace ?? ""}`
  );
  if (new Set(grants.map((grant) => grant.id)).size !== grants.length ||
      new Set(keys).size !== grants.length) {
    throw new Error("The permission file has duplicate grants.");
  }
  return {
    schemaVersion: 1,
    grants,
    audit: value.audit.map(parseAuditRecord)
  };
}

function parseGrant(value: unknown): PermissionGrant {
  if (!isRecord(value) || !hasOnlyKeys(value,
    ["id", "capability", "target", "scope", "workspace", "createdAt"],
    ["workspace"]) ||
      typeof value.id !== "string" || !uuidPattern.test(value.id) ||
      !isCapability(value.capability) || typeof value.target !== "string" ||
      !isScope(value.scope) || typeof value.createdAt !== "string" ||
      !isIsoTimestamp(value.createdAt)) {
    throw new Error("The permission file has an invalid grant.");
  }
  const request = normalizeRequest(value.capability, value.target);
  if (value.scope === "workspace") {
    if (typeof value.workspace !== "string" || !/^[0-9a-f]{64}$/.test(value.workspace)) {
      throw new Error("The permission file has an invalid workspace grant.");
    }
  } else if (value.workspace !== undefined) {
    throw new Error("The permission file has an unexpected workspace identity.");
  }
  return {
    id: value.id,
    capability: value.capability,
    target: request.target,
    scope: value.scope,
    ...(value.workspace !== undefined ? { workspace: value.workspace } : {}),
    createdAt: value.createdAt
  };
}

function parseAuditRecord(value: unknown): AuditRecord {
  if (!isRecord(value) || !isAuditEvent(value.event)) {
    throw new Error("The permission file has an invalid audit record.");
  }
  const required = ["at", "event", "capability", "target"];
  const optional = ["workspace", "policyReason"];
  if (value.event === "decision") required.push("decision");
  if (value.event === "grant-created" || value.event === "grant-revoked") required.push("scope");
  if (value.event === "outcome") required.push("outcome");
  if (!hasOnlyKeys(value, [...required, ...optional], optional) ||
      typeof value.at !== "string" || !isIsoTimestamp(value.at) ||
      !isCapability(value.capability) || typeof value.target !== "string") {
    throw new Error("The permission file has an invalid audit record.");
  }
  normalizeRequest(value.capability, value.target);
  if (value.workspace !== undefined &&
      (typeof value.workspace !== "string" || !/^[0-9a-f]{64}$/.test(value.workspace))) {
    throw new Error("The permission file has an invalid workspace hash.");
  }
  if (value.decision !== undefined &&
      !(isPermissionChoice(value.decision) || value.decision === "existing" || value.decision === "allow-all")) {
    throw new Error("The permission file has an invalid decision.");
  }
  if (value.policyReason !== undefined && !isPermissionPolicyReason(value.policyReason)) {
    throw new Error("The permission file has an invalid policy reason.");
  }
  if (value.scope !== undefined && value.scope !== "once" && !isScope(value.scope)) {
    throw new Error("The permission file has an invalid scope.");
  }
  if (value.outcome !== undefined &&
      value.outcome !== "succeeded" && value.outcome !== "failed") {
    throw new Error("The permission file has an invalid outcome.");
  }
  return value as unknown as AuditRecord;
}

function isCapability(value: unknown): value is PermissionCapability {
  return typeof value === "string" &&
    (permissionCapabilities as readonly string[]).includes(value);
}

function isPermissionPolicyDecision(value: unknown): value is PermissionPolicyDecision {
  if (!isRecord(value)) return false;
  return value.outcome === "allow" || value.outcome === "request-approval" || value.outcome === "deny"
    ? isPermissionPolicyReason(value.reason)
    : false;
}

function isPermissionPolicyReason(value: unknown): value is PermissionPolicyReason {
  return value === "matching-grant" || value === "missing-grant" ||
    value === "invalid-network-request" || value === "invalid-external-url" ||
    value === "invalid-clipboard-payload" || value === "invalid-proposal-format" ||
    value === "invalid-proposal-target" || value === "invalid-proposal-digest" ||
    value === "stale-proposal" || value === "unsupported-capability";
}

function permissionDenial(reason: PermissionPolicyReason): Error {
  switch (reason) {
    case "invalid-network-request":
      return new Error("The link request failed its required checks.");
    case "invalid-external-url":
      return new Error("The link does not meet the requirements for opening in a browser.");
    case "invalid-clipboard-payload":
      return new Error("The review script does not use a supported clipboard format.");
    case "invalid-proposal-format":
      return new Error("The proposal does not match the supported story format.");
    case "invalid-proposal-target":
      return new Error("The proposal target is not part of the current project.");
    case "invalid-proposal-digest":
      return new Error("The proposal changed after validation.");
    case "stale-proposal":
      return new Error("The project changed. Prepare and review a new proposal.");
    case "unsupported-capability":
      return new Error("The permission operation is not supported.");
    case "matching-grant":
    case "missing-grant":
      return new Error("Permission was denied.");
  }
}

function isScope(value: unknown): value is PermissionGrantScope {
  return value === "session" || value === "workspace" || value === "always";
}

function isAuditEvent(value: unknown): value is AuditRecord["event"] {
  return value === "request" || value === "decision" || value === "grant-created" ||
    value === "grant-revoked" || value === "outcome" || value === "stale" ||
    value === "evaluation-failed";
}

function isIsoTimestamp(value: string): boolean {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  return hasOnlyKeys(value, expected);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: string[],
  optional: string[] = []
): boolean {
  const keys = Object.keys(value).sort();
  const sortedAllowed = allowed.filter((key) => !optional.includes(key)).sort();
  return sortedAllowed.every((key) => keys.includes(key)) &&
    keys.every((key) => allowed.includes(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}

const maxPackScopeEntries = 500;
const maxOriginsPerPackScope = 200;
const maxPackApprovalsBytes = 2 * 1024 * 1024;
const packScopeKeyPattern = /^(?:intake|pack):[a-zA-Z0-9._-]{1,128}$/u;
const emptyPackApprovalsDocument: PackSiteApprovalsDocument = { schemaVersion: 1, approvals: {} };

export class PackSiteApprovalStore {
  private readonly directory: string;
  private readonly filePath: string;
  private readonly fileSystem: PermissionFileSystem;
  private readonly now: () => Date;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    filePath: string,
    dependencies: {
      fileSystem?: Partial<PermissionFileSystem>;
      now?: () => Date;
    } = {}
  ) {
    if (!path.isAbsolute(filePath)) {
      throw new Error("Pack site approval storage needs an absolute path.");
    }
    this.filePath = path.resolve(filePath);
    this.directory = path.dirname(this.filePath);
    this.fileSystem = {
      lstat: dependencies.fileSystem?.lstat ?? lstat,
      mkdir: dependencies.fileSystem?.mkdir ?? mkdir,
      open: dependencies.fileSystem?.open ?? open,
      readFile: dependencies.fileSystem?.readFile ?? readFile,
      rename: dependencies.fileSystem?.rename ?? rename,
      renameSync: dependencies.fileSystem?.renameSync ?? renameSync,
      rm: dependencies.fileSystem?.rm ?? rm
    };
    this.now = dependencies.now ?? (() => new Date());
  }

  static forUserData(userDataDirectory: string): PackSiteApprovalStore {
    return new PackSiteApprovalStore(
      path.join(userDataDirectory, "permissions", "pack-source-approvals.json")
    );
  }

  readDocumentSync(): PackSiteApprovalsDocument {
    try {
      const resolvedDir = path.resolve(this.directory);
      const dirLstat = lstatSync(resolvedDir);
      if (!dirLstat.isDirectory() || dirLstat.isSymbolicLink()) {
        return structuredClone(emptyPackApprovalsDocument);
      }
      const canonicalDir = realpathSync(resolvedDir);
      const parentDir = path.dirname(resolvedDir);
      const expectedCanonicalDir = parentDir === resolvedDir
        ? resolvedDir
        : path.join(realpathSync(parentDir), path.basename(resolvedDir));
      if (normalizeFilesystemPath(expectedCanonicalDir) !== normalizeFilesystemPath(canonicalDir)) {
        return structuredClone(emptyPackApprovalsDocument);
      }
      const dirInfo = statSync(canonicalDir);
      if (!dirInfo.isDirectory()) return structuredClone(emptyPackApprovalsDocument);
      const info = lstatSync(this.filePath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maxPackApprovalsBytes) {
        return structuredClone(emptyPackApprovalsDocument);
      }
      const canonicalFile = realpathSync(this.filePath);
      if (!isWithinCanonicalDir(canonicalDir, canonicalFile)) {
        return structuredClone(emptyPackApprovalsDocument);
      }
      return parsePackApprovalsDocument(readFileSync(this.filePath, "utf8"));
    } catch {
      return structuredClone(emptyPackApprovalsDocument);
    }
  }

  listAll(): Promise<Record<string, {
    origins: string[]; assetOrigins: string[]; deniedOrigins: string[];
    frameOrigins?: string[]; frameOriginsBySource?: Record<string, string[]>;
  }>> {
    return this.serialize(async () => {
      const document = await this.readDocument();
      const out: Record<string, {
        origins: string[]; assetOrigins: string[]; deniedOrigins: string[];
        frameOrigins?: string[]; frameOriginsBySource?: Record<string, string[]>;
      }> = {};
      for (const [scopeKey, entry] of Object.entries(document.approvals)) {
        out[scopeKey] = {
          origins: [...entry.origins],
          assetOrigins: [...entry.assetOrigins],
          ...(entry.frameOrigins?.length ? { frameOrigins: [...entry.frameOrigins] } : {}),
          ...(entry.frameOriginsBySource
            ? { frameOriginsBySource: structuredClone(entry.frameOriginsBySource) }
            : {}),
          deniedOrigins: [...(entry.deniedOrigins ?? [])]
        };
      }
      return out;
    });
  }

  get(packScopeKey: string): Promise<{
    origins: string[]; assetOrigins: string[]; deniedOrigins: string[];
    frameOrigins?: string[]; frameOriginsBySource?: Record<string, string[]>;
  }> {
    const scopeKey = normalizePackScope(packScopeKey);
    return this.serialize(async () => {
      const document = await this.readDocument();
      const entry = document.approvals[scopeKey];
      return {
        origins: entry ? [...entry.origins] : [],
        assetOrigins: entry ? [...entry.assetOrigins] : [],
        ...(entry?.frameOrigins?.length ? { frameOrigins: [...entry.frameOrigins] } : {}),
        ...(entry?.frameOriginsBySource
          ? { frameOriginsBySource: structuredClone(entry.frameOriginsBySource) }
          : {}),
        deniedOrigins: entry?.deniedOrigins ? [...entry.deniedOrigins] : []
      };
    });
  }

  approve(
    packScopeKey: string,
    targetUrlOrOrigin: string,
    kind: "origin" | "asset" | "frame" = "origin",
    sourceUrlOrOrigin?: string
  ): Promise<void> {
    const scopeKey = normalizePackScope(packScopeKey);
    const origin = normalizeHttpOrigin(targetUrlOrOrigin);
    const sourceOrigin = kind !== "origin" && sourceUrlOrOrigin !== undefined
      ? normalizeHttpOrigin(sourceUrlOrOrigin)
      : undefined;
    return this.serialize(async () => {
      const document = await this.readDocument();
      const existing = document.approvals[scopeKey] ?? {
        origins: [],
        assetOrigins: [],
        frameOrigins: [],
        updatedAt: this.timestamp()
      };
      const targetList = kind === "asset"
        ? existing.assetOrigins
        : kind === "frame"
          ? (existing.frameOrigins ?? [])
          : existing.origins;
      const existingDenied = existing.deniedOrigins ?? [];
      if (kind !== "origin" && existingDenied.includes(origin)) return;
      const hadDenied = kind === "origin" && existingDenied.includes(origin);
      const existingBySource = kind === "frame"
        ? (existing.frameOriginsBySource ?? {})
        : (existing.assetOriginsBySource ?? {});
      const sourceAssets = sourceOrigin ? (existingBySource[sourceOrigin] ?? []) : undefined;
      const alreadyRecordedForSource = sourceOrigin ? sourceAssets!.includes(origin) : true;
      if (targetList.includes(origin) && !hadDenied && alreadyRecordedForSource) return;
      if (!targetList.includes(origin) && targetList.length >= maxOriginsPerPackScope) {
        throw new Error("The Pack site approval limit was reached.");
      }
      if (sourceOrigin && !sourceAssets!.includes(origin) && sourceAssets!.length >= maxOriginsPerPackScope) {
        throw new Error("The Pack site approval limit was reached.");
      }
      const nextOrigins = kind === "origin" && !existing.origins.includes(origin)
        ? [...existing.origins, origin]
        : [...existing.origins];
      const nextAssets = kind === "asset" && !existing.assetOrigins.includes(origin)
        ? [...existing.assetOrigins, origin]
        : [...existing.assetOrigins];
      const nextFrames = kind === "frame" && !(existing.frameOrigins ?? []).includes(origin)
        ? [...(existing.frameOrigins ?? []), origin]
        : [...(existing.frameOrigins ?? [])];
      const nextBySource: Record<string, string[]> = {};
      for (const [src, list] of Object.entries(existingBySource)) {
        nextBySource[src] = [...list];
      }
      if (sourceOrigin) {
        const list = nextBySource[sourceOrigin] ?? [];
        if (!list.includes(origin)) list.push(origin);
        nextBySource[sourceOrigin] = list;
      }
      const nextDenied = kind === "origin"
        ? existingDenied.filter((item) => item !== origin)
        : existingDenied;
      const nextEntry: PackSiteApprovalEntry = {
        origins: nextOrigins,
        assetOrigins: nextAssets,
        ...(kind === "frame"
          ? (Object.keys(existing.assetOriginsBySource ?? {}).length
              ? { assetOriginsBySource: structuredClone(existing.assetOriginsBySource) }
              : {})
          : (Object.keys(nextBySource).length ? { assetOriginsBySource: nextBySource } : {})),
        ...(nextFrames.length ? { frameOrigins: nextFrames } : {}),
        ...(kind === "frame"
          ? (Object.keys(nextBySource).length ? { frameOriginsBySource: nextBySource } : {})
          : (Object.keys(existing.frameOriginsBySource ?? {}).length
              ? { frameOriginsBySource: structuredClone(existing.frameOriginsBySource) }
              : {})),
        ...(nextDenied.length ? { deniedOrigins: nextDenied } : {}),
        updatedAt: this.timestamp()
      };
      const approvals = { ...document.approvals, [scopeKey]: nextEntry };
      if (Object.keys(approvals).length > maxPackScopeEntries) {
        throw new Error("The Pack approval scope limit was reached.");
      }
      await this.saveDocument({ schemaVersion: 1, approvals });
    });
  }

  deny(packScopeKey: string, targetUrlOrOrigin: string): Promise<void> {
    const scopeKey = normalizePackScope(packScopeKey);
    const origin = normalizeHttpOrigin(targetUrlOrOrigin);
    return this.serialize(async () => {
      const document = await this.readDocument();
      const existing = document.approvals[scopeKey] ?? {
        origins: [],
        assetOrigins: [],
        updatedAt: this.timestamp()
      };
      const existingDenied = existing.deniedOrigins ?? [];
      const existingBySource = existing.assetOriginsBySource ?? {};
      const existingFramesBySource = existing.frameOriginsBySource ?? {};
      const hadSourceAsset = Object.values(existingBySource).some((list) => list.includes(origin));
      const hadSourceFrame = Object.values(existingFramesBySource).some((list) => list.includes(origin));
      const hadApproved = existing.origins.includes(origin) || existing.assetOrigins.includes(origin) ||
        (existing.frameOrigins ?? []).includes(origin) || hadSourceAsset || hadSourceFrame;
      if (existingDenied.includes(origin) && !hadApproved) return;
      if (!existingDenied.includes(origin) && existingDenied.length >= maxOriginsPerPackScope) {
        throw new Error("The Pack site denial limit was reached.");
      }
      const nextOrigins = existing.origins.filter((item) => item !== origin);
      const nextAssets = existing.assetOrigins.filter((item) => item !== origin);
      const nextFrames = (existing.frameOrigins ?? []).filter((item) => item !== origin);
      const nextBySource: Record<string, string[]> = {};
      for (const [src, list] of Object.entries(existingBySource)) {
        if (src === origin) continue;
        const filtered = list.filter((item) => item !== origin);
        if (filtered.length) nextBySource[src] = filtered;
      }
      const nextFramesBySource: Record<string, string[]> = {};
      for (const [src, list] of Object.entries(existingFramesBySource)) {
        if (src === origin) continue;
        const filtered = list.filter((item) => item !== origin);
        if (filtered.length) nextFramesBySource[src] = filtered;
      }
      const nextDenied = existingDenied.includes(origin)
        ? existingDenied
        : [...existingDenied, origin];
      const nextEntry: PackSiteApprovalEntry = {
        origins: nextOrigins,
        assetOrigins: nextAssets,
        ...(Object.keys(nextBySource).length ? { assetOriginsBySource: nextBySource } : {}),
        ...(nextFrames.length ? { frameOrigins: nextFrames } : {}),
        ...(Object.keys(nextFramesBySource).length ? { frameOriginsBySource: nextFramesBySource } : {}),
        deniedOrigins: nextDenied,
        updatedAt: this.timestamp()
      };
      const approvals = { ...document.approvals, [scopeKey]: nextEntry };
      if (Object.keys(approvals).length > maxPackScopeEntries) {
        throw new Error("The Pack approval scope limit was reached.");
      }
      await this.saveDocument({ schemaVersion: 1, approvals });
    });
  }

  promote(fromScopeKey: string, toScopeKey: string): Promise<void> {
    const fromKey = normalizePackScope(fromScopeKey);
    const toKey = normalizePackScope(toScopeKey);
    if (fromKey === toKey) return Promise.resolve();
    return this.serialize(async () => {
      const document = await this.readDocument();
      const source = document.approvals[fromKey];
      if (!source) return;
      const target = document.approvals[toKey];
      const mergedOrigins = Array.from(new Set([
        ...(target?.origins ?? []),
        ...source.origins
      ])).slice(0, maxOriginsPerPackScope);
      const mergedAssets = Array.from(new Set([
        ...(target?.assetOrigins ?? []),
        ...source.assetOrigins
      ])).slice(0, maxOriginsPerPackScope);
      const mergedFrames = Array.from(new Set([
        ...(target?.frameOrigins ?? []),
        ...(source.frameOrigins ?? [])
      ])).slice(0, maxOriginsPerPackScope);
      const mergedOriginSet = new Set(mergedOrigins);
      const mergedDenied = Array.from(new Set([
        ...(target?.deniedOrigins ?? []),
        ...(source.deniedOrigins ?? [])
      ])).filter((item) => !mergedOriginSet.has(item)).slice(0, maxOriginsPerPackScope);
      const deniedSet = new Set(mergedDenied);
      const mergedBySource: Record<string, string[]> = {};
      for (const mapSource of [target?.assetOriginsBySource, source.assetOriginsBySource]) {
        if (!mapSource) continue;
        for (const [src, list] of Object.entries(mapSource)) {
          const combined = Array.from(new Set([
            ...(mergedBySource[src] ?? []),
            ...list
          ])).filter((item) => !deniedSet.has(item)).slice(0, maxOriginsPerPackScope);
          if (combined.length) mergedBySource[src] = combined;
        }
      }
      const mergedFramesBySource: Record<string, string[]> = {};
      for (const mapSource of [target?.frameOriginsBySource, source.frameOriginsBySource]) {
        if (!mapSource) continue;
        for (const [src, list] of Object.entries(mapSource)) {
          const combined = Array.from(new Set([
            ...(mergedFramesBySource[src] ?? []),
            ...list
          ])).filter((item) => !deniedSet.has(item)).slice(0, maxOriginsPerPackScope);
          if (combined.length) mergedFramesBySource[src] = combined;
        }
      }
      const approvals = { ...document.approvals };
      delete approvals[fromKey];
      approvals[toKey] = {
        origins: mergedOrigins,
        assetOrigins: mergedAssets,
        ...(Object.keys(mergedBySource).length ? { assetOriginsBySource: mergedBySource } : {}),
        ...(mergedFrames.length ? { frameOrigins: mergedFrames } : {}),
        ...(Object.keys(mergedFramesBySource).length
          ? { frameOriginsBySource: mergedFramesBySource }
          : {}),
        ...(mergedDenied.length ? { deniedOrigins: mergedDenied } : {}),
        updatedAt: this.timestamp()
      };
      await this.saveDocument({ schemaVersion: 1, approvals });
    });
  }

  remove(packScopeKey: string): Promise<void> {
    const scopeKey = normalizePackScope(packScopeKey);
    return this.serialize(async () => {
      const document = await this.readDocument();
      if (!Object.hasOwn(document.approvals, scopeKey)) return;
      const approvals = { ...document.approvals };
      delete approvals[scopeKey];
      await this.saveDocument({ schemaVersion: 1, approvals });
    });
  }

  private async readDocument(): Promise<PackSiteApprovalsDocument> {
    const canonicalDir = await this.ensureStorageDirectory(false);
    if (!canonicalDir) return structuredClone(emptyPackApprovalsDocument);
    try {
      const info = await this.fileSystem.lstat(this.filePath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maxPackApprovalsBytes) {
        throw new Error("The Pack site approvals file is unsafe or too large.");
      }
      const canonicalFile = await realpath(this.filePath);
      if (!isWithinCanonicalDir(canonicalDir, canonicalFile)) {
        throw new Error("The Pack site approvals file is outside the permissions directory.");
      }
      return parsePackApprovalsDocument((await this.fileSystem.readFile(this.filePath, "utf8")) as string);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return structuredClone(emptyPackApprovalsDocument);
      throw new Error("Pack site approvals could not be loaded.");
    }
  }

  private async saveDocument(document: PackSiteApprovalsDocument): Promise<void> {
    const contents = `${JSON.stringify(document, null, 2)}\n`;
    if (Buffer.byteLength(contents, "utf8") > maxPackApprovalsBytes) {
      throw new Error("Pack site approvals are too large to save.");
    }
    await this.ensureStorageDirectory(true);
    const temporaryPath = path.join(this.directory, `.pack-source-approvals.${randomUUID()}.tmp`);
    let handle: FileHandle | undefined;
    let committed = false;
    try {
      handle = await this.fileSystem.open(temporaryPath, "wx", 0o600);
      await handle.writeFile(contents, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      const written = await this.fileSystem.readFile(temporaryPath, "utf8");
      if (JSON.stringify(parsePackApprovalsDocument(written as string)) !== JSON.stringify(document)) {
        throw new Error("The saved Pack site approvals did not match.");
      }
      await renameWithWindowsRetry(this.fileSystem, temporaryPath, this.filePath);
      committed = true;
    } finally {
      await handle?.close().catch(() => undefined);
      if (!committed) {
        await this.fileSystem.rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }

  private async ensureStorageDirectory(createIfMissing: boolean): Promise<string | null> {
    if (createIfMissing) {
      await this.fileSystem.mkdir(this.directory, { recursive: true, mode: 0o700 });
    }
    try {
      const resolvedDir = path.resolve(this.directory);
      const dirLstat = await this.fileSystem.lstat(resolvedDir);
      if (!dirLstat.isDirectory() || dirLstat.isSymbolicLink()) {
        throw new Error("The permission folder is not a regular folder.");
      }
      const canonicalDir = await realpath(resolvedDir);
      const parentDir = path.dirname(resolvedDir);
      const expectedCanonicalDir = parentDir === resolvedDir
        ? resolvedDir
        : path.join(await realpath(parentDir), path.basename(resolvedDir));
      if (normalizeFilesystemPath(expectedCanonicalDir) !== normalizeFilesystemPath(canonicalDir)) {
        throw new Error("The permission folder is not a regular folder.");
      }
      const info = await stat(canonicalDir);
      if (!info.isDirectory()) {
        throw new Error("The permission folder is not a regular folder.");
      }
      return canonicalDir;
    } catch (error) {
      if (!createIfMissing && errorCode(error) === "ENOENT") return null;
      throw error;
    }
  }

  private timestamp(): string {
    const value = this.now().toISOString();
    if (!Number.isFinite(Date.parse(value))) {
      throw new Error("The permission clock returned an invalid time.");
    }
    return value;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

function normalizePackScope(scopeKey: string): string {
  if (typeof scopeKey !== "string" || !packScopeKeyPattern.test(scopeKey)) {
    throw new Error("The Pack approval scope key is invalid.");
  }
  return scopeKey;
}

function normalizeHttpOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The Pack approval target must be an HTTP or HTTPS URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname || url.username || url.password) {
    throw new Error("The Pack approval target must be a safe HTTP or HTTPS origin.");
  }
  return url.origin;
}

function parsePackApprovalsDocument(contents: string): PackSiteApprovalsDocument {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new Error("The Pack site approvals file is not valid JSON.");
  }
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "approvals"]) ||
      value.schemaVersion !== 1 || !isRecord(value.approvals)) {
    throw new Error("The Pack site approvals file has an invalid format.");
  }
  const entries = Object.entries(value.approvals);
  if (entries.length > maxPackScopeEntries) {
    throw new Error("The Pack site approvals file exceeds the scope limit.");
  }
  const approvals: Record<string, PackSiteApprovalEntry> = {};
  for (const [scopeKey, rawEntry] of entries) {
    const normalizedScope = normalizePackScope(scopeKey);
    if (!isRecord(rawEntry) ||
        !hasOnlyKeys(
          rawEntry,
          ["origins", "assetOrigins", "assetOriginsBySource", "frameOrigins",
            "frameOriginsBySource", "deniedOrigins", "updatedAt"],
          ["deniedOrigins", "assetOriginsBySource", "frameOrigins", "frameOriginsBySource"],
        ) ||
        !Array.isArray(rawEntry.origins) || !Array.isArray(rawEntry.assetOrigins) ||
        rawEntry.origins.length > maxOriginsPerPackScope ||
        rawEntry.assetOrigins.length > maxOriginsPerPackScope ||
        (rawEntry.frameOrigins !== undefined &&
          (!Array.isArray(rawEntry.frameOrigins) ||
            rawEntry.frameOrigins.length > maxOriginsPerPackScope)) ||
        (rawEntry.assetOriginsBySource !== undefined && !isRecord(rawEntry.assetOriginsBySource)) ||
        (rawEntry.frameOriginsBySource !== undefined && !isRecord(rawEntry.frameOriginsBySource)) ||
        (rawEntry.deniedOrigins !== undefined &&
          (!Array.isArray(rawEntry.deniedOrigins) ||
            rawEntry.deniedOrigins.length > maxOriginsPerPackScope)) ||
        typeof rawEntry.updatedAt !== "string" || !isIsoTimestamp(rawEntry.updatedAt)) {
      throw new Error("The Pack site approvals entry is invalid.");
    }
    const origins = Array.from(new Set(rawEntry.origins.map((item) => {
      if (typeof item !== "string") throw new Error("Invalid origin.");
      const normalized = normalizeHttpOrigin(item);
      if (normalized !== item) throw new Error("Non-canonical origin.");
      return normalized;
    })));
    const assetOrigins = Array.from(new Set(rawEntry.assetOrigins.map((item) => {
      if (typeof item !== "string") throw new Error("Invalid asset origin.");
      const normalized = normalizeHttpOrigin(item);
      if (normalized !== item) throw new Error("Non-canonical asset origin.");
      return normalized;
    })));
    const frameOrigins = rawEntry.frameOrigins
      ? Array.from(new Set(rawEntry.frameOrigins.map((item) => {
          if (typeof item !== "string") throw new Error("Invalid frame origin.");
          const normalized = normalizeHttpOrigin(item);
          if (normalized !== item) throw new Error("Non-canonical frame origin.");
          return normalized;
        })))
      : undefined;
    let assetOriginsBySource: Record<string, string[]> | undefined;
    if (rawEntry.assetOriginsBySource !== undefined) {
      const entriesBySource = Object.entries(rawEntry.assetOriginsBySource);
      if (entriesBySource.length > maxOriginsPerPackScope) {
        throw new Error("Too many source entries in Pack site approvals.");
      }
      assetOriginsBySource = {};
      for (const [rawSrc, rawAssets] of entriesBySource) {
        const normalizedSrc = normalizeHttpOrigin(rawSrc);
        if (normalizedSrc !== rawSrc || !Array.isArray(rawAssets) ||
            rawAssets.length > maxOriginsPerPackScope) {
          throw new Error("Invalid source-scoped asset origins.");
        }
        assetOriginsBySource[normalizedSrc] = Array.from(new Set(rawAssets.map((item) => {
          if (typeof item !== "string") throw new Error("Invalid asset origin.");
          const normalized = normalizeHttpOrigin(item);
          if (normalized !== item) throw new Error("Non-canonical asset origin.");
          return normalized;
        })));
      }
    }
    let frameOriginsBySource: Record<string, string[]> | undefined;
    if (rawEntry.frameOriginsBySource !== undefined) {
      const entriesBySource = Object.entries(rawEntry.frameOriginsBySource);
      if (entriesBySource.length > maxOriginsPerPackScope) {
        throw new Error("Too many source entries in Pack site approvals.");
      }
      frameOriginsBySource = {};
      for (const [rawSrc, rawFrames] of entriesBySource) {
        const normalizedSrc = normalizeHttpOrigin(rawSrc);
        if (normalizedSrc !== rawSrc || !Array.isArray(rawFrames) ||
            rawFrames.length > maxOriginsPerPackScope) {
          throw new Error("Invalid source-scoped frame origins.");
        }
        frameOriginsBySource[normalizedSrc] = Array.from(new Set(rawFrames.map((item) => {
          if (typeof item !== "string") throw new Error("Invalid frame origin.");
          const normalized = normalizeHttpOrigin(item);
          if (normalized !== item) throw new Error("Non-canonical frame origin.");
          return normalized;
        })));
      }
    }
    const deniedOrigins = rawEntry.deniedOrigins
      ? Array.from(new Set(rawEntry.deniedOrigins.map((item) => {
          if (typeof item !== "string") throw new Error("Invalid denied origin.");
          const normalized = normalizeHttpOrigin(item);
          if (normalized !== item) throw new Error("Non-canonical denied origin.");
          return normalized;
        })))
      : undefined;
    approvals[normalizedScope] = {
      origins,
      assetOrigins,
      ...(assetOriginsBySource && Object.keys(assetOriginsBySource).length
        ? { assetOriginsBySource }
        : {}),
      ...(frameOrigins?.length ? { frameOrigins } : {}),
      ...(frameOriginsBySource && Object.keys(frameOriginsBySource).length
        ? { frameOriginsBySource }
        : {}),
      ...(deniedOrigins?.length ? { deniedOrigins } : {}),
      updatedAt: rawEntry.updatedAt
    };
  }
  return { schemaVersion: 1, approvals };
}

function normalizeFilesystemPath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isWithinCanonicalDir(canonicalDir: string, canonicalTarget: string): boolean {
  const root = normalizeFilesystemPath(canonicalDir);
  const target = normalizeFilesystemPath(canonicalTarget);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target === root || target.startsWith(prefix);
}

async function renameWithWindowsRetry(
  fileSystem: Pick<PermissionFileSystem, "rename">,
  from: string,
  to: string
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fileSystem.rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (!["EPERM", "EACCES", "EBUSY"].includes(String(code)) || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}
