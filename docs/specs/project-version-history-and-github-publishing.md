# Specification: Project version history with local Git and GitHub publishing

**Status:** Proposed, with the bounded Stage 1 initialization policy accepted
by the author on 2026-11-05. Implementation, testing, and C8 acceptance are
not established by that decision; Stage 2 remains Proposed.

This specification proposes local version history for Demo Creator projects
and explicit publishing to GitHub. It applies to project format version 2
after the physical project-folder layout and autosave behavior are available.
It does not describe shipped behavior.

Delivery has two stages. **Stage 1** covers local repository setup, explicit
checkpoints, history, compare, and guarded restore. **Stage 2** covers GitHub
accounts, hosts, repository creation, push, pull, and conflict review.
Stage 1 requires no sign-in, model request, network access, or remote setup.
The author's initialization decision is recorded below. It grants no remote
publishing or account permissions and does not approve an automatic first
content commit.

## Problem and goals

Authors need named, durable versions of their demos and a safe way to move a
project to a GitHub repository that they own or select in an organization.
Each project should have its own local Git repository. The author should be
able to create checkpoints, compare versions, restore prior content without
rewriting history, and publish to a selected GitHub account and host.

The feature must preserve the existing project store as the only validator
and writer of project files. Autosave updates the local working tree. Git
commits are explicit checkpoints, not another save mechanism.

## Non-goals

- This feature does not add simultaneous editing, team synchronization, or
  automatic conflict resolution.
- It does not add one Git branch per edition.
- It does not publish Pack repositories. Pack import and publishing remain
  part of the later Pack Exchange milestone.
- It does not include retained media, caches, evidence frames, render output,
  credentials, or arbitrary files in project commits.
- It does not silently migrate legacy version 1 projects or initialize Git in
  an existing project without the author's opt-in.
- It does not add Git LFS in the first version.

## Intended behavior and requirements

Requirement IDs use the prefix `PVH`.

### Project repository lifecycle

- **PVH-1:** Automatically initialize one local Git repository at the root
  of each successfully created, new dedicated version-2 project, subject to
  the repository safety checks below. This is the author-selected policy,
  not an opt-in creation choice. Project creation must still succeed if Git
  setup fails; report that local version history is unavailable and let the
  author explicitly retry. Initialization creates no commit. The first
  content checkpoint, like every later checkpoint, requires **Save version**.
- **PVH-2:** An existing version 2 project has no repository added until the
  author chooses **Enable version history**. The app checks for an existing
  repository and parent repository before initialization. Stage 1 refuses
  an existing unmanaged repository, Git worktree, submodule, or parent
  repository; it offers no adoption or nesting override. Keep ordinary
  authoring available without changing that repository.
  Copying or migrating an existing project into a fresh dedicated folder
  does not count as new project creation; enabling history remains explicit.
- **PVH-3:** Opening or saving a version 1 project does not migrate it or
  initialize Git. The author must use the existing explicit migration to
  version 2, then separately enable version history.
- **PVH-4:** The app tracks only the validated project manifest, edition
  documents, the app-generated `.gitignore`, and approved reference metadata.
  This includes public-link metadata and versioned image-annotation sidecars
  bound to a reference ID and source hash. It does not include authenticated
  page snapshots, browser state, or unreviewed capture data.
- **PVH-5:** The app excludes retained media, local preview thumbnails,
  flattened annotated images, browser captures, authenticated page evidence,
  caches, temporary files, extracted video frames and crops, generated
  evidence, render outputs, logs, credential files, and secret files. The app
  uses an explicit path allowlist when it creates a checkpoint or pushes; it
  does not stage every file in the project folder. Annotation sidecars may
  refer to media that another clone does not contain, so the app must report
  missing source media instead of presenting the clone as self-contained.
- **PVH-6:** The app does not use Git LFS in the first version. If a project
  references local media or annotation sidecars whose source media is not in
  the repository, the app clearly says that another clone will not contain
  the media or be able to render its annotations. The app does not silently
  upload media or present the clone as self-contained.

### Git engine

- **PVH-7:** The proposed default is a pinned `isomorphic-git` dependency for
  local repository operations; Git transport belongs to Stage 2. It avoids
  running an author-selected executable and distributing a separate Git binary.
  Confirm its supported operations, Windows behavior, package size, license,
  and maintenance state in the first engine validation slice. No Git engine
  is currently declared in `package.json` or `package-lock.json`; existing
  subprocess helpers for other features are not a Git precedent. This
  proposal does not authorize a dependency install or executable fallback.
