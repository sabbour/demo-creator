export interface ProjectSettingsDocument {
  schemaVersion: 1;
  autoEnrichResources: boolean;
}

export function parseProjectSettings(value: unknown): ProjectSettingsDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Project settings have an unsupported or invalid format.");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 2 || !keys.includes("schemaVersion") || !keys.includes("autoEnrichResources") ||
      record.schemaVersion !== 1 || typeof record.autoEnrichResources !== "boolean") {
    throw new Error("Project settings have an unsupported or invalid format.");
  }
  return { schemaVersion: 1, autoEnrichResources: record.autoEnrichResources };
}
