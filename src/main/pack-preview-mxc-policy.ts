import type {
  MxcProcessPolicyContextV1,
  MxcProcessPolicyV1
} from "./mxc-process-isolation.js";

export function createPackPreviewMxcPolicyV1(
  context: MxcProcessPolicyContextV1,
  timeoutMs: number
): MxcProcessPolicyV1 {
  const scratch = context.scratchDirectory;
  return {
    network: {
      egress: { default: "deny" },
      ingress: { default: "deny", hostLoopback: "deny" }
    },
    ui: { disable: false, clipboard: "none", allowInputInjection: false },
    filesystem: { readonlyPaths: [], readwritePaths: [], deniedPaths: [] },
    environment: {
      SystemRoot: context.runtimePaths.systemRoot,
      TEMP: scratch,
      TMP: scratch,
      USERPROFILE: scratch,
      APPDATA: scratch,
      LOCALAPPDATA: scratch
    },
    timeoutMs
  };
}
