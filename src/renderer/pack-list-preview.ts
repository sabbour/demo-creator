import type { PackIconListPreviewV1 } from "../shared/pack-icon-collection.js";

const supportedMimeTypes = new Set<PackIconListPreviewV1["mime"]>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);

export function renderPackListPreview(
  icons: readonly PackIconListPreviewV1[] | null | undefined,
): HTMLElement | null {
  const safeIcons = (icons ?? []).filter((icon) =>
    supportedMimeTypes.has(icon.mime) && /^[A-Za-z0-9+/]*={0,2}$/u.test(icon.dataBase64));
  if (!safeIcons.length) return null;
  const preview = document.createElement("div");
  preview.className = "pack-list-thumbnail";
  preview.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 4; index += 1) {
    const cell = document.createElement("span");
    cell.className = "pack-list-thumbnail-cell";
    const icon = safeIcons[index];
    if (icon) {
      const image = document.createElement("img");
      image.className = "pack-list-thumbnail-image";
      image.src = `data:${icon.mime};base64,${icon.dataBase64}`;
      image.alt = "";
      image.draggable = false;
      cell.append(image);
    }
    preview.append(cell);
  }
  return preview;
}
