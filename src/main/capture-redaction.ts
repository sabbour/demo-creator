export type SyntheticValueShape =
  | "empty"
  | "password"
  | "email"
  | "guid"
  | "number"
  | "multiline"
  | "text";

export type AccountControlKind =
  | "persona"
  | "account"
  | "tenant"
  | "directory"
  | "subscription"
  | "user"
  | "email";

export interface DomSensitiveHint {
  text: string;
  kind: AccountControlKind | "value" | "pii";
  shape?: SyntheticValueShape;
}

export interface RedactTextOptions {
  isAccountControl?: boolean;
  accountKind?: AccountControlKind | null;
  extraTerms?: ReadonlyArray<DomSensitiveHint | string>;
  preserveNumericIds?: boolean;
}

export interface RedactTextResult {
  value: string;
  replaced: boolean;
  extractedTerms: DomSensitiveHint[];
}

const SYNTHETIC_GUID = "00000000-0000-0000-0000-000000000000";
const SYNTHETIC_EMAIL = "alex@contoso.example";
const SYNTHETIC_LEGACY_EMAIL = "name@example.com";
const SYNTHETIC_PERSON_BASE = "Alex Doe";
const SYNTHETIC_ORG_BASE = "Contoso";

const SYNTHETIC_EXACT_VALUES = new Set<string>([
  SYNTHETIC_GUID,
  SYNTHETIC_EMAIL,
  SYNTHETIC_LEGACY_EMAIL,
  SYNTHETIC_PERSON_BASE,
  "Alex D",
  "Alex M. Doe",
  "Alex Morgan Doe",
  SYNTHETIC_ORG_BASE,
  "Contoso Org",
  "Contoso Dir",
  "Contoso Acct",
  "Contoso Tenant",
  "Contoso Directory",
  "Contoso Subscription",
  "Contoso Account",
  "Sample Tenant",
  "Sample Subscription",
  "Sample Directory",
  "Sample Account",
  "Sample User",
  "Sample text",
  "Sample option",
  "[redacted]",
  "[REDACTED]",
  "CONTOSO\\alex.doe",
  "(555) 010-0000",
  "+1 (555) 010-0000",
  "555-010-0000",
  "555.010.0000",
  "12345",
  "contoso.example",
  "tenant.contoso.example",
  "org.tenant.contoso.example",
]);

const GENERIC_UI_LABELS = new Set<string>([
  "account",
  "accounts",
  "my account",
  "account settings",
  "account menu",
  "account manager",
  "manage account",
  "view account",
  "profile",
  "my profile",
  "user profile",
  "profile settings",
  "profile menu",
  "user menu",
  "user settings",
  "avatar",
  "persona",
  "sign in",
  "sign out",
  "log in",
  "log out",
  "switch account",
  "switch directory",
  "switch tenant",
  "switch organization",
  "directory",
  "tenant",
  "subscription",
  "subscriptions",
  "settings",
  "help",
  "menu",
  "open menu",
  "close",
  "close menu",
  "notifications",
  "feedback",
  "home",
  "search",
  "logo",
  "filter",
  "back",
  "next",
  "save",
  "cancel",
  "submit",
  "apply",
  "continue",
  "create",
  "delete",
  "edit",
  "refresh",
  "new",
  "contact",
  "email",
  "e-mail",
  "phone",
  "tel",
  "mobile",
  "cell",
  "fax",
  "owner",
  "user",
  "member",
  "admin",
  "id",
  "name",
  "tenant id",
  "directory id",
  "subscription id",
  "account id",
  "user id",
  "signed in",
  "logged in",
]);

const GENERIC_TRAILING_ACTIONS =
  /^(?:sign\s*out|log\s*out|close|open|menu|help|settings|profile|view\s+account|manage\s+account|switch\s+account)\b/iu;

const ACCOUNT_CONTEXT_REGEX =
  /\b(account|profile|persona|avatar|user[-_ ]?(?:menu|info|profile|button|badge|card|name)|tenant|directory|subscription|signed[-_ ]?in|sign[-_ ]?out|log[-_ ]?out|switch[-_ ]?(?:directory|tenant|account)|me[-_ ]?control|current[-_ ]?user|user[-_ ]?account)\b/iu;

const EMAIL_EXACT_REGEX = /^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/u;
const EMAIL_INLINE_REGEX = /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/gu;
const TENANT_CLOUD_DOMAIN_SOURCE = String.raw`[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:onmicrosoft\.(?:com|us)|partner\.onmschina\.cn)`;
const TENANT_CLOUD_DOMAIN_REGEX = new RegExp(`\\b(${TENANT_CLOUD_DOMAIN_SOURCE})\\b`, "giu");
const ACCOUNT_BARE_DOMAIN_REGEX =
  /(?<![/@\w.-])([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:com|net|org|io|co|us|uk|de|fr|jp|au|ca|edu|gov|biz|info|dev|app|cloud|ai|ms))\b(?![/@\w-])/giu;
const GUID_EXACT_REGEX = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const GUID_INLINE_REGEX = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu;
const UPN_DOMAIN_USER_REGEX =
  /(?<![:/\\A-Za-z0-9_.-])([A-Z][A-Z0-9._-]{1,30})\\([A-Za-z][A-Za-z0-9._-]{1,30})(?![\\/A-Za-z0-9_.-])/gu;

// Matches common display-name + email pairs, with an optional trailing tenant or directory segment.
const NAME_TOKEN = String.raw`(?:[A-Z\p{Lu}][\p{L}'’.-]+|[A-Z\p{Lu}]\.?)`;
const NAME_PARTICLE = String.raw`(?:van|von|de|del|della|da|di|la|le|der|den|ten|ter)`;
const DISPLAY_NAME = `${NAME_TOKEN}(?:\\s+(?:${NAME_PARTICLE}\\s+)?${NAME_TOKEN}){1,3}`;
const DISPLAY_NAME_BRACKETED_EMAIL_REGEX = new RegExp(
  `(${DISPLAY_NAME})\\s*([(<\\[])\\s*([\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,})\\s*([)>\\]])(?:\\s*([—–\\-|/,])\\s*([A-Z0-9][\\p{L}0-9'’._ -]{1,50}))?`,
  "gu",
);
const DISPLAY_NAME_SEPARATOR_EMAIL_REGEX = new RegExp(
  `(${DISPLAY_NAME})\\s*([—–\\-|/,])\\s*([\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,})`,
  "gu",
);

// Matches international (+CC ...) and formatted local phone numbers without matching CSS numbers or ISO dates.
const PHONE_INTL_REGEX =
  /(?<![\dA-Za-z])(?:\+|00)\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}(?![\dA-Za-z])/gu;
const PHONE_LOCAL_REGEX =
  /(?<![\dA-Za-z.-])(?:\(\d{3}\)\s*|\b\d{3}[-.])\d{3}[-.]\d{4}\b(?![\dA-Za-z.-])/gu;
const PHONE_LABELED_REGEX =
  /\b(phone|telephone|tel|mobile|cell|fax)\s*([:=])\s*([+\d][\d\s().-]{6,20}\d)/giu;

const DESIGN_STRUCTURAL_KEYS = new Set<string>([
  "evidenceId",
  "evidenceIds",
  "selectedEvidenceIds",
  "assetId",
  "assetIds",
  "selectedAssetIds",
  "componentId",
  "componentIds",
  "patternId",
  "profileId",
  "stateId",
  "placementId",
  "regionId",
  "parentRegionId",
  "componentPlacementIds",
  "groupId",
  "stepId",
  "tokenIds",
  "sourceEntry",
  "stylePaths",
  "sourceIds",
  "referenceId",
  "captureId",
  "workspaceId",
  "candidateId",
  "fieldPlacementIds",
  "navigationActionPlacementIds",
  "spacingTokenIds",
  "role",
  "type",
  "mime",
  "schemaVersion",
  "sourceUrl",
]);

function isSyntheticValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (SYNTHETIC_EXACT_VALUES.has(trimmed)) return true;
  if (/^•+$/u.test(trimmed)) return true;
  if (/^Sample (?:text|option|Tenant|Subscription|Directory|Account|User)(?:\s.*)?$/u.test(trimmed)) {
    return true;
  }
  if (/^Alex\s+(?:M\.\s+|Morgan\s+)?Doe(?:\s.*)?$/u.test(trimmed)) return true;
  if (/^alex(?:\.[a-z0-9]+)?@contoso\.example$/iu.test(trimmed)) return true;
  if (/^(?:(?:org|tenant)\.)?contoso\.example$/iu.test(trimmed)) return true;
  if (/^Contoso(?:\s+(?:Org|Dir|Acct|Tenant|Directory|Subscription|Account|Group|Sample))?$/u.test(trimmed)) {
    return true;
  }
  return false;
}

export function isGenericUiLabel(value: string): boolean {
  const normalized = value.replace(/\s+/gu, " ").trim().toLowerCase();
  return !normalized || GENERIC_UI_LABELS.has(normalized);
}

