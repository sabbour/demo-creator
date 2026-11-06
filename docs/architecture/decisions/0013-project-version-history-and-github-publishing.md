# ADR 0013: Give each project explicit local Git history

**Status:** Proposed, with the bounded Stage 1 initialization policy accepted
by the author on 2026-11-05. Implementation, testing, and C8 acceptance are
not established by that decision; Stage 2 remains Proposed.

## Context

The author wants each project to have a local Git repository that can later
publish to GitHub under a selected account or organization. Projects are
moving to a physical folder layout. The author has also approved autosave as a
separate direction.

The local Stage 1 contract is bounded in the linked specification, which
records the author's 2026-11-05 `ask_user` choice to initialize version
history automatically for new projects. That bounded policy is accepted;
it does not approve an automatic first content commit, install a Git engine,
establish implementation/testing or C8 acceptance, or grant Stage 2 remote
publishing or account permissions.

The architecture must separate autosave from version history. Autosave writes
the current validated project to disk. A named commit records an explicit
checkpoint. Restore, push, and pull must not bypass the project store or
overwrite autosaved work.

The current roadmap places Pack repository publishing after M2. Project
versioning is a distinct capability and must not make a project look like a
Pack or change the Pack Exchange plan.

Decision drivers:

- Keep every project's history local and independent.
- Preserve the project store's validation and safe-write boundary.
- Do not commit or publish media, caches, evidence, secrets, or arbitrary
  project-folder files.
- Avoid silent commits, branch changes, data loss, or account fallback.
- Support more than one GitHub account and GitHub host.
- Keep Windows packaging, licensing, and credential handling manageable.

## Options considered

