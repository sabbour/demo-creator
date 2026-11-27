# ADR 0024: Lead Pack creation from Chat with one approval per site

**Status:** Proposed.
**Acceptance:** Planned.
**Date:** 2026-11-24T11:11:48.448-08:00

## Context

Ahmed Sabbour selected the product rule **“One approval per site per Pack.”**
The previous flow split site access, Pack creation, and icon download into
separate decisions. A new task generation could clear the browser approval
even though the author was still working on the same Pack and site.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep origin and download prompts tied to each request. | The host gets a decision at each step, but the author repeatedly approves the same source and coordinates the handoff. |
| Remember access across all Packs. | Authors see fewer prompts, but a decision in one Pack grants access in another. |
| Store each site decision with the Pack and continue one authoring task. | Authors decide once per site. The host must preserve the decision across handoff and reopen and distinguish source redirects and assets from separate sites. |

## Decision

Use the Pack as the durable owner of site approval and the authoring task.
**New Pack** opens Pack Chat and its live two-way Canvas. The agent infers
Pack type and scope. Main saves the workspace when the minimum scope is
available and continues the task there. See the [Product Packs workflow](../../specs/product-packs.md#pack-37--gather-and-confirm-scope-in-pack-chat).

Main shows **Allow for this Pack** and **Do not allow** in Pack Chat before
opening an undecided external site. Keep the decision across setup, workspace
creation, and reopen. `pack_download_icons` is the single icon download tool.
It reuses the saved site approval, triggers the same inline site approval card
when the site is undecided, and stops immediately on denial. It never shows a
separate download permission card.

Native browser open applies the Pack redirect rules during navigation,
before it hands over an active agent target. Apply the
[site definition below](#amendment-site-approval-by-registrable-domain).

Asset and content delivery network (CDN) grants authorize byte fetches through
`fetchPermittedIconBytes` for the approved Pack source that referenced the
asset. The same rule applies to `acquireIconAssets` and `acquireIconInventory`.
An asset grant never authorizes opening that host as a website. Browsing and
acquisition stay on the host; workspace tools stay offline. See the
[site approval boundary](../../specs/sandboxed-pack-agent-tools.md#host-tools-and-site-approval).

On a renderer click, send `(ownerId, cardId, contentHash)`. Use `choiceId` as
`cardId` for a choice and `changeSetId` for a standalone changeset. A choice
click also sends `optionId`. Main compares `contentHash` with the stored
proposal hash before acting. Any hash mismatch or failed standalone changeset
marks the card `stale` and shows **Retry in Chat**. Workflow revisions protect
state writes, not card identity. See the
[Pack card resolution contract](../../specs/product-packs.md#pack-45-implementation-handoff-proposed)
and [Pack Chat card behavior](../../specs/chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed).

## Consequences

- The agent continues discovery, acquisition, build, and packaged preview
  under the same task. A library URL selects the full icon library by
  default, and the saved inventory survives reopen.
- Main preserves stable Pack ownership through handoff. Main still checks
  current browser sharing, navigation, cancellation, and payload bindings
  before acting. A failed or superseded card becomes `stale` and shows a
  recovery action for the current state.
- Source rights remain an author decision on one card or chip per source.
  Draft preview and exact-version library acceptance stay separate.

## Amendment: Site approval by registrable domain

**Status:** Accepted.
**Acceptance:** Planned.
**Date recorded:** 2026-11-27.

Ahmed Sabbour approved this amendment on 2026-11-26. It defines what
counts as one site for each Pack. The other changes in this ADR remain
Proposed.

Use the registrable domain (eTLD+1, the public suffix plus one label) as
the site key. Approving `portal.azure.com` also covers
`ms.portal.azure.com`. Use the private entries in the Public Suffix List
so tenants on shared hosting suffixes such as `github.io` and
`azurewebsites.net` stay separate. A different registrable domain needs
its own card, including on redirects. Block protocol downgrades and
redirects from public hosts to loopback or private IP addresses.

For capture, read an embedded frame only when its registrable domain is
approved for the Pack or its exact host is a byte host the approved top
page loaded a file from under [ADR 0028 Option A](./0028-linked-file-icon-sources-and-byte-host-recording.md#options-considered).
Require the same checks for each ancestor frame. Denied sites, private
hosts, and loopback hosts stay blocked. A byte-host grant does not
authorize opening that host as a site or trusting hosts used by the frame.
See the [capture rules](../../specs/sandboxed-pack-agent-tools.md#frames-in-capture-reads).

## Related decisions

- [ADR 0018](./0018-pack-authoring-in-shared-workspace.md) uses the shared
  Chat and Canvas for Pack authoring.
- [ADR 0019](./0019-main-owned-live-browser-control.md) places live browser
  control in Main.
- [ADR 0021](./0021-icon-only-pack-collections.md) defines icon collections.
- [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md) keeps workspace tools
  in an offline sandbox.
- [Architecture decision index](../overview.md#9-architecture-decisions)