export function synthesizeNeutralValue(
  shape: SyntheticValueShape,
  length: number,
  labelKind?: string | null,
): string {
  if (shape === "empty" && !labelKind) return "";
  if (shape === "password") {
    return "•".repeat(Math.max(8, Math.min(24, length || 8)));
  }
  if (shape === "email" || labelKind === "email") {
    return SYNTHETIC_LEGACY_EMAIL;
  }
  if (shape === "guid") {
    return SYNTHETIC_GUID;
  }
  if (shape === "number") {
    const count = Math.max(1, Math.min(16, length || 4));
    return "1234567890".repeat(Math.ceil(count / 10)).slice(0, count);
  }
  const baseByKind: Record<string, string> = {
    tenant: "Sample Tenant",
    subscription: "Sample Subscription",
    directory: "Sample Directory",
    account: "Sample Account",
    user: "Sample User",
    select: "Sample option",
  };
  const base = (labelKind && baseByKind[labelKind]) || "Sample text";
  if (shape === "multiline") {
    const targetLen = Math.max(base.length, Math.min(200, length || base.length));
    const line = `${base} line`;
    const lines: string[] = [];
    let current = 0;
    while (current < targetLen) {
      lines.push(line);
      current += line.length + 1;
    }
    return lines.join("\n").slice(0, Math.max(base.length, targetLen));
  }
  if (length <= base.length) return base;
  const repeated = `${base} `.repeat(Math.ceil(Math.min(200, length) / (base.length + 1)));
  return repeated.slice(0, Math.min(200, length)).trimEnd();
}

export function fitSyntheticPersonName(original: string): string {
  const trimmed = original.trim();
  if (!trimmed) return SYNTHETIC_PERSON_BASE;
  if (isSyntheticValue(trimmed)) return trimmed;
  const len = trimmed.length;
  if (len <= 6) return "Alex D";
  if (len <= 10) return SYNTHETIC_PERSON_BASE;
  if (len <= 13) return "Alex M. Doe";
  if (len <= 18) return "Alex Morgan Doe";
  const target = Math.min(120, len);
  const base = "Alex Morgan Doe";
  const padded = `${base}${" Sample".repeat(Math.ceil((target - base.length) / 7))}`;
  return padded.slice(0, target).trimEnd();
}

export function fitSyntheticEmail(original: string): string {
  const trimmed = original.trim();
  if (!trimmed) return SYNTHETIC_EMAIL;
  if (isSyntheticValue(trimmed)) return trimmed;
  const len = trimmed.length;
  if (len <= 24) return SYNTHETIC_EMAIL;
  const domain = "@contoso.example";
  const prefix = "alex.";
  const extraLen = Math.min(48, Math.max(4, len - prefix.length - domain.length));
  const filler = "user".repeat(Math.ceil(extraLen / 4)).slice(0, extraLen);
  return `${prefix}${filler}${domain}`;
}

export function fitSyntheticOrgName(
  original: string,
  kind: "tenant" | "directory" | "subscription" | "account" = "tenant",
): string {
  const trimmed = original.trim();
  if (!trimmed) return SYNTHETIC_ORG_BASE;
  if (isSyntheticValue(trimmed)) return trimmed;
  const len = trimmed.length;
  if (len <= 9) return SYNTHETIC_ORG_BASE;
  if (len <= 12) {
    if (kind === "directory") return "Contoso Dir";
    if (kind === "account") return "Contoso Acct";
    return "Contoso Org";
  }
  const suffixByKind: Record<typeof kind, string> = {
    tenant: "Contoso Tenant",
    directory: "Contoso Directory",
    subscription: "Contoso Subscription",
    account: "Contoso Account",
  };
  const preferred = suffixByKind[kind];
  if (len <= 20) return preferred;
  const target = Math.min(120, len);
  const padded = `${preferred}${" Group".repeat(Math.ceil((target - preferred.length) / 6))}`;
  return padded.slice(0, target).trimEnd();
}

export function fitSyntheticTenantDomain(original: string): string {
  const trimmed = original.trim();
  if (!trimmed) return "contoso.example";
  if (isSyntheticValue(trimmed)) return trimmed;
  const len = trimmed.length;
  if (len <= 17) return "contoso.example";
  if (len <= 26) return "tenant.contoso.example";
  return "org.tenant.contoso.example";
}

export function fitSyntheticPhone(original: string): string {
  const trimmed = original.trim();
  if (!trimmed) return "(555) 010-0000";
  if (isSyntheticValue(trimmed)) return trimmed;
  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    return "+1 (555) 010-0000";
  }
  if (trimmed.includes("(")) return "(555) 010-0000";
  if (trimmed.includes(".")) return "555.010.0000";
  return "555-010-0000";
}

function classifyLabelKind(label: string): AccountControlKind {
  const lower = label.toLowerCase();
  if (lower.includes("tenant")) return "tenant";
  if (lower.includes("subscription")) return "subscription";
  if (lower.includes("directory")) return "directory";
  if (lower.includes("account")) return "account";
  if (lower.includes("mail") || lower.includes("upn")) return "email";
  return "user";
}

function applySecretPatterns(
  raw: string,
  options: { emailReplacement?: (match: string) => string; preserveNumericIds?: boolean } = {},
): { value: string; replaced: boolean } {
  const guidToken = "\u0000SYNTHETIC_GUID\u0000";
  const legacyEmailToken = "\u0000SYNTHETIC_LEGACY_EMAIL\u0000";
  const syntheticEmailToken = "\u0000SYNTHETIC_EMAIL\u0000";
  const emailFn = options.emailReplacement ?? fitSyntheticEmail;

  let updated = raw
    .replaceAll(SYNTHETIC_GUID, guidToken)
    .replaceAll(SYNTHETIC_LEGACY_EMAIL, legacyEmailToken)
    .replaceAll(SYNTHETIC_EMAIL, syntheticEmailToken)
    .replace(/\bBearer\s+(?:[A-Za-z0-9._~+/=-]{8,})\b/giu, (full) =>
      full.toLowerCase() === "bearer [redacted]" ? full : "Bearer [redacted]")
    .replace(/\bBasic\s+(?:[A-Za-z0-9+/=]{8,})\b/giu, (full) =>
      full.toLowerCase() === "basic [redacted]" ? full : "Basic [redacted]")
    .replace(/\beyJ[A-Za-z0-9_=-]{8,}(?:\.[A-Za-z0-9_=-]*)*/gu, "[redacted]")
    .replace(
      /\b(sig|se|sv|st|sp|sr|ss|srt|sip|spr|skoid|sktid|skt|ske|sks|skv)=([^&\s"']+)/giu,
      (full, key: string, val: string) => (val === "[redacted]" ? full : `${key}=[redacted]`),
    )
    .replace(
      /\b(password|passwd|secret|client[_ -]?secret|access[_ -]?token|refresh[_ -]?token|id[_ -]?token|api[_ -]?key|apikey|sas[_ -]?token)\s*([:=])\s*["']?([^\s"';,&]+)["']?/giu,
      (full, key: string, sep: string, val: string) =>
        val === "[redacted]" ? full : `${key}${sep}[redacted]`,
    )
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr|github_pat|xox[baprs]|sk|pk|AIza|AKIA)[A-Za-z0-9_-]{12,}\b/gu, "[redacted]")
    .replace(EMAIL_INLINE_REGEX, (match) => {
      if (isSyntheticValue(match)) return match;
      return emailFn(match);
    })
    .replace(TENANT_CLOUD_DOMAIN_REGEX, (match) => {
      if (isSyntheticValue(match)) return match;
      return fitSyntheticTenantDomain(match);
    })
    .replace(UPN_DOMAIN_USER_REGEX, (full) => (isSyntheticValue(full) ? full : "CONTOSO\\alex.doe"))
    .replace(GUID_INLINE_REGEX, guidToken)
    .replace(/\b(?:0x)?[0-9a-f]{24,}\b/giu, "[redacted]")
    .replace(/(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/]{24,}={1,2}(?![A-Za-z0-9+/=_-])/gu, "[redacted]")
    .replace(/(?<![A-Za-z0-9+/=_-])(?=[A-Za-z0-9+/=_-]{32,}(?![A-Za-z0-9+/=_-]))(?=[A-Za-z+/=_-]*[0-9])(?=[0-9+/=_-]*[A-Z])[A-Za-z0-9+/=_-]{32,}/gu, "[redacted]")
    .replace(/(?<![A-Za-z0-9+/=_-])(?=[A-Za-z0-9+/=_-]{32,}(?![A-Za-z0-9+/=_-]))(?=[A-Za-z+/=_-]*[0-9])(?=[0-9+/=_-]*[a-z])[A-Za-z0-9+/=_-]{32,}/gu, "[redacted]")
    .replace(/(?<![A-Za-z0-9+/=_-])(?=[A-Za-z0-9+/=_-]{24,}(?![A-Za-z0-9+/=_-]))(?=[A-Za-z0-9=_-]*[+/])(?=[a-z+/=_-]*[A-Z0-9])[A-Za-z0-9+/=_-]{24,}/gu, "[redacted]")
    .replace(/(?<![A-Za-z0-9+/=_-])(?=[A-Za-z]{40,}(?![A-Za-z0-9+/=_-]))(?:[A-Za-z]*[a-z][A-Z]){4,}[A-Za-z]*/gu, "[redacted]")
    .replace(PHONE_LABELED_REGEX, (full, label: string, sep: string, phone: string) =>
      isSyntheticValue(phone) ? full : `${label}${sep} ${fitSyntheticPhone(phone)}`)
    .replace(PHONE_INTL_REGEX, (match) => {
      const digits = match.replace(/\D/gu, "");
      if (digits.length < 7 || digits.length > 15 || isSyntheticValue(match)) return match;
      return fitSyntheticPhone(match);
    })
    .replace(PHONE_LOCAL_REGEX, (match) => (isSyntheticValue(match) ? match : fitSyntheticPhone(match)));

  if (!options.preserveNumericIds) {
    updated = updated.replace(/\b\d{5,}\b/gu, "12345");
  }

  updated = updated
    .replaceAll(guidToken, SYNTHETIC_GUID)
    .replaceAll(legacyEmailToken, SYNTHETIC_LEGACY_EMAIL)
    .replaceAll(syntheticEmailToken, SYNTHETIC_EMAIL);

  return { value: updated, replaced: updated !== raw };
}

