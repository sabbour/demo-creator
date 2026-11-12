export class MemoryAppSettingsFiles {
  failRename = false;
  value: unknown;
  readFile = async (_file: string): Promise<Buffer> =>
    Buffer.from(JSON.stringify({ schemaVersion: 2, packPreview: this.value }));

  constructor(_directory: string) {}

  seedFile(file: string, value: string): void {
    try {
      const parsed: unknown = JSON.parse(value);
      this.value = file.endsWith("app-settings.json")
        ? (parsed as { packPreview?: unknown }).packPreview
        : parsed;
    } catch {
      this.value = { invalid: true };
    }
  }

  async getPackPreview(): Promise<unknown> {
    const raw = JSON.parse((await this.readFile("app-settings.json")).toString()) as { packPreview?: unknown };
    return raw.packPreview;
  }

  async setPackPreview(value: unknown): Promise<void> {
    if (this.failRename) throw new Error("Synthetic replacement failure.");
    this.value = structuredClone(value);
  }
}
