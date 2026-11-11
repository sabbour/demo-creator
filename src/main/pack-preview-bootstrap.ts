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
  if (!bridge || !config ||
      config.entryPath !== `build/${config.componentId}.js` ||
      !/^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(config.componentId)) {
    throw new Error("The Pack preview bootstrap data is invalid.");
  }
  const moduleUrl = new URL(
    `./${config.entryPath.split("/").map(encodeURIComponent).join("/")}`,
    window.location.href,
  );
  let acceptRender!: (snapshot: unknown) => void;
  const initialRender = new Promise<unknown>((resolve) => { acceptRender = resolve; });
  const unsubscribe = bridge.onCommand((value) => {
    if (!value || typeof value !== "object") return;
    const command = value as { kind?: unknown; binding?: unknown; snapshot?: unknown };
    if (command.kind === "render" &&
        JSON.stringify(command.binding) === JSON.stringify(config.binding) &&
        command.snapshot !== undefined) acceptRender(command.snapshot);
  });
  try {
    const [module, snapshot] = await Promise.all([
      import(moduleUrl.href) as Promise<{
        mountPackSurface?: (
          previewBridge: unknown,
          binding: PackPreviewBinding,
          snapshot: unknown,
        ) => void;
      }>,
      initialRender,
    ]);
    if (typeof module.mountPackSurface !== "function") {
      throw new Error("The Pack preview entry does not expose its app-owned mount.");
    }
    module.mountPackSurface(bridge, config.binding, snapshot);
  } finally {
    unsubscribe();
  }
}

void startPackPreview().catch(() => {
  const { packPreviewBridge: bridge, packPreviewConfig: config } = window;
  if (!bridge || !config) return;
  bridge.emitEvent({
    schemaVersion: 1,
    binding: config.binding,
    kind: "closed",
    reason: {
      code: "preview-crash",
      severity: "error",
      message: "The Pack component did not load.",
      componentId: config.componentId,
      path: null,
    },
  });
});