export function scrubSnapshotSecrets(raw: string): { value: string; replaced: boolean } {
  if (!raw || isSyntheticValue(raw)) return { value: raw, replaced: false };
  return applySecretPatterns(raw, { emailReplacement: () => SYNTHETIC_LEGACY_EMAIL });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function applyExtraTerms(
  raw: string,
  extraTerms: ReadonlyArray<DomSensitiveHint | string> | undefined,
): { value: string; replaced: boolean } {
  if (!raw || !extraTerms?.length) return { value: raw, replaced: false };
  const normalized = new Map<string, DomSensitiveHint>();
  for (const entry of extraTerms) {
    const hint: DomSensitiveHint = typeof entry === "string"
      ? { text: entry, kind: "pii" }
      : entry;
    const text = hint.text.replace(/\s+/gu, " ").trim();
    if (text.length < 2 || isSyntheticValue(text) || isGenericUiLabel(text)) continue;
    // Skip short single generic words unless explicitly marked as a form value.
    if (hint.kind !== "value" && text.length < 4 && !EMAIL_EXACT_REGEX.test(text)) continue;
    if (!normalized.has(text.toLowerCase())) {
      normalized.set(text.toLowerCase(), { ...hint, text });
    }
  }
  if (!normalized.size) return { value: raw, replaced: false };
  const sorted = [...normalized.values()].sort((a, b) => b.text.length - a.text.length);
  let updated = raw;
  for (const hint of sorted) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(hint.text)}(?![\\p{L}\\p{N}_])`, "giu");
    if (!pattern.test(updated)) continue;
    const replacement = hint.kind === "email"
      ? fitSyntheticEmail(hint.text)
      : hint.kind === "persona" || hint.kind === "user"
        ? fitSyntheticPersonName(hint.text)
        : hint.kind === "tenant" || hint.kind === "directory" || hint.kind === "subscription" || hint.kind === "account"
          ? fitSyntheticOrgName(hint.text, hint.kind)
          : hint.kind === "value"
            ? synthesizeNeutralValue(hint.shape ?? "text", hint.text.length)
            : fitSyntheticPersonName(hint.text);
    updated = updated.replace(pattern, replacement);
  }
  return { value: updated, replaced: updated !== raw };
}

const DISPLAY_NAME_TENANT_CLOUD_REGEX = new RegExp(
  `(${DISPLAY_NAME})\\s+([A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,40}(?:\\s+[A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,30}){0,2})\\s+(${TENANT_CLOUD_DOMAIN_SOURCE})`,
  "gu",
);
const DISPLAY_NAME_OR_TENANT_CLOUD_REGEX = new RegExp(
  `(${DISPLAY_NAME}|[A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,40}(?:\\s+[A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,30}){0,2})\\s+(${TENANT_CLOUD_DOMAIN_SOURCE})`,
  "gu",
);
const SYNTHETIC_TOKEN_SOURCE =
  String.raw`\balex(?:\.[a-z0-9]+)?@contoso\.example\b|\bname@example\.com\b|\b(?:(?:org|tenant)\.)?contoso\.example\b|\b00000000-0000-0000-0000-000000000000\b|\bAlex\s+(?:M\.\s+|Morgan\s+)?Doe(?:\s+Sample)*\b|\bContoso(?:\s+(?:Org|Dir|Acct|Tenant|Directory|Subscription|Account|Group|Sample))*\b|\bSample\s+(?:text|option|Tenant|Subscription|Directory|Account|User)(?:\s+\S+)*\b|(?:\+1\s+)?\(555\)\s+010-0000|\b555[.-]010[.-]0000\b|\[redacted\]`;
const SYNTHETIC_TOKEN_SPLIT_REGEX = new RegExp(`(${SYNTHETIC_TOKEN_SOURCE})`, "giu");
const SYNTHETIC_TOKEN_EXACT_REGEX = new RegExp(`^(?:${SYNTHETIC_TOKEN_SOURCE})$`, "iu");

function redactRemainingAccountSegment(
  segment: string,
  accountKind: AccountControlKind | null,
  extractedTerms: DomSensitiveHint[],
  hadPriorReplacement: boolean,
): string {
  const edgeMatch = /^([—–\-|,/:;()\[\].!?\s]*)(.*?)([—–\-|,/:;()\[\].!?\s]*)$/su.exec(segment);
  const leading = edgeMatch?.[1] ?? "";
  const core = edgeMatch?.[2] ?? segment;
  const trailing = edgeMatch?.[3] ?? "";
  const trimmed = core.trim();
  if (!trimmed || isSyntheticValue(trimmed) || isGenericUiLabel(trimmed)) return segment;
  const kind = accountKind ?? "persona";
  if (/^[A-Z]{2,3}$/u.test(trimmed)) {
    const initials = kind === "tenant" || kind === "directory" || kind === "subscription" || kind === "account"
      ? "CO"
      : "AD";
    return `${leading}${initials}${trailing}`;
  }
  const tenantDomainLead = new RegExp(`^(${DISPLAY_NAME})\\s+([A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,40}(?:\\s+[A-Z\\p{Lu}][\\p{L}0-9'’.-]{1,30}){0,2})$`, "u").exec(trimmed);
  if (tenantDomainLead) {
    const person = tenantDomainLead[1]!.trim();
    const org = tenantDomainLead[2]!.trim();
    if (!isGenericUiLabel(person) && !isGenericUiLabel(org)) {
      extractedTerms.push({ text: person, kind: "persona" }, { text: org, kind: "tenant" });
      return `${leading}${fitSyntheticPersonName(person)} ${fitSyntheticOrgName(org, "tenant")}${trailing}`;
    }
  }
  if (hadPriorReplacement && !new RegExp(`^${DISPLAY_NAME}$`, "u").test(trimmed)) {
    // Preserve short single-word UI labels like "Contact" or "Tenant" next to an already-redacted value.
    if (!/\s/u.test(trimmed)) return segment;
  }
  if (kind === "tenant" || kind === "directory" || kind === "subscription" || kind === "account") {
    extractedTerms.push({ text: trimmed, kind });
    return `${leading}${fitSyntheticOrgName(trimmed, kind)}${trailing}`;
  }
  if (kind === "email") {
    return `${leading}${fitSyntheticEmail(trimmed)}${trailing}`;
  }
  if (new RegExp(`^${DISPLAY_NAME}$`, "u").test(trimmed)) {
    extractedTerms.push({ text: trimmed, kind: "persona" });
    return `${leading}${fitSyntheticPersonName(trimmed)}${trailing}`;
  }
  extractedTerms.push({ text: trimmed, kind: "persona" });
  return `${leading}${fitSyntheticPersonName(trimmed)}${trailing}`;
}

const ACCOUNT_OR_CLOUD_SIGNAL_REGEX = new RegExp(
  `\\b${TENANT_CLOUD_DOMAIN_SOURCE}\\b|[\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,}|\\b(?:signed\\s+in\\s+as|logged\\s+in\\s+as)\\b`,
  "iu",
);

export function hasAccountOrCloudSignal(text: string): boolean {
  return ACCOUNT_OR_CLOUD_SIGNAL_REGEX.test(text);
}

export function scrubSnapshotText(
  raw: string,
  options: RedactTextOptions = {},
): RedactTextResult {
  if (!raw || isSyntheticValue(raw)) {
    return { value: raw, replaced: false, extractedTerms: [] };
  }
  const extractedTerms: DomSensitiveHint[] = [];

  // Handle multi-line account/tenant labels (such as "Alex Q. Person\nMicrosoft\nmicrosoft.onmicrosoft.com") line by line.
  if (/[\r\n]/u.test(raw)) {
    const lines = raw.split(/\r?\n/u);
    const hasSignal = Boolean(options.isAccountControl) ||
      lines.some((line) => hasAccountOrCloudSignal(line));
    if (hasSignal) {
      let sawPersonaLine = false;
      const redactedLines = lines.map((line) => {
        const trimmedLine = line.trim();
        if (!trimmedLine) return line;
        const inner = scrubSnapshotText(trimmedLine, {
          ...options,
          isAccountControl: false,
        });
        extractedTerms.push(...inner.extractedTerms);
        let value = inner.value;
        if (options.isAccountControl && ACCOUNT_BARE_DOMAIN_REGEX.test(value)) {
          ACCOUNT_BARE_DOMAIN_REGEX.lastIndex = 0;
          value = value.replace(ACCOUNT_BARE_DOMAIN_REGEX, (m) => {
            if (isSyntheticValue(m)) return m;
            extractedTerms.push({ text: m, kind: "tenant" });
            return fitSyntheticTenantDomain(m);
          });
        }
        ACCOUNT_BARE_DOMAIN_REGEX.lastIndex = 0;
        if (value !== trimmedLine) {
          return line.replace(trimmedLine, value);
        }
        if (isSyntheticValue(value) || isGenericUiLabel(value)) return line;
        if (/^#{1,6}\s/u.test(trimmedLine) || /\u0000PACK_ID_\d+\u0000/u.test(trimmedLine)) return line;
        const prefixMatch = /^([A-Za-z][A-Za-z0-9 _-]{1,30}:\s*)(.+)$/u.exec(trimmedLine);
        const targetText = prefixMatch ? prefixMatch[2]!.trim() : value;
        const prefix = prefixMatch ? prefixMatch[1]! : "";
        if (!targetText || isSyntheticValue(targetText) || isGenericUiLabel(targetText)) return line;
        const looksLikeMultiWordName = new RegExp(`^${DISPLAY_NAME}$`, "u").test(targetText) &&
          !/\b(?:tenant|directory|corp|inc|llc|ltd|enterprise|org)\b/iu.test(targetText);
        if (!sawPersonaLine && looksLikeMultiWordName) {
          sawPersonaLine = true;
          extractedTerms.push({ text: targetText, kind: "persona" });
          return line.replace(trimmedLine, `${prefix}${fitSyntheticPersonName(targetText)}`);
        }
        const orgKind = options.accountKind === "directory" ||
          options.accountKind === "subscription" ||
          options.accountKind === "account"
          ? options.accountKind
          : "tenant";
        extractedTerms.push({ text: targetText, kind: orgKind });
        return line.replace(trimmedLine, `${prefix}${fitSyntheticOrgName(targetText, orgKind)}`);
      });
      const joined = redactedLines.join("\n");
      return {
        value: joined,
        replaced: joined !== raw,
        extractedTerms,
      };
    }
  }

  let updated = raw;

  // Step 1: Replace display-name + email pairs and optional trailing tenant/directory name before bare emails.
  updated = updated.replace(
    DISPLAY_NAME_BRACKETED_EMAIL_REGEX,
    (
      full,
      displayName: string,
      openBracket: string,
      email: string,
      closeBracket: string,
      sep?: string,
      trailing?: string,
    ) => {
      if (isSyntheticValue(displayName) && isSyntheticValue(email)) return full;
      const cleanName = displayName.trim();
      const cleanEmail = email.trim();
      if (!isGenericUiLabel(cleanName)) {
        extractedTerms.push({ text: cleanName, kind: "persona" });
      }
      extractedTerms.push({ text: cleanEmail, kind: "email" });
      const synName = isGenericUiLabel(cleanName) ? cleanName : fitSyntheticPersonName(cleanName);
      const synEmail = fitSyntheticEmail(cleanEmail);
      if (sep && trailing) {
        const cleanTrailing = trailing.trim();
        if (cleanTrailing && !GENERIC_TRAILING_ACTIONS.test(cleanTrailing) && !isGenericUiLabel(cleanTrailing)) {
          extractedTerms.push({ text: cleanTrailing, kind: "tenant" });
          const synTrailing = fitSyntheticOrgName(cleanTrailing, "tenant");
          return `${synName} ${openBracket}${synEmail}${closeBracket} ${sep} ${synTrailing}`;
        }
        return `${synName} ${openBracket}${synEmail}${closeBracket} ${sep} ${cleanTrailing}`;
      }
      return `${synName} ${openBracket}${synEmail}${closeBracket}`;
    },
  );

  updated = updated.replace(
    DISPLAY_NAME_SEPARATOR_EMAIL_REGEX,
    (full, displayName: string, sep: string, email: string) => {
      if (isSyntheticValue(displayName) && isSyntheticValue(email)) return full;
      const cleanName = displayName.trim();
      const cleanEmail = email.trim();
      if (!isGenericUiLabel(cleanName)) {
        extractedTerms.push({ text: cleanName, kind: "persona" });
      }
      extractedTerms.push({ text: cleanEmail, kind: "email" });
      const synName = isGenericUiLabel(cleanName) ? cleanName : fitSyntheticPersonName(cleanName);
      return `${synName} ${sep} ${fitSyntheticEmail(cleanEmail)}`;
    },
  );

  // Step 1b: Replace collapsed "<Name> <Tenant> <*.onmicrosoft.*>" or "<Tenant> <*.onmicrosoft.*>" sequences.
  updated = updated.replace(
    DISPLAY_NAME_TENANT_CLOUD_REGEX,
    (full, person: string, org: string, domain: string) => {
      if (isSyntheticValue(person) && isSyntheticValue(org) && isSyntheticValue(domain)) return full;
      const cleanPerson = person.trim();
      const cleanOrg = org.trim();
      const cleanDomain = domain.trim();
      if (!isGenericUiLabel(cleanPerson)) extractedTerms.push({ text: cleanPerson, kind: "persona" });
      if (!isGenericUiLabel(cleanOrg)) extractedTerms.push({ text: cleanOrg, kind: "tenant" });
      extractedTerms.push({ text: cleanDomain, kind: "tenant" });
      const synPerson = isGenericUiLabel(cleanPerson) ? cleanPerson : fitSyntheticPersonName(cleanPerson);
      const synOrg = isGenericUiLabel(cleanOrg) ? cleanOrg : fitSyntheticOrgName(cleanOrg, "tenant");
      return `${synPerson} ${synOrg} ${fitSyntheticTenantDomain(cleanDomain)}`;
    },
  );
  updated = updated.replace(
    DISPLAY_NAME_OR_TENANT_CLOUD_REGEX,
    (full, lead: string, domain: string) => {
      if (isSyntheticValue(lead) && isSyntheticValue(domain)) return full;
      const cleanLead = lead.trim();
      const cleanDomain = domain.trim();
      const isPerson = new RegExp(`^${DISPLAY_NAME}$`, "u").test(cleanLead) &&
        !/\b(?:tenant|directory|corp|inc|llc|ltd|enterprise|org)\b/iu.test(cleanLead);
      if (!isGenericUiLabel(cleanLead)) {
        extractedTerms.push({ text: cleanLead, kind: isPerson ? "persona" : "tenant" });
      }
      extractedTerms.push({ text: cleanDomain, kind: "tenant" });
      const synLead = isGenericUiLabel(cleanLead)
        ? cleanLead
        : isPerson
          ? fitSyntheticPersonName(cleanLead)
          : fitSyntheticOrgName(cleanLead, "tenant");
      return `${synLead} ${fitSyntheticTenantDomain(cleanDomain)}`;
    },
  );
  updated = updated.replace(TENANT_CLOUD_DOMAIN_REGEX, (match) => {
    if (isSyntheticValue(match)) return match;
    extractedTerms.push({ text: match, kind: "tenant" });
    return fitSyntheticTenantDomain(match);
  });

  // Step 2: Apply secret, email, UPN, GUID, and phone patterns.
  const secretPass = applySecretPatterns(updated, {
    emailReplacement: fitSyntheticEmail,
    ...(options.preserveNumericIds !== undefined
      ? { preserveNumericIds: options.preserveNumericIds }
      : {}),
  });
  updated = secretPass.value;

  if (options.isAccountControl) {
    updated = updated.replace(ACCOUNT_BARE_DOMAIN_REGEX, (match) => {
      if (isSyntheticValue(match)) return match;
      extractedTerms.push({ text: match, kind: "tenant" });
      return fitSyntheticTenantDomain(match);
    });
  }

  // Step 3: Replace explicit labeled fields (with ':' or '=').
  const labelRegex =
    /\b(tenant|subscription|directory|account|organization|workspace|signed\s+in\s+as|logged\s+in\s+as|current\s+user|user|e-?mail|upn)(?:\s+(?:id|name|address))?\s*[:=]\s*([^\r\n"|—–]+(?:\s+[—–-]\s+[^\r\n"]+)?)/giu;
  updated = updated.replace(labelRegex, (full, label: string, val: string) => {
    const trimmedVal = val.trim();
    if (!trimmedVal || isSyntheticValue(trimmedVal) || trimmedVal === "[redacted]") return full;
    const kind = classifyLabelKind(label);
    if (kind === "email") {
      return `${label}: ${fitSyntheticEmail(trimmedVal)}`;
    }
    if (trimmedVal === SYNTHETIC_GUID) return `${label}: ${SYNTHETIC_GUID}`;
    if (kind === "user") {
      extractedTerms.push({ text: trimmedVal, kind: "persona" });
      return `${label}: ${fitSyntheticPersonName(trimmedVal)}`;
    }
    const orgKind = kind === "tenant" || kind === "directory" || kind === "subscription" || kind === "account"
      ? kind
      : "tenant";
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/iu.test(trimmedVal)) {
      extractedTerms.push({ text: trimmedVal, kind: orgKind });
      return `${label}: ${fitSyntheticTenantDomain(trimmedVal)}`;
    }
    extractedTerms.push({ text: trimmedVal, kind: orgKind });
    return `${label}: ${fitSyntheticOrgName(trimmedVal, orgKind)}`;
  });

  // Step 4: Replace "Signed in as <name>" / "Logged in as <name>" without requiring a colon.
  updated = updated.replace(
    /\b(signed\s+in\s+as|logged\s+in\s+as|signed-in\s+user)\s+(?!Alex\s+(?:M\.\s+|Morgan\s+)?Doe\b|Alex\s+D\b|Sample\b|\[redacted\])([^\r\n"|—–]+?)(?:\s*([—–|])\s*([^\r\n"]+))?(?=$|[\r\n"|])/giu,
    (full, label: string, userVal: string, sep?: string, orgVal?: string) => {
      const cleanUser = userVal.trim();
      if (!cleanUser || isSyntheticValue(cleanUser)) return full;
      extractedTerms.push({ text: cleanUser, kind: "persona" });
      const synUser = fitSyntheticPersonName(cleanUser);
      if (sep && orgVal) {
        const cleanOrg = orgVal.trim();
        if (cleanOrg && !isGenericUiLabel(cleanOrg) && !isSyntheticValue(cleanOrg)) {
          extractedTerms.push({ text: cleanOrg, kind: "tenant" });
          return `${label} ${synUser} ${sep} ${fitSyntheticOrgName(cleanOrg, "tenant")}`;
        }
        return `${label} ${synUser} ${sep} ${cleanOrg}`;
      }
      return `${label} ${synUser}`;
    },
  );

  // Step 5: Replace inline labels without delimiters when followed by a specific identifier (e.g., "Account corp-tenant-01").
  updated = updated.replace(
    /\b([Tt]enant|TENANT|[Ss]ubscription|SUBSCRIPTION|[Dd]irectory|DIRECTORY|[Aa]ccount|ACCOUNT)\s+(?!(?:is|are|was|were|has|have|not|settings?|overview|details?|menu|manager|management|switcher|picker|selector|type|status|list|link|card|panel|icon|page|name|id|info|buttons?|controls?|dropdown|badge|avatar|section|header|bar|fields?|group|label|actions?|roles?|tokens?|styles?|spacing|layout|components?|patterns?|regions?|profiles?|for|to|of|in|on|with|from|and|or|the|a|an|phone|tel|email|mail|upn)\b|Sample\b|Contoso\b|\[redacted\]\b)([A-Za-z0-9][A-Za-z0-9._-]*(?:\s+[A-Z0-9][A-Za-z0-9._-]{0,30}){0,3})(?=$|[\s,\r\n"|—–])/gu,
    (full, label: string, val: string) => {
      const cleanVal = val.trim();
      if (!cleanVal || cleanVal.length < 2 || isGenericUiLabel(cleanVal) || isSyntheticValue(cleanVal)) return full;
      const kind = classifyLabelKind(label) as "tenant" | "directory" | "subscription" | "account";
      extractedTerms.push({ text: cleanVal, kind });
      return `${label} ${fitSyntheticOrgName(cleanVal, kind)}`;
    },
  );

  // Step 6: Apply any caller-supplied DOM sensitive terms.
  if (options.extraTerms?.length) {
    updated = applyExtraTerms(updated, options.extraTerms).value;
  }

  // Step 7: For elements identified as account/profile/tenant controls, replace any remaining unredacted names or orgs.
  if (options.isAccountControl) {
    const hadPriorReplacement = updated !== raw;
    const parts = updated.split(SYNTHETIC_TOKEN_SPLIT_REGEX);
    updated = parts
      .map((part) => (part && !SYNTHETIC_TOKEN_EXACT_REGEX.test(part)
        ? redactRemainingAccountSegment(
          part,
          options.accountKind ?? null,
          extractedTerms,
          hadPriorReplacement,
        )
        : part))
      .join("");
  }

  return {
    value: updated,
    replaced: updated !== raw,
    extractedTerms,
  };
}

export function redactPlaceholder(
  raw: string,
  extraTerms?: ReadonlyArray<DomSensitiveHint | string>,
): { value: string; replaced: boolean } {
  if (!raw || isSyntheticValue(raw)) return { value: raw, replaced: false };
  const secretPass = applySecretPatterns(raw, {
    emailReplacement: fitSyntheticEmail,
    preserveNumericIds: true,
  });
  let updated = secretPass.value;
  const displayPass = scrubSnapshotText(updated, {
    preserveNumericIds: true,
    ...(extraTerms ? { extraTerms } : {}),
  });
  // Only apply non-secret placeholder replacement when PII, signed-in text, or a known sensitive term matched.
  if (displayPass.replaced) {
    updated = displayPass.value;
  }
  return { value: updated, replaced: updated !== raw };
}

export function redactDataAttribute(
  attrName: string,
  raw: string,
  extraTerms?: ReadonlyArray<DomSensitiveHint | string>,
): { value: string; replaced: boolean } {
  if (!raw || isSyntheticValue(raw)) return { value: raw, replaced: false };
  const lowerName = attrName.toLowerCase();
  const accountAttr =
    /(?:user|email|mail|upn|persona|avatar|account|tenant|directory|subscription|org|owner|author|member|profile)/u.test(
      lowerName,
    );
  const secretAttr = /(?:token|secret|password|passwd|auth|key|sas|sig)/u.test(lowerName);
  if (secretAttr && !isGenericUiLabel(raw)) {
    return { value: "[redacted]", replaced: true };
  }
  const kind: AccountControlKind | null = lowerName.includes("tenant")
    ? "tenant"
    : lowerName.includes("directory")
      ? "directory"
      : lowerName.includes("subscription")
        ? "subscription"
        : lowerName.includes("account")
          ? "account"
          : lowerName.includes("mail") || lowerName.includes("upn")
            ? "email"
            : accountAttr
              ? "persona"
              : null;
  const result = scrubSnapshotText(raw, {
    isAccountControl: accountAttr,
    accountKind: kind,
    ...(extraTerms ? { extraTerms } : {}),
  });
  return { value: result.value, replaced: result.replaced };
}

function stripAnsiEscapeSequences(value: string): string {
  return value.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, "");
}

function sanitizeSnapshotUrl(rawUrl: string, extraTerms?: ReadonlyArray<DomSensitiveHint | string>): string {
  const trimmed = stripAnsiEscapeSequences(rawUrl).trim();
  if (!trimmed) return trimmed;
  try {
    const parsed = new URL(trimmed, "https://example.invalid");
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      if (trimmed === parsed.origin) return parsed.origin;
      const safePath = parsed.pathname.split("/").map((segment) => {
        if (!segment) return "";
        if (/[.@]/u.test(segment) ||
            GUID_EXACT_REGEX.test(segment) ||
            /^[A-Za-z0-9_-]{32,}$/u.test(segment) ||
            /(?:token|secret|key|password|credential)/iu.test(segment)) {
          return "[redacted]";
        }
        return scrubSnapshotText(segment, extraTerms ? { extraTerms } : {}).value;
      }).join("/");
      return `${parsed.origin}${safePath === "/" && !trimmed.slice(parsed.origin.length).startsWith("/") ? "" : safePath || "/"}`;
    }
  } catch {
    // Fall through to text scrubbing.
  }
  return scrubSnapshotText(trimmed, extraTerms ? { extraTerms } : {}).value;
}

export function looksLikeStandalonePersonaOrOrg(text: string): "persona" | "tenant" | null {
  const trimmed = text.trim();
  if (!trimmed || isSyntheticValue(trimmed) || isGenericUiLabel(trimmed)) return null;
  // Two or more capitalized name words (e.g., "Jane Q. Example" or "Jane Doe") in a banner/avatar control.
  if (new RegExp(`^${DISPLAY_NAME}$`, "u").test(trimmed)) {
    return "persona";
  }
  if (/\b(?:tenant|directory|corp|inc|llc|ltd|enterprise|org)\b/iu.test(trimmed) &&
      !/\b(?:settings|menu|help|search|home|notifications)\b/iu.test(trimmed)) {
    return "tenant";
  }
  return null;
}

export function redactAccessibilitySnapshot(input: {
  tree: string;
  title: string;
  domHints?: readonly DomSensitiveHint[];
}): { tree: string; title: string; replaced: boolean } {
  const discoveredTerms: DomSensitiveHint[] = [...(input.domHints ?? [])];
  const rawLines = input.tree.split(/\r?\n/u);
  const stack: Array<{ indent: number; role: string; inAccountContext: boolean }> = [];

  const passOneLines = rawLines.map((line) => {
    const indentMatch = /^(\s*)-\s*(.*)$/u.exec(line);
    if (!indentMatch) {
      const res = scrubSnapshotText(line, { extraTerms: discoveredTerms });
      discoveredTerms.push(...res.extractedTerms);
      return res.value;
    }
    const indent = indentMatch[1]!.length;
    const body = indentMatch[2]!;
    while (stack.length && stack[stack.length - 1]!.indent >= indent) {
      stack.pop();
    }
    const roleMatch = /^([a-zA-Z0-9/_-]+)(?:\s+"((?:[^"\\]|\\.)*)")?(.*)$/u.exec(body);
    const role = roleMatch?.[1]?.toLowerCase() ?? "";
    const quotedName = roleMatch?.[2];
    const rest = roleMatch?.[3] ?? "";
    const parentInBannerOrMenu = stack.some((item) =>
      item.role === "banner" || item.role === "menu" || item.role === "menubar" || item.inAccountContext);
    const selfAccountContext = Boolean(
      (quotedName && ACCOUNT_CONTEXT_REGEX.test(quotedName)) ||
      ACCOUNT_CONTEXT_REGEX.test(rest),
    );
    const inAccountContext = parentInBannerOrMenu || selfAccountContext;
    stack.push({ indent, role, inAccountContext });

    if (role === "/url" || body.startsWith("/url:")) {
      const urlVal = body.replace(/^\/url:\s*/u, "");
      return `${indentMatch[1]}- /url: ${sanitizeSnapshotUrl(urlVal, discoveredTerms)}`;
    }

    let cleanQuoted = quotedName;
    let quotedHadSensitiveMatch = false;
    if (quotedName !== undefined) {
      const unescaped = quotedName.replace(/\\n/gu, "\n").replace(/\\"/gu, '"');
      const isControl = inAccountContext && (role === "button" || role === "img" || role === "link" || role === "menuitem");
      let redacted = scrubSnapshotText(unescaped, {
        isAccountControl: selfAccountContext,
        extraTerms: discoveredTerms,
      });
      if (redacted.extractedTerms.length > 0) quotedHadSensitiveMatch = true;
      discoveredTerms.push(...redacted.extractedTerms);
      if (isControl && !redacted.replaced) {
        const guess = looksLikeStandalonePersonaOrOrg(redacted.value);
        if (guess === "persona") {
          discoveredTerms.push({ text: redacted.value, kind: "persona" });
          redacted = { ...redacted, value: fitSyntheticPersonName(redacted.value), replaced: true };
          quotedHadSensitiveMatch = true;
        } else if (guess === "tenant") {
          discoveredTerms.push({ text: redacted.value, kind: "tenant" });
          redacted = { ...redacted, value: fitSyntheticOrgName(redacted.value, "tenant"), replaced: true };
          quotedHadSensitiveMatch = true;
        }
      }
      // Also redact [placeholder="..."] attributes if present in rest.
      cleanQuoted = redacted.value.replace(/"/gu, '\\"').replace(/\r?\n/gu, "\\n");
    }

    let cleanRest = rest;
    if (cleanRest) {
      // Handle ": value" on textbox / generic / text / button lines.
      const colonIdx = cleanRest.indexOf(":");
      if (colonIdx !== -1) {
        const beforeColon = cleanRest.slice(0, colonIdx + 1);
        const afterColon = cleanRest.slice(colonIdx + 1);
        const isFormControl = role === "textbox" || role === "searchbox" || role === "combobox" || role === "spinbutton";
        const trimmedAfter = afterColon.trim();
        let nextAfter = afterColon;
        if (trimmedAfter) {
          const res = scrubSnapshotText(trimmedAfter, {
            isAccountControl: selfAccountContext || quotedHadSensitiveMatch || (inAccountContext && role === "button"),
            extraTerms: discoveredTerms,
          });
          discoveredTerms.push(...res.extractedTerms);
          if (isFormControl && !res.replaced && !isSyntheticValue(trimmedAfter)) {
            const matchedValueHint = discoveredTerms.find(
              (hint) => hint.kind === "value" && hint.text === trimmedAfter,
            );
            if (matchedValueHint) {
              nextAfter = ` ${synthesizeNeutralValue(matchedValueHint.shape ?? "text", trimmedAfter.length)}`;
            } else {
              nextAfter = ` ${synthesizeNeutralValue("text", trimmedAfter.length)}`;
            }
          } else {
            nextAfter = afterColon.replace(trimmedAfter, res.value);
          }
        }
        const cleanBefore = beforeColon.replace(
          /\[placeholder="((?:[^"\\]|\\.)*)"\]/gu,
          (_m, ph: string) => `[placeholder="${redactPlaceholder(ph, discoveredTerms).value.replace(/"/gu, '\\"')}"]`,
        );
        cleanRest = `${cleanBefore}${nextAfter}`;
      } else {
        cleanRest = cleanRest.replace(
          /\[placeholder="((?:[^"\\]|\\.)*)"\]/gu,
          (_m, ph: string) => `[placeholder="${redactPlaceholder(ph, discoveredTerms).value.replace(/"/gu, '\\"')}"]`,
        );
      }
    }

    if (roleMatch && quotedName !== undefined) {
      return `${indentMatch[1]}-${roleMatch[0] ? ` ${roleMatch[1]} "${cleanQuoted}"${cleanRest}` : body}`;
    }
    const plainRes = scrubSnapshotText(body, {
      isAccountControl: selfAccountContext,
      extraTerms: discoveredTerms,
    });
    discoveredTerms.push(...plainRes.extractedTerms);
    return `${indentMatch[1]}- ${plainRes.value}`;
  });

  // Pass 2: Replace any extracted sensitive terms across all lines and title for cross-tree consistency.
  const passTwoTree = passOneLines
    .map((line) => applyExtraTerms(line, discoveredTerms).value)
    .join("\n");
  const titlePass = scrubSnapshotText(input.title, { extraTerms: discoveredTerms });
  const finalTitle = applyExtraTerms(titlePass.value, discoveredTerms).value;

  return {
    tree: passTwoTree,
    title: finalTitle,
    replaced: passTwoTree !== input.tree || finalTitle !== input.title,
  };
}

