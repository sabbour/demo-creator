interface PackPreviewBinding {
  workspaceId: string;
  workspaceRevision: number;
  requestId: string;
  candidateId: string;
  candidateRevision: number;
  candidateHash: string;
  buildHash: string;
  epoch: number;
}

interface PackPreviewEvent {
  schemaVersion: 1;
  binding: PackPreviewBinding;
  kind: "closed";
  reason: {
    code: "preview-crash";
    severity: "error";
    message: string;
    componentId: string;
    path: null;
  };
}

interface PackPreviewBridge {
  onCommand(listener: (command: unknown) => void): () => void;
  emitEvent(event: PackPreviewEvent): void;
}

interface PackPreviewConfig {
  binding: PackPreviewBinding;
  componentId: string;
  entryPath: string;
  consumerExample?: {
    index: number;
    componentFixtures: Record<string, unknown>;
    profileId?: string;
    stateId?: string;
  };
}

declare global {
  interface Window {
    packPreviewBridge?: PackPreviewBridge;
    packPreviewConfig?: PackPreviewConfig;
  }
}

async function startPackPreview(): Promise<void> {
  const bridge = window.packPreviewBridge;
  const config = window.packPreviewConfig;
  if (!bridge || !config) {
    throw new Error("The Pack preview bootstrap data is invalid.");
  }
  const validComponentId = /^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(config.componentId);
  const validEntryPath = config.consumerExample
    ? /^build\/pattern-[A-Za-z][A-Za-z0-9._-]*\.js$/u.test(config.entryPath)
    : config.entryPath === `build/${config.componentId}.js`;
  if (!validComponentId || !validEntryPath) {
    throw new Error("The Pack preview bootstrap data is invalid.");
  }
  const moduleUrl = new URL(
    `./${config.entryPath.split("/").map(encodeURIComponent).join("/")}`,
    window.location.href,
  );
  const pendingCommands: unknown[] = [];
  const unsubscribe = bridge.onCommand((command) => pendingCommands.push(command));
  const module = await import(moduleUrl.href) as {
    mountPackSurface?: (
      previewBridge: unknown,
      binding: PackPreviewBinding,
      snapshot: unknown,
    ) => void;
    mountPackConsumerExample?: (
      previewBridge: unknown,
      binding: PackPreviewBinding,
      index: number,
      componentFixtures: Record<string, unknown>,
      profileId?: string,
      stateId?: string,
      componentId?: string,
    ) => void;
  };
  if (config.consumerExample) {
    if (typeof module.mountPackConsumerExample !== "function") {
      throw new Error("The Pack preview entry does not expose its app-owned consumer mount.");
    }
    module.mountPackConsumerExample(
      bridge,
      config.binding,
      config.consumerExample.index,
      config.consumerExample.componentFixtures,
      config.consumerExample.profileId,
      config.consumerExample.stateId,
      config.componentId,
    );
    unsubscribe();
    return;
  }
  if (typeof module.mountPackSurface !== "function") {
    throw new Error("The Pack preview entry does not expose its app-owned mount.");
  }
  const render = pendingCommands.find((value) => {
    if (!value || typeof value !== "object") return false;
    const command = value as { kind?: unknown; binding?: unknown; snapshot?: unknown };
    return command.kind === "render" &&
      JSON.stringify(command.binding) === JSON.stringify(config.binding) &&
      command.snapshot !== undefined;
  }) as { snapshot: unknown } | undefined;
  if (!render) throw new Error("The Pack preview did not receive its initial render data.");
  module.mountPackSurface(bridge, config.binding, render.snapshot);
  unsubscribe();
}

void startPackPreview().catch((error: unknown) => {
  const { packPreviewBridge: bridge, packPreviewConfig: config } = window;
  if (!bridge || !config) return;
  const detail = String(error instanceof Error ? error.message : error).replace(/\s+/g, " ").slice(0, 300);
  bridge.emitEvent({
    schemaVersion: 1,
    binding: config.binding,
    kind: "closed",
    reason: {
      code: "preview-crash",
      severity: "error",
      message: `The Pack component did not load: ${detail}`,
      componentId: config.componentId,
      path: null,
    },
  });
});