- **PVH-8:** Keep Git commands inside a main-process service. The renderer
  cannot choose executable paths, shell arguments, repository paths, remotes,
  or credential values.
- **PVH-9:** The Git service uses a fixed, app-controlled environment and
  repository-root checks. It does not run repository hooks, credential
  helpers, filters, or other project-controlled commands.

The architecture alternatives and trade-offs are in
[ADR 0013](../architecture/decisions/0013-project-version-history-and-github-publishing.md).

### Checkpoints, autosave, and history

- **PVH-10:** Autosave validates and writes project changes through the
  existing `ProjectStore`. Autosave does not create a commit.
- **PVH-11:** **Save version** creates one named commit from the current,
  validated working tree. The author supplies the message. The app may offer a
  Copilot-suggested message only after a separate disclosure and approval;
  message generation is not required for local version history.
- **PVH-12:** Applying a proposal, marking an edition reviewed, autosave,
  Undo, Redo, project open, and project close do not create commits automatically.
  The author may create a checkpoint after any of these actions.
- **PVH-13:** Keep one repository for the whole project. Editions remain
  files within that repository; the app does not create edition branches.
- **PVH-14:** The Changes canvas provides a project history view and compares
  the selected checkpoint with the current working tree or another
  checkpoint. It distinguishes committed state from autosaved but uncommitted
  changes.
- **PVH-15:** Restoring a checkpoint creates a reviewable project change
  through the existing guarded Changes flow. It does not reset or rewrite Git
  history. The author must explicitly apply the restore; the store writes
  the validated result and updates autosave state. A new **Save version**
  action creates a later commit if the author wants a checkpoint for the
  restored state.
- **PVH-16:** Git history actions do not replace the existing editor
  Undo/Redo or the version-guarded Changes Undo. Undo and Redo do not create,
  remove, or rewrite a Git commit.

### Stage 1 local operation contract

These rules refine PVH-1–16 and PVH-24. They do not enable Stage 2.

#### Repository ownership and identity

- Resolve the root only from the successfully opened, main-owned
  `ProjectStore.getOpenProjectContext().filePath`. Use the canonical absolute
  `demo.yaml` path, normalized for Windows case and separators, as local
  identity. A copied project with the same `project.id` at another path is a
  different project. Bind each operation to that path, the stable project
  ID, the current store `version`, and the managed repository identity.
- The store `version` is the byte-derived layout hash from
  `project-layout.ts`, not the manifest's `revision`, a Git commit ID, or
  the logical model's `schemaVersion: 1`. Physical version 2 is decoded into
  that logical model. Every store save creates a fresh manifest `revision`;
  a checkpoint must not resave merely to obtain one. Bind sidecars separately
  to their recorded length and SHA-256 because the layout hash covers YAML,
  not reference assets.
- Main-owned local app data records the canonical path, project ID,
  filesystem identity, managed `.git` identity, and expected branch tip.
  This is Git ownership only. Do not copy, replace, or infer the D2 directory
  ownership marker or registry. A copied, replaced, externally changed, or
  unregistered `.git` directory is not automatically adopted.
  Serialize and atomically replace this local record. Persist a pending
  initialization or ref-update plan before the corresponding Git mutation;
  after interruption, reconcile its recorded old/new state before retry.
- Initialization runs automatically only during new dedicated version-2
  project creation, or through explicit **Enable version history** for an
  existing project. Recover or refuse a pending project
  transaction first. Recheck the root, ancestors, and target immediately
  before creating `.git` exclusively. Refuse links, junctions/reparse points,
  Git indirection files, parent repositories, and existing `.git` or
  `.gitignore` paths that the app does not own. Do not follow Git environment
  overrides, alternates, or project-controlled configuration to another root.
- Use one app-managed branch, `refs/heads/main`, initially without a commit.
  The service writes only its `.git` data and generated `.gitignore`; the
  project store remains the only writer of project content. Local commits
  use the fixed identity `Demo Creator <local@demo-creator.invalid>`, not an
  inferred GitHub account or machine Git identity. No remote, hook, helper,
  filter, shell, or global Git configuration is needed.