export interface RawCapturedComponentNode {
  parentIndex: number | null;
  tag: string;
  attributes: Record<string, string>;
  text: string;
  fieldKind: "input" | "textarea" | "select" | "contenteditable" | null;
  valueShape: SyntheticValueShape;
  valueLength: number;
  redactedLabelKind: string | null;
  isAccountControl?: boolean;
  accountControlKind?: AccountControlKind | null;
  bounds: { x: number; y: number; width: number; height: number };
  properties: Record<string, string>;
  pseudo?: Record<string, Record<string, string>>;
}

export function redactCapturedComponentNodes(
  rawNodes: readonly RawCapturedComponentNode[],
): Array<{
  parentIndex: number | null;
  tag: string;
  attributes: Record<string, string>;
  text: string;
  value?: string;
  valueReplaced?: true;
  bounds: { x: number; y: number; width: number; height: number };
  properties: Record<string, string>;
  pseudo?: Record<string, Record<string, string>>;
}> {
  const discoveredTerms: DomSensitiveHint[] = [];

  const firstPass = rawNodes.map((node) => {
    let valueReplaced = false;
    let isAccountControl = Boolean(node.isAccountControl);
    const accountKind = node.accountControlKind ?? null;
    const cleanAttributes: Record<string, string> = {};

    for (const [key, value] of Object.entries(node.attributes)) {
      if (key === "placeholder") {
        const scrubbed = redactPlaceholder(value, discoveredTerms);
        if (scrubbed.replaced) valueReplaced = true;
        cleanAttributes[key] = scrubbed.value.slice(0, 200);
      } else if (key.startsWith("data-") && key !== "data-demo-target") {
        const scrubbed = redactDataAttribute(key, value, discoveredTerms);
        if (scrubbed.replaced) valueReplaced = true;
        cleanAttributes[key] = scrubbed.value.slice(0, 200);
      } else if (
        key === "aria-label" ||
        key === "aria-labelledby-text" ||
        key === "aria-describedby-text" ||
        key === "title" ||
        key === "alt" ||
        key === "data-demo-target"
      ) {
        const scrubbed = scrubSnapshotText(value, {
          isAccountControl: isAccountControl && key !== "data-demo-target",
          accountKind,
          extraTerms: discoveredTerms,
        });
        if (scrubbed.extractedTerms.length > 0 && key !== "data-demo-target") {
          isAccountControl = true;
        }
        discoveredTerms.push(...scrubbed.extractedTerms);
        if (scrubbed.replaced) valueReplaced = true;
        cleanAttributes[key] = scrubbed.value.slice(0, 200);
      } else {
        cleanAttributes[key] = value.slice(0, 200);
      }
    }

    let finalText = "";
    let syntheticFieldValue: string | undefined;

    if (node.fieldKind === "input" || node.fieldKind === "textarea" || node.fieldKind === "select") {
      if (node.valueShape !== "empty") {
        syntheticFieldValue = synthesizeNeutralValue(node.valueShape, node.valueLength, node.redactedLabelKind);
        valueReplaced = true;
      } else {
        syntheticFieldValue = "";
      }
    } else if (node.fieldKind === "contenteditable") {
      if (node.valueShape !== "empty") {
        finalText = synthesizeNeutralValue(node.valueShape, node.valueLength, node.redactedLabelKind);
        valueReplaced = true;
      }
    } else if (node.redactedLabelKind) {
      if (node.valueShape !== "empty" || node.valueLength > 0) {
        finalText = synthesizeNeutralValue(
          node.valueShape === "empty" ? "text" : node.valueShape,
          node.valueLength,
          node.redactedLabelKind,
        );
        valueReplaced = true;
      }
    } else if (node.text) {
      const scrubbed = scrubSnapshotText(node.text, {
        isAccountControl,
        accountKind,
        extraTerms: discoveredTerms,
      });
      discoveredTerms.push(...scrubbed.extractedTerms);
      finalText = scrubbed.value.slice(0, 500);
      if (scrubbed.replaced) valueReplaced = true;
    }

    return {
      parentIndex: node.parentIndex,
      tag: node.tag,
      attributes: cleanAttributes,
      text: finalText,
      ...(syntheticFieldValue !== undefined ? { value: syntheticFieldValue } : {}),
      ...(valueReplaced ? { valueReplaced: true as const } : {}),
      bounds: node.bounds,
      properties: node.properties,
      ...(node.pseudo ? { pseudo: node.pseudo } : {}),
    };
  });

  if (!discoveredTerms.length) return firstPass;

  // Second pass ensures extracted persona/org names are scrubbed across all nodes in the snapshot.
  return firstPass.map((node) => {
    let valueReplaced = Boolean(node.valueReplaced);
    const attributes: Record<string, string> = {};
    for (const [key, value] of Object.entries(node.attributes)) {
      if (
        key === "placeholder" ||
        key === "aria-label" ||
        key === "aria-labelledby-text" ||
        key === "aria-describedby-text" ||
        key === "title" ||
        key === "alt" ||
        key.startsWith("data-")
      ) {
        const res = applyExtraTerms(value, discoveredTerms);
        if (res.replaced) valueReplaced = true;
        attributes[key] = res.value.slice(0, 200);
      } else {
        attributes[key] = value;
      }
    }
    let text = node.text;
    if (text) {
      const res = applyExtraTerms(text, discoveredTerms);
      if (res.replaced) {
        text = res.value.slice(0, 500);
        valueReplaced = true;
      }
    }
    return {
      ...node,
      attributes,
      text,
      ...(valueReplaced ? { valueReplaced: true as const } : {}),
    };
  });
}

