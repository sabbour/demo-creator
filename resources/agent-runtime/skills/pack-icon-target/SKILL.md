---
name: pack-icon-target
description: Procedure for inspecting an icon website and acquiring its icon library.
---

Inspect the target before asking for page facts. Use `browser_snapshot` to find the collection, source label, version, visible total, categories, and repeated graphics.

First decide how the source shows its icons:

- **Rendered icons:** the page draws a grid of repeated graphics. Follow "SVG icon sites".
- **Linked files:** the page lists icon files as links, for example a file or folder listing with names that end in `.svg` or `.png`, and draws no icon grid. Follow "Linked-file sources".

## SVG icon sites

Recognize an SVG site from a grid of repeated graphics or candidates with `kind: "svg"`. Discovery supports visible inline `<svg>` and `<img>` elements, including `<img src="*.svg">` and inline SVG `<use>` references. It does not collect CSS backgrounds or a bare sprite `<use>` outside an SVG. Raster `<img>` sources are supported.

Before discovery, call `browser_screenshot` once for the category scope, or once for the root grid in a full-library scope. Use the image to locate the icon library grid, then match its role and name in `browser_snapshot` to identify a CSS selector. Pass that selector as `containerSelector` to `browser_discover_icon_inventory`. Keep header, search, navigation, logo, social, and button icons out of scope. If no grid selector resolves, check whether the page links to icon files instead. Report a blocker only when the page has neither an icon grid nor linked icon files.

For each category scope, call `browser_discover_icon_inventory` once with the grid, category, loading, and pagination controls. Pass `expectedTotal` when shown. If the result includes site interface icons, rerun discovery once with a narrower `containerSelector`; reuse the screenshot and do not take another. If the retry still includes interface icons, report the blocker before download. Otherwise continue with the nonempty inventory.

Treat the left navigation or grid section heading as the source category. Do not use an ID attribute, GUID, hash, or per-icon container as a category. Pass `categorySelector` when the page exposes category controls. For a full library on one grid, inspect one icon by opening its details once when names are still IDs. Use the details view to identify the name element, then pass that selector as `nameSelector` and its attribute as `nameAttribute`. Do not open every tile.

Use the host's source evidence and unique Pack names. Report duplicates, category counts, the source total, and exact gaps. Two icons with different names stay two icons, even when their images are the same.

## Linked-file sources

Reason from what the listing shows. Do not assume a site layout.

1. Read the listing with `browser_snapshot`. Find the container that holds the file and folder links, and the folders that hold the icons the author asked for. Open a folder with `browser_navigate` when you need to see what it holds.
2. Look for variants: the same file names in parallel folders, or the same icon as several file types. Choose one variant. Prefer SVG over raster files. Prefer the form without added text or decoration unless the author asked for another. Tell the author in chat which variant you chose and why.
3. Call `browser_discover_icon_inventory` once from the top folder of the requested scope with `source: "linkedFiles"`, `containerSelector`, `followFolders: true`, `fileTypes` in preference order, and `preferVariants` with the variant folder names in preference order. Use `exclude` for folders or files that are out of scope; the host does not open them.
4. Read `linkedFiles` in the result. If `repeatedNames.count` is above zero, the listing still has the same icon in several folders. Run discovery once more with `preferVariants` or `exclude`. Check `foldersVisited` and `filesKept` against what the listing shows.
5. The host names icons from file names and categories from folder names. It leaves variant folder names out of categories. Do not rename icons yourself.
6. Call `pack_download_icons` once. The host resolves the first file: it reads the file directly, or opens its file page and finds the byte address there. It then infers how the other listing links map to byte addresses and downloads them in parallel batches. It opens a file page again only for a file whose derived address fails. You do not open file pages for the download.

The host checks every byte address. It accepts only the approved site and the hosts that approved pages loaded files from. It checks the file type and size and sanitizes SVG. When a download fails, report the host's reason to the author. Do not ask for a second site approval for the byte host.

## Download

The host acquires original SVG markup for inline SVG and downloads original SVG files for SVG image sources. Never replace an available SVG with a screenshot or raster. The host reuses the Pack's site approval or shows one inline “Allow for this Pack” card.

Call `pack_download_icons` exactly once with the `inventoryHash` for the whole requested library, up to 10,000 icons. When intake returns `download_queued`, do not call any more tools. Return your final answer now with `changeSet: null`; the host downloads, builds, and shows the icons on the Editor canvas after it. Icon Pack workspace chat returns `downloaded_and_built` after acquisition and build, and must then return its final answer without more tools.

Do not create an acquisition choice card, ask the author to type “Approved,” call `pack_build`, or poll for download progress. Use the full library by default for an icon library URL.
