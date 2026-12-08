---
name: pack-icon-target
description: Procedure for inspecting an icon website and acquiring its icon library.
---

Inspect the target before asking for page facts. Use `browser_snapshot` to find the collection, source label, version, visible total, categories, and repeated graphics.

First decide how the source shows its icons:

- **Downloadable files:** the page offers the requested library as a download link, such as a ZIP archive or individual icon download. Prefer this path when a download offers the requested library. Follow "Download-based sources".
- **Rendered icons:** the page draws a grid of repeated graphics. Follow "SVG icon sites".
- **Linked files:** the page lists icon files as links, for example a file or folder listing with names that end in `.svg` or `.png`, and draws no icon grid. Follow "Linked-file sources".

Verify every discovery or inspection result before you download or build:

- Check sample names and counts to confirm the items are library icons, not page chrome such as link cards, site logos, navigation glyphs, or avatars.
- Compare the count against what the page shows (such as a stated total or category counts) and what the author requested.
- If the result looks wrong or tiny compared with the source, do not build a Pack from it. Explain the mismatch and take the next step (narrow `containerSelector`, switch to a download link, or report the blocker).

## Choose icon variants

For the same scalable SVG design offered at several sizes, choose one size that best fits the author's request and the source. Do not set a global SVG size.

Compare designs, styles, and shapes before treating files as duplicates. Keep distinct filled, regular, outline, and other visual styles as separate variants. Keep different shapes as separate variants even when their names or folders are similar. Treat size-only differences as the same scalable SVG design.

When a discovery or import tool takes preferred variant folders, put only folder names that represent interchangeable sizes or format copies in that list. Do not put filled, regular, outline, or other visual-style or shape folders in `preferVariants` or `preferVariantFolders`. These tools remove listed folders from the grouping key and category path, then rank them as alternatives. Leaving visual-style and shape folders outside the list keeps each design separate.

## SVG icon sites

Recognize an SVG site from a grid of repeated graphics or candidates with `kind: "svg"`. Discovery supports visible inline `<svg>` and `<img>` elements, including `<img src="*.svg">` and inline SVG `<use>` references. It does not collect CSS backgrounds or a bare sprite `<use>` outside an SVG. Raster `<img>` sources are supported.

Before discovery, call `browser_screenshot` once for the category scope, or once for the root grid in a full-library scope. Use the image to locate the icon library grid, then match its role and name in `browser_snapshot` to identify a CSS selector. Pass that selector as `containerSelector` to `browser_discover_icon_inventory`. Keep header, search, navigation, logo, social, and button icons out of scope. If no grid selector resolves, check whether the page links to icon files or offers a download instead. Report a blocker only when the page has no icon grid, no linked icon files, and no download link.

For each category scope, call `browser_discover_icon_inventory` once with the grid, category, loading, and pagination controls. Pass `expectedTotal` when shown. If the result includes site interface icons, rerun discovery once with a narrower `containerSelector`; reuse the screenshot and do not take another. If the retry still includes interface icons, report the blocker before download. Otherwise continue with the nonempty inventory.

Treat the left navigation or grid section heading as the source category. Do not use an ID attribute, GUID, hash, or per-icon container as a category. Pass `categorySelector` when the page exposes category controls. Each discovery replaces the previous inventory, so discover several requested categories in one call with a `categorySelector` that matches each of them. For a full library on one grid, inspect one icon by opening its details once when names are still IDs. Use the details view to identify the name element, then pass that selector as `nameSelector` and its attribute as `nameAttribute`. Do not open every tile.

Use the host's source evidence and unique Pack names. Report duplicates, category counts, the source total, and exact gaps. Two icons with different names stay two icons, even when their images are the same.

## Linked-file sources

Reason from what the listing shows. Do not assume a site layout.

