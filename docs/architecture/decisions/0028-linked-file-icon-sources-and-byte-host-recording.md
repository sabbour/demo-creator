# ADR 0028: Linked-file icon sources and byte-host recording

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-25.

## Context

Some icon sources list icon files as links, for example a file or folder
listing. They draw no icon grid. Icon discovery collected only rendered
`img` and `svg` elements, and download replayed those same elements. On a
listing, discovery found folder glyphs and page icons. The agent recognized
the listing but had no tool to download linked files, so it stopped. The
host then downloaded the cached inventory anyway and failed.

On many sources the listing link opens an HTML file page, and the file bytes
come from another host after a redirect. Main permits a byte host only when
it is the approved site or a host that an approved page loaded a file from.
A listing page loads no icon files, so the byte host is not permitted.

The rule of one site approval per Pack must stay.

## Options considered

- **A. Record the byte host from an approved page.** Main opens one file
  page. The page loads the file, and main records the byte host as it does
  for other subresources. Main adds no trust rule and no prompt. Some file
  pages show the file only through a link and load nothing, so that source
  stops with a clear reason.
- **B. Trust one redirect from an approved-site file address.** A redirect
  from an approved-site address to any public HTTPS host is allowed for that
  file. No prompt. This widens the trust boundary to hosts that no approved
  page used.
- **C. Show a second approval card for the byte host.** The author sees the
  extra host. This breaks the one-approval-per-site rule.

## Decision

Use option A. The author chose it on 2026-11-25.

- `browser_discover_icon_inventory` gets `source: "linkedFiles"`. It reads
  file links, follows same-origin folders below the start page, keeps one
  variant per icon, and names icons and categories from file and folder
  names. It fetches no bytes.
- `pack_download_icons` downloads linked files by address. Main resolves the
  first file directly or through its file page. It infers how listing links
  map to byte addresses and applies that pattern to the other files in
  bounded batches. A file whose derived address fails falls back to its own
  file page.
- Every address and redirect hop goes through `fetchPermittedIconBytes`. A
  byte host is permitted only when it is the approved site or a host that an
  approved page loaded a file from. File type and size limits and SVG
  sanitization stay unchanged.
- A cached inventory is not a download request. Main downloads only when the
  agent calls `pack_download_icons`.

The behavior is in
[Linked-file icon sources](../../specs/sandboxed-pack-agent-tools.md#linked-file-icon-sources).

## Consequences

- Authors can make icon Packs from file listings with one site approval.
- A large listing opens one file page, not one page per file. Later files
  go straight to the derived byte address, which skips the redirect hop.
- The agent chooses the variant and explains it. Main applies the choice
  with `preferVariants`, `fileTypes`, and `exclude`.
- A source whose file pages load no file and give no direct file link on the
  approved site, and whose byte host differs from the approved site, stops
  with a reason. Revisit option B or C only if real sources need it.
- Some file pages show the file only inside a frame from another host. Main
  never trusts that frame's host or the hosts the frame loads from. Instead,
  when a same-origin file link on the file page redirects to a host that is
  not permitted, main loads that link as an image in the approved page. The
  final host is recorded only when the approved page's main frame loaded it
  and the final response is a 2xx image. This stays inside option A: the
  approved page itself loaded the file. It differs from option B because a
  server redirect alone records nothing; the browser must load the file as
  an image in the approved page.
- The discovered inventory keeps the same persisted schema. Linked-file
  items add an optional file address field, so older inventories still load.

## Related decisions

- [ADR 0045](./0045-sandbox-file-downloads-and-archive-extraction.md) moves linked-file transfers and acquisition probes to a sandbox. Main retains source-bound approval.
- [ADR 0021](./0021-icon-only-pack-collections.md): icon-only Pack collections.
- [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md):
  agent-led Pack creation and one approval per site.