export interface RawLayoutResult {
  selector: string;
  mode: "layout";
  regions: Array<Record<string, unknown> & { regionId: string; parentRegionId: string | null; spacingToNext: { regionId: string; pixels: number } | null }>;
  componentPlacements: Array<Record<string, unknown> & {
    placementId: string;
    componentId: string;
    regionId: string | null;
    variant: string | null;
    state: string;
  }>;
  form: {
    present: boolean;
    groups: Array<{ groupId: string; label: string; order: number; fieldPlacementIds: string[] }>;
    steps: Array<{ stepId: string; label: string; order: number; current: boolean; groupIds: string[]; navigationActionPlacementIds: string[] }>;
    fields: Array<Record<string, unknown> & {
      placementId: string;
      labels: string[];
      help: Array<{ text: string; position: string }>;
      validation: Array<{ text: string; position: string }>;
      valueShape: SyntheticValueShape;
      valueLength: number;
      rawValue?: string;
    }>;
    actions: Array<{
      placementId: string;
      role: string;
      order: number;
      label: string;
      ariaLabel?: string | null;
      title?: string | null;
      isAccountControl?: boolean;
      accountControlKind?: AccountControlKind | null;
      placement: string;
    }>;
  };
  density: string;
  truncated: boolean;
}

export function redactComponentLayoutResult(rawResult: RawLayoutResult): Record<string, unknown> {
  const discoveredTerms: DomSensitiveHint[] = [];
  const regionIdRemap = new Map<string, string>();
  rawResult.regions.forEach((region, idx) => {
    const check = scrubSnapshotText(region.regionId, { preserveNumericIds: true });
    if (check.replaced) {
      regionIdRemap.set(region.regionId, `region-${idx + 1}`);
    }
  });
  const remapRegionId = (id: string | null) => (id ? (regionIdRemap.get(id) ?? id) : null);

  const cleanRegions = rawResult.regions.map((region) => ({
    ...region,
    regionId: remapRegionId(region.regionId)!,
    parentRegionId: remapRegionId(region.parentRegionId),
    spacingToNext: region.spacingToNext
      ? { ...region.spacingToNext, regionId: remapRegionId(region.spacingToNext.regionId)! }
      : null,
  }));

  const cleanFields = rawResult.form.fields.map((field) => {
    let valueReplaced = false;
    const synthetic = field.valueShape === "empty"
      ? ""
      : synthesizeNeutralValue(field.valueShape, field.valueLength);
    if (field.valueShape !== "empty") valueReplaced = true;

    const replaceEcho = (text: string) =>
      field.rawValue && text.includes(field.rawValue)
        ? text.replace(field.rawValue, synthesizeNeutralValue(field.valueShape, field.valueLength))
        : text;

    const cleanLabels = field.labels.map((lbl) => {
      const withoutEcho = replaceEcho(lbl);
      const cleaned = scrubSnapshotText(withoutEcho, { extraTerms: discoveredTerms });
      discoveredTerms.push(...cleaned.extractedTerms);
      if (cleaned.replaced || withoutEcho !== lbl) valueReplaced = true;
      return cleaned.value;
    });

    const cleanHelp = field.help.map((entry) => {
      const withoutEcho = replaceEcho(entry.text);
      const cleaned = scrubSnapshotText(withoutEcho, { extraTerms: discoveredTerms });
      discoveredTerms.push(...cleaned.extractedTerms);
      const entryReplaced = cleaned.replaced || withoutEcho !== entry.text;
      if (entryReplaced) valueReplaced = true;
      return { ...entry, text: cleaned.value, ...(entryReplaced ? { valueReplaced: true } : {}) };
    });

    const cleanValidation = field.validation.map((entry) => {
      const withoutEcho = replaceEcho(entry.text);
      const cleaned = scrubSnapshotText(withoutEcho, { extraTerms: discoveredTerms });
      discoveredTerms.push(...cleaned.extractedTerms);
      const entryReplaced = cleaned.replaced || withoutEcho !== entry.text;
      if (entryReplaced) valueReplaced = true;
      return { ...entry, text: cleaned.value, ...(entryReplaced ? { valueReplaced: true } : {}) };
    });

    const { rawValue: _rawValue, ...safeField } = field;
    return {
      ...safeField,
      labels: cleanLabels,
      help: cleanHelp,
      validation: cleanValidation,
      value: synthetic,
      ...(valueReplaced ? { valueReplaced: true as const } : {}),
    };
  });

  const cleanActions = rawResult.form.actions.map((action) => {
    const { isAccountControl, accountControlKind, ariaLabel, title, ...restAction } = action;
    let valueReplaced = false;
    const scrub = (text: string) => {
      const res = scrubSnapshotText(text, {
        isAccountControl: Boolean(isAccountControl),
        accountKind: accountControlKind ?? null,
        extraTerms: discoveredTerms,
      });
      discoveredTerms.push(...res.extractedTerms);
      if (res.replaced) valueReplaced = true;
      return res.value;
    };
    const label = scrub(restAction.label);
    const cleanAriaLabel = ariaLabel ? scrub(ariaLabel) : undefined;
    const cleanTitle = title ? scrub(title) : undefined;
    return {
      ...restAction,
      label,
      ...(cleanAriaLabel !== undefined ? { ariaLabel: cleanAriaLabel } : {}),
      ...(cleanTitle !== undefined ? { title: cleanTitle } : {}),
      ...(valueReplaced ? { valueReplaced: true as const } : {}),
    };
  });

  const cleanGroups = rawResult.form.groups.map((group, idx) => {
    const idCheck = scrubSnapshotText(group.groupId, { preserveNumericIds: true });
    const labelCheck = scrubSnapshotText(group.label, { extraTerms: discoveredTerms });
    discoveredTerms.push(...labelCheck.extractedTerms);
    return {
      ...group,
      groupId: idCheck.replaced ? `group-${idx + 1}` : group.groupId,
      label: labelCheck.value,
      ...(labelCheck.replaced ? { valueReplaced: true as const } : {}),
    };
  });

  const cleanSteps = rawResult.form.steps.map((step, idx) => {
    const idCheck = scrubSnapshotText(step.stepId, { preserveNumericIds: true });
    const labelCheck = scrubSnapshotText(step.label, { extraTerms: discoveredTerms });
    discoveredTerms.push(...labelCheck.extractedTerms);
    return {
      ...step,
      stepId: idCheck.replaced ? `step-${idx + 1}` : step.stepId,
      label: labelCheck.value,
      ...(labelCheck.replaced ? { valueReplaced: true as const } : {}),
    };
  });

  const cleanPlacements = rawResult.componentPlacements.map((item) => {
    const idCheck = scrubSnapshotText(item.componentId, { preserveNumericIds: true });
    const variantCheck = item.variant ? scrubSnapshotText(item.variant, { preserveNumericIds: true }) : null;
    const stateCheck = scrubSnapshotText(item.state, { preserveNumericIds: true });
    const replaced = idCheck.replaced || Boolean(variantCheck?.replaced) || stateCheck.replaced;
    return {
      ...item,
      componentId: idCheck.value,
      regionId: remapRegionId(item.regionId),
      variant: variantCheck ? variantCheck.value : item.variant,
      state: stateCheck.value,
      ...(replaced ? { valueReplaced: true as const } : {}),
    };
  });

  // Second pass across groups, steps, fields, and actions for any discovered sensitive terms.
  const applyTermsToText = (text: string) => applyExtraTerms(text, discoveredTerms);
  const finalActions = cleanActions.map((action) => {
    const lbl = applyTermsToText(action.label);
    const al = action.ariaLabel !== undefined ? applyTermsToText(action.ariaLabel) : null;
    const ttl = action.title !== undefined ? applyTermsToText(action.title) : null;
    const replaced = lbl.replaced || Boolean(al?.replaced) || Boolean(ttl?.replaced);
    return {
      ...action,
      label: lbl.value,
      ...(al ? { ariaLabel: al.value } : {}),
      ...(ttl ? { title: ttl.value } : {}),
      ...(replaced || "valueReplaced" in action ? { valueReplaced: true as const } : {}),
    };
  });

  const finalGroups = cleanGroups.map((group) => {
    const lbl = applyTermsToText(group.label);
    return {
      ...group,
      label: lbl.value,
      ...(lbl.replaced || "valueReplaced" in group ? { valueReplaced: true as const } : {}),
    };
  });

  const finalSteps = cleanSteps.map((step) => {
    const lbl = applyTermsToText(step.label);
    return {
      ...step,
      label: lbl.value,
      ...(lbl.replaced || "valueReplaced" in step ? { valueReplaced: true as const } : {}),
    };
  });

  const finalFields = cleanFields.map((field) => {
    let replaced = "valueReplaced" in field && Boolean(field.valueReplaced);
    const labels = field.labels.map((l) => {
      const r = applyTermsToText(l);
      if (r.replaced) replaced = true;
      return r.value;
    });
    const help = field.help.map((h) => {
      const r = applyTermsToText(h.text);
      if (r.replaced) replaced = true;
      return { ...h, text: r.value, ...(r.replaced || "valueReplaced" in h ? { valueReplaced: true } : {}) };
    });
    const validation = field.validation.map((v) => {
      const r = applyTermsToText(v.text);
      if (r.replaced) replaced = true;
      return { ...v, text: r.value, ...(r.replaced || "valueReplaced" in v ? { valueReplaced: true } : {}) };
    });
    return {
      ...field,
      labels,
      help,
      validation,
      ...(replaced ? { valueReplaced: true as const } : {}),
    };
  });

  return {
    ...rawResult,
    regions: cleanRegions,
    componentPlacements: cleanPlacements,
    form: {
      ...rawResult.form,
      groups: finalGroups,
      steps: finalSteps,
      fields: finalFields,
      actions: finalActions,
    },
  };
}

