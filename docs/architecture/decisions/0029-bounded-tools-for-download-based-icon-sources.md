# ADR 0029: Use bounded tools for download-based icon sources

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-25.

## Context

Some icon publishers bundle their originals in a download. The current
tools discover icons drawn on a page or linked as individual files. They
cannot open a bundle or select its members. Better instructions can direct
the agent to a download link, but cannot give the agent these operations.
Keep one approval per site per Pack and keep workspace programs offline.

## Options considered

| Option | Trade-off |
| --- | --- |
| Improve the prompt and keep the current tools. | Requires no runtime change. The agent can explain why it stopped, but cannot inspect a bundle or import its icons. |
| Add a ZIP mode to browser discovery. | Gives the agent one entry point. It combines discovery, network transfer, and archive inspection, although discovery currently fetches no bytes. It also couples the browser catalog to a file format. |
| Let the agent run shell or unzip commands. | Supports more formats. Giving the command access to the network or host files breaks the workspace boundary. Extracting an entire archive in the offline sandbox still leaves Main to validate and import its outputs. |
| Add separate tools to fetch a file, list archive entries, and import selected icons. | Keeps authority checks at each step and lets the agent reason from what the source offers. Main must manage download scratch, handle lifetime, and limits. |

## Decision

Use three bounded tools. Main fetches one approved file into private
Pack scratch, lists archive metadata, and imports only the selected
icons through the existing icon validation path. Start with ZIP. Use
[`yauzl`](../../../package.json), the ZIP library already used by the
[voice model importer](../../../src/main/voice-model-import.ts). It reads
entries on demand and streams individual members. Reuse the library,
not the voice importer's extraction policy.

**Network boundary.** Reuse the network policy behind icon-byte fetches.
Only an explicit tool call starts a download. An approved page's direct
link to an independent publishing site uses the normal Pack site
decision for that site. A redirect alone grants no access and does not
open an approval card. Existing byte-host grants stay bound to their
approved sources. A download response cannot create a byte-host grant.

**File and execution boundary.** Main runs a fixed reader. The agent
does not supply a command, executable, directory, or extraction path.
Archive names never become disk paths. Main treats entries and metadata
as untrusted data, enforces expansion limits, and checks the Pack, source,
share, and draft before committing. Scratch stays out of the offline
workspace and the Pack store. The app passes only bounded metadata to
the model. The existing SVG and raster checks still gate each import.

The [specification](../../specs/sandboxed-pack-agent-tools.md#download-based-icon-sources)
defines the contracts, limits, and acceptance tests.

## Consequences

- The agent can use the same sequence for different publishers:
  download, inspect, select, and explain. A second file format needs a
  reader and its own safety tests, not a new discovery mode.
- Main must clean up scratch and handle interrupted downloads and stale
  selections. Only validated icons enter the saved draft. The existing
  Pack format, build, and acceptance rules stay in place.
- The parser handles untrusted files in Main. Keep its input and work
  bounded, reuse the existing dependency, and test archive validation
  separately from icon validation.
- A publisher link that redirects to a host outside the existing policy
  stays blocked. The agent must find another permitted source or report
  the missing icons.

## Related decisions

- [ADR 0045](./0045-sandbox-file-downloads-and-archive-extraction.md) moves file transfer and archive handling out of Main while keeping these bounded tools.
- [ADR 0021](./0021-icon-only-pack-collections.md): icon-only collections.
- [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md): offline workspace tools.
- [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md):
  Pack ownership and one approval per site.
- [ADR 0028](./0028-linked-file-icon-sources-and-byte-host-recording.md):
  linked icons and source-bound byte-host grants.
- [Architecture decision index](../overview.md#9-architecture-decisions).