1. **Use a pinned pure-JavaScript Git library, such as `isomorphic-git`.**
   Its project publishes an MIT license, runs in Node.js, and provides an
   authentication callback for HTTP operations. It avoids a separate Git
   executable and can keep credentials in app memory. Its current feature
   set and Windows behavior need validation, and it does not provide Git LFS
   support. The exact packaged size is not measured. See the
   [project license](https://github.com/isomorphic-git/isomorphic-git/blob/main/LICENSE.md),
   [project documentation](https://isomorphic-git.org/docs/en/),
   and [HTTP authentication callback](https://isomorphic-git.org/docs/en/onAuth).
2. **Bundle Git through a wrapper such as Dugite.** This provides the
   familiar Git implementation without requiring the author to install Git.
   The wrapper and bundled Git distribution have separate licenses and
   binaries; Windows distribution needs license review, notices, update
   handling, and package-size measurement. Git subprocesses and credential
   helpers also expand the execution and credential boundary. See
   [Dugite](https://github.com/desktop/dugite) and
   [Git for Windows](https://gitforwindows.org/).
3. **Detect and use author-installed Git in Settings.** This avoids shipping
   Git binaries and uses the author's installed Git features, credential
   helper, and possible Git LFS support. It requires a separate install,
   makes version availability uneven, and lets local Git configuration,
   hooks, filters, and credential helpers affect app operations. The app
   would need explicit selection, verification, tightly controlled process
   calls, and a security review.
4. **Do not add project Git history.** This avoids Git and credential
   complexity, but does not meet the author's request for local named
   versions and later GitHub publishing.

GitHub access also has choices. A user OAuth or device flow can fit a desktop
app and multiple account profiles, but the exact permission set and support
for each Enterprise host must be confirmed. A GitHub App can provide
installation-scoped permissions, but its registration, user authorization,
and per-host support must be designed without placing an app private key in
the desktop. The existing
[connections specification](../../specs/setup-and-connections-wizard.md#github-and-github-copilot)
already proposes GitHub device/OAuth sign-in and multiple account/host
profiles; this ADR does not treat that proposal as implemented evidence.

## Decision

Recommend option 1: use a pinned `isomorphic-git` dependency in the main
process for local Git, checkpoint, and history. Git transport and merge
requirements belong to Stage 2. No Git engine is declared in the current
runtime dependencies; do not repurpose unrelated subprocess wrappers.
Validate exact-byte local trees, atomic ref updates, Windows behavior,
license/notices, package size, and maintenance status in the first local
slice. This review performs no install or live lookup. Do not invoke a shell
or repository hooks. If the library fails the bounded local contract, stop
and revisit the engine choice. Validate Stage 2 transport separately before
remote implementation; a remote limitation must not introduce an unreviewed
fallback or silently widen Stage 1.

Use one app-managed Git repository at a standalone version-2 project root.
Automatically initialize it for new dedicated projects after successful
project creation, subject to repository safety checks. This follows the
author's accepted choice, replacing the unchecked creation-time
recommendation. Initialization creates no commit; the first content
checkpoint still requires explicit **Save version**. Existing projects
require explicit **Enable version history**, including after an explicit
copy or migration into a fresh dedicated folder. Refuse unmanaged existing
or parent repositories, worktrees,
submodules, links, and indirection rather than adding an adoption/nesting
flow. Keep version 1 projects unchanged until the author separately migrates
them and then enables history.

Bind managed Git state to the store's canonical `demo.yaml` path, project ID,
filesystem/repository identity, full layout `version`, and expected branch
tip. A manifest revision, project name, copied ID, or Git commit ID cannot
replace those guards. Record managed repository identity in main-owned app
data, separately from directory ownership. Do not extend D2 Delete or
ownership-copy migration to accept `.git`; their existing refusal preserves
the repository. Use one initially unborn `refs/heads/main` and fixed local
commit identity, without inferring an account.

Track only the project manifest, edition files, app-generated ignore rules,
and approved reference metadata. This includes public-link metadata and
versioned image-annotation sidecars bound to their source reference and hash.
Do not track authenticated page snapshots, browser state, unreviewed capture
data, retained media, flattened annotated images, or local previews. An
annotation sidecar may point to media absent from another clone; report that
the image and its flattened annotation cannot be rebuilt there. Do not use Git
LFS in the first version. Keep one default project branch; do not make
branches per edition.

Autosave writes validated files through the project store and creates no
commit. **Save version** creates an explicit named checkpoint. Apply, Mark
reviewed, Undo, and Redo never commit automatically. The Changes canvas compares
commits and working-tree changes. Build each checkpoint tree from the exact
validated allowlist, not the current index or arbitrary project files.
Flush pending edits before preparing the checkpoint; expire its review if
source, sidecars, or the branch tip changes. Publish one atomic ref update
from the expected tip and verify uncertain outcomes before retry.

Restore creates a whole-project Changes candidate. Explicit Apply uses the
store's revision checks and journal, writes a fresh manifest revision, and
does not create a commit. Only a later, separate **Save version** can do
that. Read-only history and compare do not save or initialize the project.
Restore reuses existing, hash-validated reference assets and sidecars; it
blocks if they are missing or changed, even when Git contains a sidecar.
It does not fetch or regenerate media. The store needs a narrow restore
path that skips ordinary unreferenced-media cleanup so excluded bytes remain
unchanged. Do not route a whole-project restore through the current
story-only candidate API or bypass the store with Git checkout.

For GitHub, reuse the existing host/account connection model but require the
author to select the account, host, owner, repository, and visibility for each
remote operation. Create repositories through the selected host's supported
GitHub API and transfer only allowlisted project files. Require separate
confirmation before creating a public repository. Store credentials outside
the project and repository. Use a short-lived, least-privilege authentication
flow where the selected host supports it; confirm the exact flow and
permissions before implementation. Do not use Copilot sign-in or an
unselected `gh` account as a fallback.

The
[Project version history specification](../../specs/project-version-history-and-github-publishing.md)
defines behavior, acceptance, and the proposed M1c milestone.

## Consequences

- Project history remains local and usable without a GitHub connection.
- Explicit commits provide named checkpoints without changing autosave or
  editor Undo semantics.
- Stage 1 needs only local Git and a bounded store/Changes extension, not a
  publishing connection, new schema, automatic commit observer, Git CLI,
  branch manager, or generic version-control framework.
- History-enabled folders remain ineligible for the current D2 Delete and
  ownership-copy migration flows. This keeps their repository bytes intact
  without weakening the existing ownership allowlist.
- Excluding all retained media and authenticated page captures keeps local
  evidence and private snapshots out of remote repositories, but a clone may
  not contain the media named in its reference metadata or be able to rebuild
  annotated images.
- A pure-JavaScript Git library avoids shipping Git binaries and shell
  credential helpers, but it does not provide Git LFS and may need more
  conflict-handling work than a system Git implementation.
- Public publishing, multiple hosts, and pull conflicts need dedicated
  account, host, content-review, and recovery tests. No account flow or
  network operation is approved by this proposal.
- The proposed milestone depends on version 2 physical folders and approved
  autosave behavior. It remains separate from M2 Pack repository publishing.
- Stage 1 architecture/readiness is GO once the existing autosave/Undo
  verification supplies passing prerequisite evidence. The initialization
  choice is resolved and needs no repeated approval; no other material
  Stage 1 product choice remains open. The bounded first slice is offline
  engine validation, automatic initialization for new dedicated projects,
  explicit enable for existing projects, and explicit checkpoints.
  History/compare and guarded restore follow within Stage 1. Acceptance
  criteria remain Planned; this GO is not implementation, testing, or C8
  author acceptance and grants no Stage 2 permissions.

## Related decisions

- [ADR 0007: Connections wizard and least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
- [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md)
- [ADR 0009: M1 project file layout](./0009-m1-project-file-layout.md)
- [ADR 0013 specification](../../specs/project-version-history-and-github-publishing.md)