export function redactErrorText(raw: string): string {
  if (!raw) return raw;
  // Sanitize any embedded URLs first so query tokens, SAS signatures, or email path segments never echo.
  let updated = stripAnsiEscapeSequences(raw).replace(
    /https?:\/\/[^\s"'<>]+?(?=[.,;:!?)]*(?:\s|$|"|'))/giu,
    (url) => sanitizeSnapshotUrl(url),
  );
  // Redact attributes echoed inside Playwright element snippets.
  updated = updated.replace(
    /\b(aria-label|title|alt|placeholder|value|data-[a-z0-9_-]+)=("([^"]*)"|'([^']*)')/giu,
    (full, attr: string, _quoted: string, dq?: string, sq?: string) => {
      const rawVal = dq ?? sq ?? "";
      const quote = dq !== undefined ? '"' : "'";
      const res = attr.toLowerCase() === "placeholder"
        ? redactPlaceholder(rawVal)
        : attr.toLowerCase().startsWith("data-")
          ? redactDataAttribute(attr, rawVal)
          : scrubSnapshotText(rawVal);
      if (!res.replaced && attr.toLowerCase() !== "value") return full;
      const val = attr.toLowerCase() === "value" && !res.replaced
        ? synthesizeNeutralValue("text", rawVal.length)
        : res.value;
      return `${attr}=${quote}${val}${quote}`;
    },
  );
  // Host-made Pack IDs such as "evidence-<uuid>" carry no source data and must stay usable.
  const protectedIds: string[] = [];
  updated = updated.replace(
    /\b(?:evidence|reference|capture|workspace|candidate|request)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu,
    (match) => `\u0000PACK_ID_${protectedIds.push(match) - 1}\u0000`,
  );
  return scrubSnapshotText(updated, { preserveNumericIds: true }).value
    .replace(/\u0000PACK_ID_(\d+)\u0000/gu, (_match, index: string) => protectedIds[Number(index)] ?? "");
}

