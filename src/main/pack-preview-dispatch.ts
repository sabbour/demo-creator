export const packPreviewHelperSwitchV1 = "--pack-preview-helper";

export function dispatchPackPreviewHelperV1(
  args: readonly string[],
  helperPath: string,
  loadModule: (path: string) => unknown,
): boolean {
  if (!args.includes(packPreviewHelperSwitchV1)) return false;
  loadModule(helperPath);
  return true;
}