- Keep current folder Delete and ownership-copy migration guards unchanged.
  They do not allow `.git` or `.gitignore` in an owned project payload, so
  those operations must refuse a history-enabled folder without removing
  its history. Enabling history does not grant permission to recycle a
  repository or copy it as an owned project. Extending those operations is
  outside Stage 1.

#### Exact checkpoint contents

Paths below are project-relative identifiers, not renderer-supplied paths.
Build a new commit tree from the verified allowlist, including deletions
since the prior checkpoint; never stage a folder, reuse an untrusted index,
or copy a previous tree without checking its complete contents.

| Allowed content | Source and validation |
| --- | --- |
| `demo.yaml` | Exact validated version-2 manifest bytes from the current store snapshot. Reference records and public-link metadata are already embedded here; do not invent a separate metadata folder or export. |
| `editions/<edition-id>/edition.yaml` | Exactly the indexed edition set from that manifest, validated with the existing physical-layout rules. No other edition files or directory contents. |
| `.gitignore` | Fixed app-generated, default-deny rules with exceptions for `.gitignore`, manifest, edition-document, and annotation-record path shapes. These patterns do not approve unindexed editions or unbound sidecars; the explicit tree allowlist does. Refuse an external edit rather than overwriting it. |
| A saved reference's `annotations.recordUri` | Only the exact `references/<uuid>.annotations.json` bound in that manifest. Validate the existing annotation schema, reference ID, revision ID, source hash/length, project-version provenance, record hash/length, dimensions, and rendered/review binding. Preserve the existing 256 KiB record limit. A matching filename alone is not permission. |

Retained images, videos, documents, thumbnails, and flattened annotations are
not allowed. Neither are `.demo-creator-owner.json`, `demo.yaml.lock`,
`.demo-creator/` transaction data, app settings, chat/canvas history, ownership
registries, browser profiles/captures, caches, logs, outputs, credentials,
secret files, or arbitrary `references/` JSON. `.git` is repository control
data, never a project-tree entry. Do not read credential files to test their
exclusion. Reject traversal, absolute paths, case-colliding paths, links,
submodules, and unsupported tree entries.

Project text and annotation text can still contain confidential data. Show
the exact checkpoint paths before confirmation and block known secret
patterns in the allowlisted content without showing their values. A local
checkpoint is not a publishing approval or proof that the content is safe
to upload. Stage 2 must independently check the full outgoing history.

#### Save version, history, and compare

1. On explicit **Save version**, flush valid pending editor autosave and
   wait for active source writes. If a draft is invalid, a flush fails,
   recovery is pending, or a conflicting operation is busy, stop and retain
   the edits. Do not discard work to create a checkpoint.
2. Capture the canonical identity, store version, expected branch tip, exact
   allowlisted bytes/hashes, and author message in a main-owned confirmation
   plan. Show the difference from the previous checkpoint and the excluded
   media limitation. Require a nonblank message. An empty repository has no
   saved versions; do not manufacture a baseline commit.
3. On confirmation, serialize with project writes and acquire the existing
   project disk lock. Recheck project identity, full layout version,
   sidecar bytes, managed repository state, and branch tip before publishing
   the commit. If any input changed after review, expire the plan and ask
   for a new review. Do not silently include newer autosaved work.
4. Build objects from the captured bytes and advance the branch atomically
   only from the expected tip. A second confirmation or retry cannot create
   another commit. If the allowlisted tree equals the tip, report **No changes
   to save**; the message alone does not create an empty commit. Do not amend,
   reset, switch branches, prune history, or change working project bytes.
5. History and compare are read-only. Read only commits reachable from the
   verified managed branch and validate each selected tree's schema, exact
   paths, and recorded bindings without requiring excluded local media.
   Compare complete manifests, edition content, and allowed sidecars,
   including additions, removals, and order. The current-tree comparison uses
   a version-labelled saved snapshot; indicate pending editor changes and
   require a successful flush to compare them. Do not autosave just to read
   history.

The renderer receives typed status, commit summaries, and validated diffs.
It sends opaque main-owned operation/confirmation IDs, not repository paths,
refs, executable options, raw patches, or arbitrary object IDs. Project
switch, reload, close, or changed source/repository state invalidates pending
plans. Read-only inspection never calls a model or opens a remote.