export function redactToolJsonValue<T>(
  value: T,
  options: { preserveNumericIds?: boolean } = {},
): T {
  const visit = (item: unknown): unknown => {
    if (typeof item === "string") {
      return scrubSnapshotText(item, {
        preserveNumericIds: options.preserveNumericIds ?? true,
      }).value;
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === "object") {
      return Object.fromEntries(
        Object.entries(item).map(([key, child]) => [key, visit(child)]),
      );
    }
    return item;
  };
  return visit(value) as T;
}

export function isDesignFilePathOrRole(filePath: string, role?: string): boolean {
  const normalized = filePath.replace(/\\/gu, "/").toLowerCase();
  return normalized === "design.md" ||
    normalized.startsWith("design/") ||
    role === "design" ||
    role === "tokens" ||
    role === "theme" ||
    role === "layout" ||
    role === "test-fixture";
}

function redactDesignJsonValue(
  value: unknown,
  key: string | null,
  discoveredTerms: DomSensitiveHint[],
): { value: unknown; replaced: boolean } {
  if (typeof value === "string") {
    if (!value || isSyntheticValue(value)) return { value, replaced: false };
    // Preserve internal Pack foreign keys like "evidence-<uuid>" unless they contain email or token patterns.
    if (key && DESIGN_STRUCTURAL_KEYS.has(key)) {
      if (key === "sourceUrl") {
        const sanitized = sanitizeSnapshotUrl(value, discoveredTerms);
        return { value: sanitized, replaced: sanitized !== value };
      }
      if (!/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/u.test(value) && !/\bBearer\s+|eyJ[A-Za-z0-9_=-]{8,}/u.test(value)) {
        return { value, replaced: false };
      }
    }
    if (/^(?:evidence|reference|capture|workspace|candidate|request)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)) {
      return { value, replaced: false };
    }
    const res = scrubSnapshotText(value, {
      preserveNumericIds: true,
      extraTerms: discoveredTerms,
    });
    discoveredTerms.push(...res.extractedTerms);
    return { value: res.value, replaced: res.replaced };
  }
  if (Array.isArray(value)) {
    let replaced = false;
    const out = value.map((entry) => {
      const r = redactDesignJsonValue(entry, key, discoveredTerms);
      if (r.replaced) replaced = true;
      return r.value;
    });
    return { value: out, replaced };
  }
  if (value && typeof value === "object") {
    let replaced = false;
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(value)) {
      const r = redactDesignJsonValue(child, k, discoveredTerms);
      if (r.replaced) replaced = true;
      out[k] = r.value;
    }
    return { value: out, replaced };
  }
  return { value, replaced: false };
}

