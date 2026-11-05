# Specification: Project version history with local Git and GitHub publishing

**Status:** Proposed.

This specification proposes local version history for Demo Creator projects
and explicit publishing to GitHub. It applies to project format version 2
after the physical project-folder layout and autosave behavior are available.
It does not describe shipped behavior.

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

- **PVH-1:** Each newly created version 2 project has one local Git repository
  at its project root. Project creation must still succeed if Git setup fails;
  the app reports that local version history is unavailable and lets the
  author retry.
- **PVH-2:** An existing version 2 project has no repository added until the
  author chooses **Enable version history**. The app checks for an existing
  repository and parent repository before initialization. It must not replace,
  nest inside, or change an existing repository without the author's
  confirmation.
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
  local repository operations and Git transport. It avoids running an
  author-selected executable and avoids distributing a separate Git binary.
  Confirm its supported operations, Windows behavior, package size, license,
  and maintenance state before implementation.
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
  Undo, project open, and project close do not create commits automatically.
  The author may create a checkpoint after any of these actions.
- **PVH-13:** Keep one repository for the whole project. Editions remain
  files within that repository; the app does not create edition branches.
- **PVH-14:** The Changes canvas provides a project history view and compares
  the selected checkpoint with the current working tree or another
  checkpoint. It distinguishes committed state from autosaved but uncommitted
  changes.
- **PVH-15:** Restoring a checkpoint creates a reviewable project change
  through the existing guarded Changes flow. It does not reset or rewrite Git
  history. The author must explicitly apply the restore; autosave then writes
  the validated result. A new **Save version** action creates a later commit
  if the author wants a checkpoint for the restored state.
- **PVH-16:** Git history actions do not replace the existing one-step,
  version-guarded editor Undo. Undo does not create, remove, or rewrite a Git
  commit.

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
  files around the store. A failed operation leaves the last valid project
  files unchanged and keeps recoverable Git data.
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

## Failure and recovery

- If Git is unavailable, project create, edit, autosave, and existing Undo
  continue to work. Version history and publishing show a clear unavailable
  state.
- If initialization fails, do not report a repository as ready. Keep project
  files unchanged and allow a safe retry.
- If checkpoint validation or commit fails, preserve the current working tree
  and report that no version was created.
- If a push fails after repository creation, keep the local repository and
  report whether the remote repository exists. Do not delete the remote as
  automatic rollback.
- If a pull or restore cannot pass schema, revision, or conflict checks,
  leave the current project unchanged and keep the fetched commit available
  for review or retry.
- If authentication expires, host access is denied, or the target is
  ambiguous, stop before a remote write. Do not retry with a different
  account, host, organization, visibility, or credential.
- If the app detects a known secret or an excluded file in the outgoing set,
  block the push and show the affected path without displaying the secret.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A new version 2 project gets one local repository without an automatic commit. | With a temporary project root, create a project and inspect repository state. Confirm the repository exists, no commit exists, and project data validates. Inject initialization failure and confirm authoring still works with a clear unavailable state. | Planned |
| Existing version 2 projects require opt-in; existing repositories are not changed. | Test opt-in, cancellation, an existing repository, and a parent repository. Compare repository config, refs, and source files before and after each case. | Planned |
| Version 1 projects are not migrated or initialized implicitly. | Open and save a version 1 fixture. Compare all source bytes and confirm no `.git` directory or version 2 files appear. | Planned |
| Only approved source files enter commits; media, evidence, caches, outputs, and secrets stay out. | Seed each allowed and denied path, including a known secret fixture. Create a checkpoint and inspect its exact file list and blobs. Confirm the secret is not printed in UI or logs. | Planned |
| Autosave, Apply, Mark reviewed, and Undo do not create commits. | Exercise each operation with a local repository and inspect commit IDs before and after. Then create a named checkpoint and verify it contains the validated state. | Planned |
| History compare and restore preserve existing safety rules. | Compare two commits and the current working tree. Restore an older version, cancel, then apply; verify cancellation changes no source and Apply uses the project-store transaction. Confirm history is not rewritten and Undo remains version guarded. | Planned |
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
approved autosave behavior. Implement local history before remote publishing.
Keep existing version 1 projects unchanged. Require explicit opt-in for
existing version 2 projects. No release, dependency, Git engine, or remote
account change is authorized by this proposal.

M1c does not move Pack publishing earlier. Pack Exchange remains a post-M2
milestone and covers Pack repositories only.

## Open questions and decisions

1. What autosave timing, flush points, close behavior, and dirty-state
   indicators will the author approve? The Git proposal depends on autosave
   but does not define it.
2. Should project creation initialize Git by default or offer a creation-time
   choice? This proposal recommends default initialization for new version 2
   projects, with authoring still available if Git setup fails.
3. Should small reference media be eligible for an explicit tracked-assets
   mode, or should all retained media stay local? The first version recommends
   excluding all retained media and not using Git LFS.
4. Which GitHub device/OAuth flow supports stored sign-ins, least privilege,
   multiple accounts, `ghe.com`, and each target GHES version without a
   client secret in the app? Confirm the exact permissions and host support
   before implementation.
5. Should a project already inside another repository be allowed to use a
   nested repository, or should version history require a standalone project
   folder?
6. What maximum project file size and history retention should the app
   support? Set measurable limits after testing representative projects.
7. Should Copilot suggest checkpoint messages in the first version? This
   proposal keeps the feature optional and separately consented; it does not
   send project diffs to a model by default.
8. Which project fields may contain confidential business data, and what
   content check is required before any public or private push? A pattern
   scan cannot prove that arbitrary text contains no secret.
