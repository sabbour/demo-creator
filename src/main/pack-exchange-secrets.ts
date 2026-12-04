import path from "node:path";
import { PACK_EXCHANGE_LIMITS } from "../shared/pack-exchange.js";

const TEXT_EXTENSIONS = new Set([
  ".yaml",
  ".yml",
  ".json",
  ".ts",
  ".tsx",
  ".css",
  ".md",
  ".txt",
  ".js",
  ".map",
  ".svg",
  ".env",
  ".ini",
  ".cfg",
  ".conf",
  ".toml",
  ".properties",
  ".xml",
  ".pem",
  ".key",
  ".mjs",
  ".cjs",
  ".jsx",
  ".mts",
  ".cts",
  ".sh",
  ".ps1",
  ".bat",
  ".cmd",
  ".htm",
  ".html",
]);

const TEXT_FILENAMES = new Set([
  ".env",
  ".npmrc",
  ".yarnrc",
  ".pypirc",
  ".netrc",
]);

function isEligibleTextFile(filePath: string): boolean {
  const baseName = path.posix.basename(filePath.replace(/\\/gu, "/")).toLowerCase();
  if (TEXT_FILENAMES.has(baseName) || baseName.startsWith(".env.")) {
    return true;
  }
  const ext = path.posix.extname(baseName);
  return TEXT_EXTENSIONS.has(ext);
}

const SYNTHETIC_SAFE_VALUES = new Set([
  "[redacted]",
  "[redacted-content]",
  "redacted",
  "00000000-0000-0000-0000-000000000000",
]);

export interface PackSecretFinding {
  path: string;
  category: string;
}

export interface PackSecretScanResult {
  safe: boolean;
  findings: PackSecretFinding[];
}

interface SecretRule {
  category: string;
  pattern: RegExp;
  captureGroup?: number;
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    category: "GitHub token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/u,
  },
  {
    category: "private key",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/u,
  },
  {
    category: "cloud access key",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u,
  },
  {
    category: "authorization credential",
    pattern: /\bauthorization\s*[:=]\s*["']?(?:Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{12,})/iu,
    captureGroup: 1,
  },
  {
    category: "connection credential",
    pattern: /\b(?:sharedaccesskey|accountkey)\s*=\s*([A-Za-z0-9+/=]{16,})/iu,
    captureGroup: 1,
  },
  {
    category: "credential assignment",
    pattern: /\b(?:client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey|sas[_-]?token|password|passwd)\s*[:=]\s*["']?([^\s"';,&`<>]{8,})["']?/iu,
    captureGroup: 1,
  },
];

function isPlaceholderValue(value: string): boolean {
  const lower = value.toLowerCase();
  return SYNTHETIC_SAFE_VALUES.has(lower) ||
    lower.startsWith("<") ||
    lower.startsWith("${") ||
    lower.startsWith("example") ||
    lower.startsWith("placeholder");
}

export function scanPackFilesForSecrets(
  files: ReadonlyArray<{ path: string; bytes: Uint8Array }>,
): PackSecretScanResult {
  const findings: PackSecretFinding[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });

  for (const file of files) {
    if (!isEligibleTextFile(file.path)) continue;
    if (file.bytes.byteLength === 0 || file.bytes.byteLength > PACK_EXCHANGE_LIMITS.maxFileBytes) {
      continue;
    }
    if (file.bytes.indexOf(0) !== -1) continue;
    const text = decoder.decode(file.bytes);
    for (const rule of SECRET_RULES) {
      const match = rule.pattern.exec(text);
      if (!match) continue;
      if (rule.captureGroup !== undefined) {
        const captured = match[rule.captureGroup] ?? "";
        if (!captured || isPlaceholderValue(captured)) continue;
      }
      findings.push({ path: file.path, category: rule.category });
      break;
    }
  }

  return {
    safe: findings.length === 0,
    findings,
  };
}

export function scrubSecretsFromText(text: string, tokens: readonly string[]): string {
  let result = text;
  for (const token of tokens) {
    if (!token) continue;
    result = result.split(token).join("[REDACTED]");
    const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
    result = result.split(basic).join("[REDACTED]");
  }
  return result;
}