export function redactDesignFileContent(
  filePath: string,
  role: string | undefined,
  content: string,
): { content: string; replaced: boolean } {
  if (!content || !isDesignFilePathOrRole(filePath, role)) {
    return { content, replaced: false };
  }
  const lowerPath = filePath.replace(/\\/gu, "/").toLowerCase();
  if (lowerPath.endsWith(".json") || ["tokens", "theme", "layout", "test-fixture"].includes(role ?? "")) {
    try {
      const parsed = JSON.parse(content) as unknown;
      const discoveredTerms: DomSensitiveHint[] = [];
      const pass1 = redactDesignJsonValue(parsed, null, discoveredTerms);
      const finalValue = discoveredTerms.length
        ? redactDesignJsonValue(pass1.value, null, discoveredTerms).value
        : pass1.value;
      const serialized = JSON.stringify(finalValue);
      return {
        content: pass1.replaced ? serialized : content,
        replaced: pass1.replaced && serialized !== content,
      };
    } catch {
      // Fall through to text redaction if JSON parsing fails.
    }
  }
  // Protect internal Pack IDs (evidence-<uuid>, etc.) while redacting any raw GUIDs in markdown.
  const protectedIds: string[] = [];
  const masked = content.replace(
    /\b(?:evidence|reference|capture|workspace|candidate|request)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu,
    (match) => {
      const idx = protectedIds.push(match) - 1;
      return `\u0000PACK_ID_${idx}\u0000`;
    },
  );
  const discoveredTerms: DomSensitiveHint[] = [];
  const paragraphs = masked.split(/(\r?\n\s*\r?\n)/u).map((part, idx) => {
    if (idx % 2 === 1) return part;
    const res = scrubSnapshotText(part, { preserveNumericIds: true, extraTerms: discoveredTerms });
    discoveredTerms.push(...res.extractedTerms);
    return res.value;
  });
  let finalText = paragraphs
    .map((part, idx) => (idx % 2 === 1 ? part : applyExtraTerms(part, discoveredTerms).value))
    .join("");
  finalText = finalText.replace(/\u0000PACK_ID_(\d+)\u0000/gu, (_m, idx: string) =>
    protectedIds[Number(idx)] ?? "");
  return { content: finalText, replaced: finalText !== content };
}

export function redactCandidateDesignFiles<
  T extends { path: string; role: string; content: string },
>(files: readonly T[]): T[] {
  return files.map((file) => {
    const redacted = redactDesignFileContent(file.path, file.role, file.content);
    return redacted.replaced ? { ...file, content: redacted.content } : file;
  });
}
