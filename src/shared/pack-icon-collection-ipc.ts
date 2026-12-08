export const packIconCollectionIpcChannels = {
  create: "pack-icon-collection:create",
  load: "pack-icon-collection:load",
  current: "pack-icon-collection:current",
  listDrafts: "pack-icon-collection:list-drafts",
  close: "pack-icon-collection:close",
  addFiles: "pack-icon-collection:add-files",
  selectAssets: "pack-icon-collection:select-assets",
  discoverBrowserInventory: "pack-icon-collection:discover-browser-inventory",
  startTask: "pack-icon-collection:start-task",
  stopTask: "pack-icon-collection:stop-task",
  preview: "pack-icon-collection:preview",
  readPreview: "pack-icon-collection:read-preview",
  page: "pack-icon-collection:page",
  removeAssets: "pack-icon-collection:remove-assets",
  restoreAssets: "pack-icon-collection:restore-assets",
  safetyPage: "pack-icon-collection:safety-page",
  acceptLibrary: "pack-icon-collection:accept-library",
  acceptProgress: "pack-icon-collection:accept-progress",
  loadAccepted: "pack-icon-collection:load-accepted",
  changed: "pack-icon-collection:changed",
} as const;

export type PackIconCollectionAcceptanceStage = "checking" | "writing" | "verifying" | "saving";

export interface PackIconCollectionAcceptanceProgress {
  workspaceId: string;
  packageContentHash: string;
  stage: PackIconCollectionAcceptanceStage;
  completed: number;
  total: number;
  message: string;
}