1. Read the listing with `browser_snapshot`. Find the container that holds the file and folder links, and the folders that hold the icons the author asked for. Open a folder with `browser_navigate` when you need to see what it holds.
2. Look for variants: the same file names in parallel folders, or the same icon in several sizes or file types. Apply "Choose icon variants" before selecting files. Prefer SVG over raster files. Prefer the form without added text or decoration unless the author asked for another. Tell the author in chat which size and visual styles you kept and why; if a folder offers only one variant, say so in chat.
3. Call `browser_discover_icon_inventory` once from the top folder of the requested scope with `source: "linkedFiles"`, `containerSelector`, `followFolders: true`, and `fileTypes` in preference order. Put only interchangeable size folder names in `preferVariants`, in preference order. Leave visual-style and shape folders in the category path. Use `exclude` for folders or files that are out of scope; the host does not open them.
4. Read `linkedFiles` in the result. `repeatedNames.count` can include distinct visual styles with the same base name. If the repeated folders differ by size, run discovery once more with those size folders in `preferVariants`. If they differ by style or shape, keep them as separate icons and use `exclude` only for a style or shape outside the author's scope. Check `foldersVisited` and `filesKept` against what the listing shows.
5. The host names icons from file names and categories from folder names. It leaves variant folder names out of categories. Do not rename icons yourself.
6. Call `pack_download_icons` once. The host resolves the first file: it reads the file directly, or opens its file page and finds the byte address there. It then infers how the other listing links map to byte addresses and downloads them in parallel batches. It opens a file page again only for a file whose derived address fails. You do not open file pages for the download.

The host checks every byte address. It accepts only the approved site and the hosts that approved pages loaded files from. It checks the file type and size and sanitizes SVG. When a download fails, report the host's reason to the author. Do not ask for a second site approval for the byte host.

A host counts only when the approved page itself loaded the file. A file that a page shows inside an embedded frame from another host does not count, because the approved page did not load it. Many file pages show the file that way, but also give a direct file link on the approved site, for example a raw or download link. The host then loads that link in the approved page. If the site sends that request to another host and the answer is an image, that host counts. When a file page has neither a file that the approved page loads nor a direct file link on the approved site, the source stops with a reason. Report that reason. Do not open the frame's address or the byte host yourself, because that needs a second approval.

## Download-based sources

If a source offers the requested icons as a download, get the file through the approved source, inspect what it contains, and choose one size per scalable SVG design while preserving distinct designs, styles, and shapes. Tell the author what you chose and why. Use the author's scope and the listed files to make that choice.

Pack setup does not have the download-file tools. In Pack setup, fill the scope with Canvas tools. When `set-scope` saves a complete icon scope before any icon inventory discovery, the host ends setup and continues in the icon workspace. Do not call `pack_download_icons` and do not inspect the page again. In the icon workspace:

1. Call `pack_fetch_source_file` with `tabId`, `url` set to the original download link on the approved page, and `format` (`zip`, `tgz`, `svg`, `png`, `webp`, or `jpeg`). Do not pass an unlinked final redirect URL. Leave `requestLinkedSiteApproval` unset for a same-site link; set `requestLinkedSiteApproval: true` only when the approved page links directly to a separate publishing site. When an approved download redirects to an unapproved site, the host shows a Pack-scoped approval card for that exact redirect site before contacting it and resumes the same call after the author grants access. Decide from the current `pack_fetch_source_file` tool result, not from earlier chat replies; an earlier "blocked" message is not a `SITE_DENIED` result. If `pack_fetch_source_file` returns `SITE_DENIED`, report the denied site and stop instead of retrying.
2. For a ZIP or `.tgz` archive, call `pack_list_archive_entries` to inspect its folders and files. Open an embedded ZIP only when needed by passing the parent `archiveId` as `fileId` and the embedded member's `entryId`.
3. Call `pack_import_source_icons` with `action: "plan"` to choose one size per scalable SVG design and check the selected counts and categories. Put only interchangeable size folder names in `preferVariantFolders`. Leave visual-style and shape folders out so the tool preserves them as separate categories and icon keys. Then call `pack_import_source_icons` with `action: "commit"`.
4. After importing the complete requested selection, call `pack_build` once to save and preview the Pack. If a source fails, report the missing scope and do not build a partial selection as the complete request.

## Download

The host acquires original SVG markup for inline SVG and downloads original SVG files for SVG image sources. Never replace an available SVG with a screenshot or raster. The host reuses the Pack's site approval or shows one inline “Allow for this Pack” card.

Call `pack_download_icons` exactly once with the `inventoryHash` for the whole requested library, up to 10,000 icons. When intake returns `download_queued`, do not call any more tools. Return your final answer now with `changeSet: null`; the host downloads, builds, and shows the icons on the Editor canvas after it. Icon Pack workspace chat returns `download_started` with the host task ID and expected count. The host task continues after the tool call and Canvas reports its progress; return the final chat status without more tools.

Do not create an acquisition choice card, ask the author to type “Approved,” call `pack_build`, or poll for download progress. Use the full library by default for an icon library URL.