#### Guarded restore

- **Restore version** prepares a whole-project Changes candidate from a
  validated checkpoint of the same stable project ID. Capture the current
  canonical path, full store version, branch tip, target commit, and required
  asset hashes. Review the project/reference changes and every affected
  edition, not just the active edition's story. The existing story-only
  candidate shape is not a whole-project restore API.
- Preparation and **Discard** change no source or Git ref. Pending valid
  editor work may be flushed only through the normal guarded transition
  before preparing the candidate; show that saved working state as the
  before side. Invalid/failed pending work blocks preparation. Any later
  edit, save, project switch, external byte change, or repository change
  invalidates the candidate rather than rebasing it.
- Before offering Apply, validate the entire logical project and every
  referenced local asset through the store. A historical annotation sidecar,
  source image, document, thumbnail, or flattened image must still exist
  locally and match any recorded hash/length binding. For a legacy reference
  without a content hash, restore restores its metadata only; do not claim
  that its media matches the historical bytes. Capture the current asset
  hashes in the restore plan and recheck them at Apply. If a required asset
  is missing, invalid, or differs from a recorded binding,
  block the whole restore and name the affected reference/path without
  exposing content. Read-only compare remains available. Do not fetch,
  regenerate, overwrite, or silently remove a missing reference.
- Explicit Apply uses the store's expected-version check and manifest-last
  journal to save the complete candidate once. Generate a fresh manifest
  revision; do not reinstall the historical revision or use Git checkout to
  write files. Only `demo.yaml` and the union of the current and target
  indexed edition paths may change; remove an old edition document only
  when it is absent from the target set. Sidecars are reused in place, not checked out from Git.
  Recheck their hashes and excluded asset bindings immediately before save.
- The restore save must preserve all existing excluded files byte-for-byte,
  including assets that become unreferenced. The current ordinary
  `ProjectStore.save` calls `removeUnusedMedia`; Stage 1 therefore needs a
  narrow store-owned restore path that suppresses that cleanup. Do not call
  ordinary save and assume it preserves excluded bytes. Keep normal edit
  cleanup unchanged. The resulting saved event must retain the existing
  editor Undo/Redo behavior. Undo/Redo across this restore must use the same
  excluded-file preservation rule, not ordinary cleanup or a Git commit.
- Successful Apply leaves the branch tip unchanged and the restored content
  uncommitted. Only a separate **Save version** can record it. A checkpoint
  records no author approval and does not change `reviewState`. Restore
  retains validated historical review states but is not a fresh review;
  show its checkpoint provenance. Existing guarded Undo/Redo does not rewrite
  Git history.

### GitHub repositories and transfers

- **PVH-17:** The author selects a stored GitHub account and host for each
  create, push, or pull operation. The app supports multiple account and host
  profiles, including `github.com`, `ghe.com`, and configured GitHub
  Enterprise Server hosts. The app does not infer a target from the current
  Copilot sign-in.
- **PVH-18:** The author can create a repository under their account or an
  organization they can access. The author selects a repository name and
  **Public** or **Private** visibility before creation. If the host's policy
  blocks the requested operation or visibility, the app reports the exact
  denial and does not create a different repository.
- **PVH-19:** Before creating a public repository, the app requires a separate
  confirmation that names the host, owner, repository, public visibility, and
  exact files to publish. The author can cancel without a remote change.
- **PVH-20:** The app uses the selected host's supported GitHub sign-in and
  requests only permissions needed to list owners, create the selected
  repository, and transfer its contents. It uses short-lived credentials
  where the chosen host flow supports them. Credentials remain in the OS
  credential store or memory; they never enter project files, Git config,
  remotes, logs, or model requests.
- **PVH-21:** Create, push, and pull are explicit actions. The app shows the
  target host, account, organization, repository, visibility, and transfer
  contents before a remote write. It never pushes automatically after a
  commit.
- **PVH-22:** Push transfers only validated, allowlisted project files and
  commits. The app must not transfer credentials or known secret material.
  Before transfer, the app scans for known secret patterns and shows the
  exact outgoing changes. The scan does not prove that arbitrary project text
  contains no secret; if the app cannot establish that the outgoing content
  is safe, it must stop and require author review.
