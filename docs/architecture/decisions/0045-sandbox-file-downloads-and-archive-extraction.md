# ADR 0045: Run file downloads and archive extraction in a sandbox

**Status:** Accepted.

## Context

Demo Creator accepts files from websites, publishers, and repositories.
File transfers and archive parsing handle untrusted input. Today, some of
that work runs in Electron main, the app's privileged process. The existing
Microsoft eXecution Containers (MXC) policies for
[Pack workspace tools and preview](../../../src/main/mxc-pack-preview-isolation.ts)
and [Pack build workers](../../../src/main/pack-preview-mxc-policy.ts) deny
network access.

| Current path | What the code does |
| --- | --- |
| [Pack source files](../../../src/main/pack-download-sources.ts) | `pack_fetch_source_file` streams ZIP, `.tgz`, and standalone icon files into Main's scratch area. `downloadWithRedirects` checks each destination and pauses for Main's approval before contacting a new, undecided redirect origin. The same service uses the [archive reader](../../../src/main/archive-reader.ts) to list entries and extract selected files in Main. |
| [Pack browser icons](../../../src/main/browser-agent-control.ts) | `acquireIconAssets`, rendered icon inventory acquisition, and linked-file icon acquisition call `fetchPermittedIconBytes` for remote files. Linked-file acquisition also uses a browser image load to discover an unpermitted byte host in its fallback path. Inline SVG and browser captures do not use this file transfer. |
| [Project reference images and thumbnails](../../../src/main/link-metadata.ts) | `LinkMetadataService.resolve` uses [SafeLinkFetcher](../../../src/main/safe-link-fetch.ts) in Main to fetch a direct image or a preview thumbnail and pass the bytes to Project resource intake. The same transport also retrieves headers, HTML, and oEmbed metadata. |
| [Pack Exchange](../../../src/main/pack-exchange-github.ts) | Main launches Git to fetch repository objects for import and publish checks. `git cat-file` reads selected file contents and can fetch missing blobs from a partial repository. GitHub API JSON in the same module is service metadata. |
| [Local voice setup code](../../../src/main/voice-setup.ts) | `downloadVerifiedArtifact` downloads a pinned runtime archive and model. `extractPinnedVoiceArchive` expands the runtime archive. The app does not wire this service into its current voice installer. The active [local model importer](../../../src/main/voice-model-import.ts) extracts author-selected ZIP files in Main without downloading them. |

The embedded browser and Pack preview cancel browser-managed downloads. The
FFmpeg setup guide opens an external browser for the author; the app does
not download FFmpeg.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep file transfers and extraction on the host. | Reuses current paths but leaves untrusted file data and archive parsing in privileged or unsandboxed processes. |
| Download in a sandbox and extract in Main. | Isolates the transfer but leaves the archive parser and decompression in the privileged process. |
| Run both in a dedicated sandbox and let Main import validated output. | Keeps transfers and archive parsing outside Main. Requires a narrow approval channel, bounded scratch storage, and cleanup. Ordinary Pack workspace code stays offline. |

## Decision

Run every app-managed network file transfer and every archive extraction in
an MXC sandbox. This includes files consumed in memory, Git object and file
transfers, and extraction of local archives. It does not include ordinary
page rendering, browser capture, metadata-only requests, or downloads the
author performs in an external browser. A browser image load that the app
initiates to acquire a file or discover its byte host is not a substitute for
the sandbox.

Main owns the job, the origin policy, and approval. An origin is a scheme,
host, and port. Before the sandbox contacts an origin for the first time in
the job, including after a redirect, it asks Main. Main applies the calling
feature's policy. For Packs, Main keeps source-bound grants, saved
site decisions, the existing redirect prompt, and **Tool permissions →
Allow all**. Main applies network safety checks even with that setting on.
The sandbox follows a redirect only after Main permits the destination and
the worker verifies that it can connect to a safe address. Main never
proxies the file transfer or extracts the archive.

Use a fixed download and archive worker with default-deny network access.
Allow only the connections Main authorizes for that job. Keep ordinary
workspace tools and extraction-only jobs offline. The worker writes only
to app-owned job scratch and returns bounded metadata and references into
its declared output area, not arbitrary host paths. Main waits for the
worker to stop writing and validates containment, regular-file status,
type, size, and feature-specific integrity and content checks, including
the existing SVG safety checks. Main imports only validated content from
that output area.

The [download specification](../../specs/sandboxed-pack-agent-tools.md#app-managed-file-downloads-proposed)
defines the handoff, limits, cancellation, and cleanup requirements. If
isolation or validation fails, stop without a host fallback. Do not publish
partial content. Invalidate failed output and retry failed cleanup without
reusing the affected directory.

## Consequences

- Untrusted transfers and archive parsing leave the privileged process.
  Main still owns the authority to contact sites and commit changes.
- Keep existing Pack quotas, archive and redirect limits, and bounded
  streaming. Other features retain their own limits and integrity rules,
  including reference image limits and pinned voice artifact hashes.
- Worker startup, approval round trips, and staged output add cost.
  Measure them on large Packs. Keep bounded index and selection operations
  rather than extracting entire archives to disk.
- Validate that Windows MXC can enforce per-job network access, and that
  authenticated Pack Exchange can use its approved GitHub account without
  inheriting host credentials. Keep those operations blocked where their
  isolation requirements cannot be met.

## Related decisions

- Amends [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md): use a dedicated
  worker for file transfers and archive extraction; keep workspace tools offline.
- Amends [ADR 0028](./0028-linked-file-icon-sources-and-byte-host-recording.md):
  move linked-file transfer and acquisition probes out of Main and WebView2.
  Keep discovery and source-bound byte-host evidence from ordinary approved
  page loads. An acquisition request or redirect cannot create a grant.
- Amends [ADR 0029](./0029-bounded-tools-for-download-based-icon-sources.md):
  replace Main's download and archive reader with the sandbox worker. Keep
  bounded fetch, list, and import tools.
- Preserves [ADR 0034](./0034-persistent-all-sites-pack-browser-access.md):
  Main retains ownership of site policy and **Tool permissions → Allow all**.
- Preserves [ADR 0044](./0044-background-pack-agent-browser.md): Main owns
  background browsing and delegates file transfers to the sandbox.
- [Architecture decision index](../overview.md#9-architecture-decisions).
