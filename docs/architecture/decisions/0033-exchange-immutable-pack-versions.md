# ADR 0033: Exchange immutable Pack versions as ZIP files and GitHub commits

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

**Accepted amendment — 2026-11-27:** Reuse the author's GitHub CLI sign-in
with per-transfer account selection, and transfer Pack files with Git.

## Context

The local Pack library stores exact accepted versions. Authors want to
reuse Azure Icons, Fluent Regular, and Fluent Filled without downloading
the source icons again. They also want to move any accepted Pack to
another profile or machine or share it on GitHub.

The simplified prototype flow proposed dropping Pack publishing. This
decision reverses that part of the flow. A local build still installs the
Pack locally and does not publish it.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep Packs local. | Supports reuse on one profile. Moving to another profile or machine requires another acquisition or an unsupported library copy. |
| Publish ZIP files as GitHub Release assets. | Gives recipients one download. The repository does not show individual files, and each publish requires a release and asset upload. |
| Use the same version folder in a ZIP or a GitHub commit. | Preserves exact bytes and gives GitHub users a file listing and a commit to pin. GitHub stores repeated versions in repository history, so publish size and repository growth need checks. |

## Decision

Wrap the existing package directory with a portable library record. Keep the
manifest and its listed files unchanged and keep the record outside the
package hash. Use the same envelope as the ZIP root and the GitHub version
folder. Import both through the same Main-owned validation and install path.

Use one shared repository for many Packs, with one folder for each Pack
version at `packs/<packId>/<version>/`. The author selects the repository
and branch. New repositories default to private. Each publish creates one
commit and no GitHub Release. Keep published version folders immutable and
use exact commit IDs for GitHub imports.

Reuse the existing GitHub connection's account, host, and least-privilege
credential rules. The first release uses the author's existing GitHub CLI
(`gh`) sign-in under SET-5. GitHub CLI 2.40 and later supports more than one
account per host. List signed-in hosts and accounts with
`gh auth status --json hosts`, without `--show-token`. The author picks one
account per transfer. Remember the last host and account for each
repository and show the selected account in the approval summary.

At publish or import time, Main reads the selected account's token with
`gh auth token --hostname <host> --user <account>`. This command leaves the
active `gh` account unchanged. Keep the token in memory. Give it to each Git
process that needs it through an in-memory credential helper or request
header for that process only. Never put it in files, logs, remote URLs, or
Git configuration. In-app browser sign-in through device or OAuth flows
comes later. Keep repository authorization separate from Copilot and Pack
site approvals. The author approves each publish before any remote write.

Transfer Pack files with Git, not file-by-file GitHub REST API requests.
A Fluent Pack has about 17,000 icon files. At one request per file, one
transfer exceeds the standard authenticated GitHub.com limit of 5,000
REST requests per hour.

Use an app-owned temporary Git repository. For publish, fetch the selected
branch tip without downloading file contents or checking it out. Add the
version folder in one commit and push against the reviewed tip. Reject a
moved tip and never force-push. For import, fetch the exact commit and
read only the version folder without checking it out. Set `core.hooksPath`
to an empty app-owned directory. Do not run Git filters, Git Large File
Storage (LFS), or submodules.

Use regular Git files. The Azure and
Fluent collections comprise thousands of small icon files, not a few large
files. LFS would add a separate upload and download path without reducing
the file count. Apply the PACK-55 limits to Component Packs: 20,000
bundled dependency icons, 42,000 listed files, and 512 MiB per Pack.
If a host rejects a publish because of size, report its limit and offer
local ZIP export when the Pack fits the ZIP limits.

## Consequences

- Authors can carry the accepted collections between machines and reuse
  their icons without contacting the source site.
- Both transports preserve dependency pins and bundled icons. They do
  not replace the exact local dependency checks in ADR 0032.
- Git history retains each published version. Packs in a shared repository
  have the same audience.
- GitHub exchange requires installed `git` and `gh`, and a `gh` sign-in for
  the selected host and account. If a tool is missing, show how to install
  it and stop. To add an account or restore a missing sign-in, show
  `gh auth login --hostname <host>`. The author runs the command outside
  the app, then refreshes the account list. ZIP exchange does not need
  these tools or a GitHub sign-in.
- Other tools keep their active `gh` account. If the selected account lacks
  access to the repository or owner, show the denial and stop without
  trying another account.
- A changed branch tip ends the publish. The author reviews the new tip
  and approves again before another push.
- Verify the full Azure and Fluent inventories against the exchange
  limits before the first exchange release. Keep transfer work out of the
  gallery.
- [PACKFMT-9 and PACKFMT-10](../../specs/product-pack-format.md#pack-exchange-accepted)
  own the format, permissions, failure rules, and acceptance checks.

## Related decisions

- Supersedes the no-publishing clause of
  [ADR 0026](./0026-pack-assets-record-source-only.md). Keeps its local
  build and save flow.
- Extends [ADR 0004](./0004-packs-built-from-live-product-captures.md)
  and [ADR 0021](./0021-icon-only-pack-collections.md) with exchange for
  Component Packs and icon collections.
- Reuses the GitHub connection model in
  [ADR 0007](./0007-connections-wizard-and-least-privilege-identities.md)
  and [ADR 0013](./0013-project-version-history-and-github-publishing.md).
- Preserves [ADR 0032](./0032-pin-local-pack-dependencies.md) for exact
  dependency resolution and the full bundled icon inventory.
- [Architecture decision index](../overview.md#9-architecture-decisions).