- **PVH-23:** Pull first fetches remote commits. It never overwrites autosaved
  local changes. If local and remote histories diverge or a changed file
  conflicts, the app preserves both sides, reports the conflict, and requires
  author review. It does not choose a side or merge YAML silently.
- **PVH-24:** Pull and restore apply validated changes through the existing
  project-store transaction and revision checks. Git cannot write project
  files around the store. A pre-commit rejection leaves project files
  unchanged. An interrupted write uses the store's old/new manifest recovery
  rule; report success only after complete validation and keep recoverable
  Git data.
- **PVH-25:** The app stores no credential in a repository URL or Git config.
  The remote contains only the host and repository address. A disconnected,
  expired, or unauthorized sign-in stops the operation without token
  fallback or a different account.

## Contracts and boundaries

- **Project store:** The main-owned project store remains the schema
  validator, revision authority, and only writer of project files. Git reads
  committed snapshots and submits pull or restore candidates through that
  store. See [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).
- **Git service:** A main-process service owns repository initialization,
  status, diff, checkpoint, history, fetch, push, and pull. The renderer
  receives typed status and history data, not raw Git commands or credential
  material.
- **Changes canvas:** The canvas owns review of project changes and history.
  Existing Apply, Discard, and Undo rules remain authoritative. See
  [CHAT-49](chat-and-agent-ui.md).
- **GitHub connection:** Reuse the account and host model in
  [SET-5–7](setup-and-connections-wizard.md#github-and-github-copilot), with
  explicit per-operation account selection and permissions suitable for
  repository access. Do not reuse Copilot model authentication as Git
  authorization.
- **Pack boundary:** A project repository is not a Pack repository. Pack
  structure and Pack Exchange remain defined by the
  [Product Packs specification](product-packs.md) and the roadmap.

### Stage 1 implementation surfaces

The paths below are a proposed ownership boundary, not existing history APIs.
The Pipeline owner implements the proposed local main-process service
`src/main/project-history.ts`, with a narrow shared contract in
`src/shared/project-history.ts`, `src/main/project-history-ipc.ts`, and
trusted-window preload registration following `project-autosave-ipc.ts`.
The renderer/Changes owner adds only
explicit enable/checkpoint actions, history/compare, and whole-project
restore review to the existing workspace.

Reuse `src/main/project-layout.ts` for exact physical files and layout hashes,
`project-reference-files.ts` and `image-annotations.ts` for asset validation,
and `project-transaction.ts` for the disk lock and recovery. Keep the narrow
restore write and excluded-file preservation inside `project-store.ts`.
`project-autosave.ts` supplies flush and current save state; do not attach
Git commits to its listeners, `onSaved`, Apply, or Undo/Redo.

The bounded first slice is offline engine validation, automatic initialization
for new dedicated version-2 projects, explicit enable for existing standalone
version-2 projects, and named checkpoint creation.
Use isolated repository fixtures, no remote and no real author project.
Cover `test/project-history.test.ts` and `test/project-history-ipc.test.ts`
(new), with focused additions to `test/project-store.test.ts`,
`test/project-layout.test.ts`, and `test/project-autosave.test.ts` for the
shared boundaries. Restore follows in the same Stage 1 through a narrow
store test and Changes fixture; do not call the first slice complete history
or restore. No changes to the D2 lifecycle allowlist are required.

## Failure and recovery

- If Git is unavailable, project create, edit, autosave, and existing Undo
  continue to work. Version history and publishing show a clear unavailable
  state.
- If initialization fails, do not report a repository as ready. Keep project
  content unchanged. Record app-created partial Git state durably before
  reporting readiness; retry only when its path and byte identities still
  match. Do not delete, replace, or adopt an unknown partial `.git` directory
  or `.gitignore`. Preserve changed artifacts and report a recovery error.
- If checkpoint validation or object creation fails before the ref update,
  preserve the working tree and previous tip and report no new version.
  An earlier successful autosave flush remains saved; do not roll it back
  when the later checkpoint fails.
  Unreferenced app-created objects may remain; do not clean unrelated data.
- If interruption or verification failure makes the ref update outcome
  uncertain, inspect the recorded old and intended new tip under the lock.
  A verified new commit is success; an unchanged old tip permits retry.
  Any other state blocks further writes and preserves recovery data. Never
  claim failure proves that no commit exists or create a duplicate on retry.
- A locked, malformed, replaced, externally staged, or externally changed
  managed repository disables history writes. Keep authoring available and
  require safe recovery; do not clear someone else's index/lock or change
  refs automatically.
- Failed or interrupted restore uses ADR 0009 recovery before any later
  write. A path with an unexpected third hash blocks recovery and preserves
  source, staged bytes, and backups. Metadata/UI failure after a verified
  store save is a presentation failure, not permission to replay the restore.
- If a push fails after repository creation, keep the local repository and
  report whether the remote repository exists. Do not delete the remote as
  automatic rollback.
- If a pull or restore cannot pass schema, revision, or conflict checks
  before source commit, leave the current project unchanged. Keep the
  selected local checkpoint or fetched commit available for review or retry.
- If authentication expires, host access is denied, or the target is
  ambiguous, stop before a remote write. Do not retry with a different
  account, host, organization, visibility, or credential.
- If the app detects a known secret or an excluded file in the outgoing set,
  block the push and show the affected path without displaying the secret.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| New dedicated version-2 projects initialize local Git automatically, without a content commit. | In an isolated fixture root, create a new dedicated project without an opt-in step. Confirm one managed repository, no commit, and unchanged valid project content after initialization. Cancel creation and assert no Git initialization. Inject initialization and registry-write failure; authoring must remain usable without false readiness, and retry must be explicit. Test later Enable and confirm that copying or migrating an existing project does not initialize Git automatically. | Planned |
| Existing version 2 projects require opt-in; unmanaged repositories are not changed. | Test opt-in, cancellation, an existing repository, parent repository, worktree `.git` file, existing `.gitignore`, links/reparse points, copied IDs at distinct paths, and changed filesystem identity. Compare repository config, refs, and source bytes before and after refusal. Assert no adopt/nest override. | Planned |
| Version 1 projects are not migrated or initialized implicitly. | Open and save a version 1 fixture. Compare all source bytes and confirm no `.git` directory or version 2 files appear. | Planned |
| Only approved source files enter commits; media, evidence, caches, outputs, and secrets stay out. | Seed every allowed and denied path, unbound annotation JSON, invalid sidecar bindings, traversal/case collisions, and a synthetic known secret in allowed text. Inspect each complete commit tree and exact blobs, including removal of an edition or sidecar from a later tree. Secret detection must block the checkpoint without printing the value. Confirm excluded fixture bytes are unchanged and credential files are never opened. | Planned |
| Autosave, Apply, Mark reviewed, Undo, and Redo do not create commits. | Exercise each operation against an unborn branch and after an explicit checkpoint. Assert unchanged branch tip/commit count and the expected source version and excluded-file effects of that existing operation. Open, close, initialize, compare, and restore must also create no commit. | Planned |
| A checkpoint captures only the reviewed, validated saved snapshot once. | Test valid/invalid pending edits, flush failure, a source/sidecar/tip change after review, duplicate confirmation, blank message, unchanged-tree retry, malformed index, and commit/ref-write interruption. Assert exact committed bytes, no project resave/revision change from checkpointing, no duplicate commit, and recovery of old/new/unknown ref outcomes. | Planned |
| History compare and restore preserve existing safety rules. | Compare two commits and the current working tree. Restore an older version, cancel, then apply; verify cancellation changes no source and Apply uses the project-store transaction. Confirm history is not rewritten and Undo remains version guarded. | Planned |
| Whole-project restore preserves excluded bytes and rejects stale or incomplete candidates. | Restore changed project metadata, references, edition order/default, additions/removals, story, and review state. Test copied project IDs, pending edits, source/tip changes after review, duplicate Apply, missing/changed media or sidecars, failed save, interruption, third-hash recovery, Undo/Redo, and metadata-only retry. Assert a fresh manifest revision, exact intended YAML/edition set, unchanged excluded fixture hashes, unchanged Git tip, and no silent asset regeneration/deletion or partial restore. | Planned |
| Stage 1 stays offline and preserves directory ownership boundaries. | Use fixture adapters that fail on any network, model, credential, shell, hook, helper, or filter call. Inspect IPC rejection of arbitrary paths/refs and untrusted senders. Enable history in an owned fixture folder and confirm existing Delete/copy migration guards refuse it, preserve history, and do not manufacture ownership. | Planned |
| Public repository creation needs exact, separate confirmation. | Use a fake GitHub host. Confirm the public confirmation shows account, host, owner, name, visibility, and exact file list. Cancel and assert no create request. Confirm private creation follows its selected visibility. | Planned |
| Multiple accounts and hosts stay explicit. | Use fixtures for two accounts, two organizations, `github.com`, `ghe.com`, and two Enterprise Server API origins. Verify each operation uses only the selected account and host and that a denial causes no fallback. | Planned |
| Credentials never enter project or Git data. | Use synthetic credentials and inspect Git config, remote URLs, commits, files, logs, errors, and model requests after create, push, pull, expiry, and failure. | Planned |
| Push blocks credentials and known secrets and transfers only allowlisted files. | Include known secrets in a tracked field and an untracked secret file. Confirm the push is blocked or the excluded file is not sent, and no secret value appears in the UI or logs. Confirm uncertain outgoing content requires review. Test public confirmation against the same set. | Planned |
| Pull and restore do not overwrite local work or resolve conflicts silently. | Test clean fast-forward, autosaved local edits, same-file conflict, divergent history, invalid remote YAML, and interrupted transaction. Confirm both versions remain recoverable and the live project remains valid until explicit resolution. | Planned |
| The project repository does not create Pack repositories or edition branches. | Inspect new and migrated project repository refs and file paths; verify one project repository and no branch per edition. Exercise the later Pack publishing flow separately when specified. | Planned |

## Rollout and compatibility

Propose a new **M1c — Project version history and GitHub publishing**
milestone after the current M1/M1b closeout and before M2. The milestone
depends on the version 2 physical project folders in C6 and the separately
approved autosave behavior. The C6 runtime provides the version-2 layout;
its original architecture proposal and feature acceptance are separate from
that source fact. Implement Stage 1 before Stage 2. Autosave/Undo acceptance
must pass before local-history integration starts.
Keep existing version 1 projects unchanged. Require explicit opt-in for
existing version 2 projects. No release, dependency, Git engine, or remote
account change is authorized by this proposal.

**Stage 1 readiness: GO once the existing autosave/Undo verification provides
passing prerequisite evidence.** The creation policy is resolved; no further
approval of that choice is needed. No other material Stage 1 product choice
remains open in this contract. The bounded first slice can then start under
the coordinator's work authorization. Engine validation is work within that
slice, not evidence already obtained; an actual engine failure must be
reported rather than bypassed. This architecture/readiness decision is not
implementation, testing, release, or C8 author acceptance. Stage 2
authorization remains separate.

M1c does not move Pack publishing earlier. Pack Exchange remains a post-M2
milestone and covers Pack repositories only.

## Open questions and decisions

1. **Stage 1 initialization policy — Accepted by the author, 2026-11-05:**
   In the coordinator's `ask_user` decision, Ahmed Sabbour selected exactly
   **"Initialize version history automatically for new projects"**. This
   supersedes the unchecked creation-time recommendation. Apply the choice
   to new dedicated version-2 projects only; existing projects still require
   explicit enable and, when needed, explicit migration. Initialization
   creates no commit and leaves authoring usable on setup failure. This
   bounded decision does not accept implementation, tests, C8, remote
   publishing, accounts, or permissions.
2. **Stage 1 technical validation:** Pipeline must validate the pinned local
   Git engine against Windows paths, exact-byte tree construction, atomic
   ref updates, offline operation, licensing/notices, and package size in
   the first slice. Do not add a framework or executable fallback.
   Autosave timing and close behavior remain owned by the existing autosave
   work; this specification adds only the action-specific flush guards.
   All retained media stay excluded, adoption/nesting is refused, and no
   pruning, quotas, Copilot message suggestions, or tracked-assets mode is
   needed for Stage 1. These optional extensions do not block that slice.
3. **Stage 2 only:** Which GitHub device/OAuth flow supports stored sign-ins,
   least privilege, multiple accounts, `ghe.com`, and each target GHES
   version without a client secret in the app? Confirm the exact permissions
   and host support before remote implementation.
4. **Stage 2 only:** Which project fields may contain confidential business
   data, and what content check is required before any public or private
   push? A pattern scan cannot prove that arbitrary text contains no secret.
