# Specification: Validate and reuse versioned Product Pack artifacts

**Status:** Approved for standalone local v1: PACKFMT-1–4, 6, 8, 13 and 14.
Ahmed Sabbour approved this scope on 2026-11-16, choosing
"Option 1: full standalone local v1 scope (Recommended)".
PACKFMT-11/12 and the generated React/TSX interactive gallery in
[ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md)
were accepted on 2026-11-10. Implementation and native acceptance remain
Planned.

**Status of the local icon-only v2 design:** Approved on 2026-11-19 for
[PACKFMT-15–18](#icon-only-collection-extension). PACKFMT-19 and Demo asset
bindings remain Proposed, as does the rest of the unapproved Pack format.
Implementation, tests, live acceptance, and deployment remain Planned for
the local icon-only scope.

**Status of the prototype Pack flow amendment:** Proposed for PACKFMT-2,
5–8, 11, and 13–19. **Acceptance:** Planned. See
[ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

**Status of Pack Exchange:** Accepted on 2026-11-27 for PACKFMT-9 and PACKFMT-10.
**Acceptance:** Planned. See [ADR 0033](../architecture/decisions/0033-exchange-immutable-pack-versions.md).

**Status of the Icon Pack capacity amendment:** Proposed. **Acceptance:** Planned.
See [Icon Pack capacity](#icon-pack-capacity-proposed).

This specification is for Pack Creator, pipeline, and runtime contributors.
It defines the missing Pack format and Demo compatibility prerequisite in
[M2](./milestone-roadmap.md#m2--capture-packs-and-preview).
[Product Packs](./product-packs.md#pack-creator-workflow-accepted) owns creation
and author review. This document owns the serialized artifact, validation,
version compatibility, and later exchange rules. No implementation or
validation evidence is claimed for the approved and accepted scope.

## Problem and goals

A saved Demo already retains `PackComponentRef` fields, but the current app
does not resolve them. A reusable Pack needs a complete, inspectable contract
so a component works in another edition without copied source, hidden
scenario defaults, or a silently substituted version.

Goals:

1. Resolve an exact ready Pack version and compatible component.
   The proposed Demo asset bindings also resolve individual icon assets.
2. Validate required content before preview or compilation executes it.
3. Keep asset sources, reference evidence, and fidelity traceable.
4. Use the same contract for the local library and later ZIP/Git exchange.

## Non-goals

- No remote registry, general plugin system, automatic dependency installation,
  source-code execution during intake, or team synchronization service.
- No automatic import of an entire hand-built demo or its browser profile.
- No M1 schema migration, Pack UI, or enabled exchange/publish action.

## Intended behavior and requirements

Requirement IDs use the prefix `PACKFMT`. Field and file names below describe
intended behavior, not an implemented schema.

The [simplified Pack flow](./product-packs.md#simplified-pack-flow)
supersedes manual acceptance and rights records for local prototype builds.
For Component Packs, follow the proposed
[acceptance workflow](./product-packs.md#component-pack-acceptance-workflow--proposed)
for the final library write.
Keep the versioned package, strict schemas, and exact Demo references.
[Pack Exchange](#pack-exchange-accepted) reverses the earlier
proposal to drop Pack publishing. Local builds still do not publish.

### Package and manifest

- **PACKFMT-1:** Use a local directory with `manifest.yaml` and only the files
  listed in that manifest. Parse plain YAML data with the existing safe
  parsing constraints: no aliases, custom executable tags, duplicate keys,
  or unsupported schema versions. The legacy Component Pack format uses
  `schemaVersion: 1`. The icon-only format uses `schemaVersion: 2`.
  The proposed [Component Pack format 3](#component-pack-format-3-evidence--proposed)
  uses a separate manifest branch. These versions are independent of the
  Demo schema.
- **PACKFMT-2:** A component manifest requires the following logical records.
  Lists cannot be empty unless explicitly stated. PACKFMT-15–18 define the
  separate icon-only branch.

  | Record | Required content |
  | --- | --- |
  | Identity | Stable case-sensitive `packId`, semantic `version`, non-empty name, product identity, captured product build, and Pack format version. |
  | Compatibility | Runtime control API version, supported render-profile constraints, viewport/UI-scale combinations, and themes. Exact runtime compatibility must be checked, not inferred from the Pack version alone. |
  | Components | Unique stable `componentId`, entry asset, declared fixture/state schemas and initial state, control definitions, stable targets, shell/token/theme/layout dependencies, and supported states. |
  | Controls | Unique component-scoped `controlId`, stable target, supported operation and payload schema, state preconditions, transition definition, visible result, and semantic tags used by gates. |
  | Files | Package-relative path, MIME/role, byte count, and SHA-256 for each component bundle, token/theme/layout file, font, icon original/transformed asset, capture, and test artifact. |
  | References | Pack-scoped ID, selected immutable evidence hash, sanitized source locator, capture/retrieval time, product build, viewport, DPR and scale when applicable, and redaction/review state. No cookies, tokens, or private raw browser data. |
  | Validation | Test definition/version and inspected component/control/reference/profile input hashes, deterministic results and evidence paths, fidelity thresholds, and DEC-7 record when present. |
  | Asset source | The site and sanitized page URL for each downloaded asset. |

- **PACKFMT-3:** References and controls link to declared records by ID. Every
  file exists with the stated size/hash; every stable target resolves once
  within its component. For every local, ZIP or Git candidate, reject
  absolute/escaping paths, invalid or case-colliding Windows paths and
  links/reparse targets before reading package files or retaining a candidate.
  A required fixture field has a type and no invented
  placeholder default. Demo-specific names, metrics, identities, narration,
  and outcomes remain edition-owned values. Validation fixtures are labelled
  test data, not product facts.
- **PACKFMT-4:** Control transitions operate only on validated local simulation
  state. They do not accept raw JavaScript, arbitrary selectors, filesystem
  paths, service endpoints, or shell commands as payloads. Component bundles
  contain only reviewed app-supported surface code and packaged assets;
  intake does not execute them. Before isolated preview, validate the bundle
  contract and review its external-effect boundary. No product-service call,
  credential access, or runtime dependency download is allowed.

#### Component Pack format 3 evidence — Proposed

For new builds under
[PACK-61](./product-packs.md#pack-61--keep-draft-storage-bounded-and-capture-images-local),
write `schemaVersion: 3` and `kind: component-pack` in `manifest.yaml`.
Select the strict reader from the version and kind, not from missing
files or paths. The legacy Component Pack and icon-only branches keep
their existing schemas and hash rules.

Keep screenshot, document object model (DOM), and computed-style payloads
in local evidence. Keep pixel-based comparison artifacts local too. Format 3
carries sanitized receipt metadata, not payloads or local paths. For each
capture receipt, record its ID, representation, byte count, SHA-256 hash,
review state, and group ID. The group ID equals the screenshot receipt ID.
Bind all three receipts to one sanitized source, capture time, document and
navigation revision, state, and render profile. Store the shared fields once
in the group record. Each receipt uses the group's recorded `productBuild`.
Bind that identity to the manifest's `productBuild`. Record the identity kind,
sanitized origin, and site ID or fingerprint. For a fingerprint, include the
capture session ID. Keep the local inventory, resource payloads, and private
URL details out of the Pack. See
[capture groups](./product-packs.md#capture-groups--proposed) and
[product build identity](./product-packs.md#product-build-identity--proposed).

Shared validation requires exactly one receipt of each representation per
group and a complete reviewed group for each required case and profile.
Reject missing or inconsistent links, mixed build identities, and incomplete
review. Validation records link metadata by ID and record check results and
input hashes. During the build, verify the local bytes against each receipt.
During import, validate the metadata links without reading local payloads or
repeating the comparison. Reject capture paths in the metadata and capture
payloads in the package. Asset receipts, including those for reusable icons,
still link to packaged bytes.

For [PACK-58](./product-packs.md#pack-58--check-the-public-kit-before-completion),
record each pin's Pack kind, Pack ID, exact version, and content
hash. The consumer manifest maps used component exports, token IDs, and
icon names to their pins. Verify those references against the accepted
dependency manifests. Compile the used parts and assets into the current
kit without including whole dependency archives. Keep the approved build
and asset checks. If an exact dependency is unavailable, name it and keep
the draft. Do not fetch or substitute another version.

Apply PACKFMT-3 to the packaged file inventory. Compute the package hash
with PACKFMT-14's tuple algorithm using `3` as the first array item.
Keep the exact manifest bytes, tuple ordering, and library-record
exclusion rules.

| Operation | Compatibility rule |
| --- | --- |
| Load an accepted legacy Component Pack | Read it with the format 1 reader. Preserve the package bytes, hash, and pins. |
| Rebuild a legacy draft | Verify its local receipts and move its capture pixels to local evidence before writing format 3. Report missing or invalid groups as gaps and require a new capture for the affected case. Keep the saved draft available. Use a new version if the old version is already accepted. |
| Import a format 3 Component Pack | Validate the version and kind, capture group metadata links, and packaged bytes. The package must not contain capture payloads. Readers that do not support format 3 reject it as unsupported. |
| Export or publish a legacy Component Pack | Reject a version with capture pixels regardless of its evidence source label. Require a clean new version. A version without capture pixels keeps the existing export and publication checks. |

### Exact pins and compatibility

- **PACKFMT-5:** The existing Demo link remains
  `{packId, packVersion, componentId}`. The later production lock also records
  the ready package content hash and runtime/profile compatibility.
  Resolve the exact ready version and component in the local library.
  Missing, altered, or incompatible content blocks compile
  with the affected ID and reason. Do not use a semver range, latest version,
  alias, or automatic download as a substitute.
- **PACKFMT-6:** Freeze ready versions. Changed bytes under the same version
  fail integrity validation. A removed/renamed component, target or control,
  a narrowed fixture/payload schema, or changed transition semantics requires
  a major version. Additive compatible controls/components use a minor
  version; compatible fidelity/asset fixes use a patch version. Main
  assigns a new version on a successful build that changes package bytes.
  A new version must be newer than the latest ready version. Reject
  lower versions; for example, reject `1.0.1` after `2.0.0`.
- **PACKFMT-7:** Updating a pin is an explicit author change. Show the version,
  content, control/schema, and fidelity differences. Revalidate component
  mappings, edition fixtures, compiled actions, gate results, and output
  compatibility. Keep the previous pin and artifacts until the author selects
  the new ready version; never modify a published edition in place.

### Local library and later Pack Exchange

- **PACKFMT-8:** Keep temporary build output separate from immutable ready
  versions. Put ready Packs in one local library without Git or a remote
  registry. A Demo links a library entry without copying Pack references into
  project references. Selecting a Pack does not authorize sending its
  contents to a model. Store the exact package content hash in a main-owned
  library record outside the immutable package
  payload. This avoids a package that must contain its own final hash.
  The package hash covers the manifest and all listed immutable files;
  validation evidence records its inspected inputs, not a self-referential
  result-file hash. Later edits never rewrite a ready version's bytes.

#### Pack Exchange (Accepted)

**Status:** Accepted on 2026-11-27. **Acceptance:** Planned. See the [Pack library
workflow](./product-packs.md#pack-exchange-in-the-library-accepted) and
[Pack Exchange milestone](./milestone-roadmap.md#pack-exchange--follow-on-milestone).

Keep Azure Icons, Fluent Regular, and Fluent Filled as three exact, accepted
versions in the local library. An author can reuse them offline and move
them to another profile or machine without retrieving the source icons
again. The same exchange actions apply to every accepted version of either
Pack kind. Drafts are not exchange artifacts.

**PACKFMT-9 — Export and import a ZIP.** Put `library-record.json` and one
`package/` directory at the root of the `.zip`. `package/` contains the exact
`manifest.yaml` and every file listed in it, at the same relative paths and
with unchanged bytes. Before either ZIP export or GitHub publish, Main
verifies the selected library record and the outgoing bytes.
The portable library record contains `schemaVersion: 1`, `packId`,
`version`, `contentHash`, and `inspectedValidationHashes` from the local
library record. Leave out local author details, acceptance timestamps, and
the local package locator. The portable record sits outside `package/` and
does not change the PACKFMT-14 package hash. It describes the exported
bytes; it does not grant acceptance on another machine.

A Component Pack includes its own complete package. For a Pack with
[PACK-55 dependencies](./product-packs.md#pack-55--pack-to-pack-dependencies),
this includes the exact dependency pins, the originals and packaged
derivatives of all bundled icons, and their listed provenance and inventory
files. It does not include separate copies of the pinned icon Pack archives.
Main still checks the exact local dependency versions where PACK-55 and
PACK-58 require them. If a dependency is missing or has changed, name
the Pack ID, version, and expected hash. The author imports the exact
dependency separately, then retries the Component Pack import. Import
never retrieves a dependency.

**Shared ZIP and Git intake.** Main reads the envelope in app-owned staging.
Apply the safe path, strict schema, closed inventory, byte and hash, asset
safety, provenance, compatibility, and applicable validation checks for the
Pack kind. Check that the recorded validation evidence matches the exact
inputs. Reject absolute or escaping paths, duplicate or Windows
case-colliding paths, links and reparse points, Git submodules, undeclared
files, bad hashes, unsupported formats, and over-limit data. Reject
executable files and scripts outside the approved Pack format. Treat
declared Component Pack source and build output as data during exchange.
Do not run Pack code, hooks, builds, scripts, installers, or Git filters.
Import writes no files outside staging before the verified library install.

Recompute the package hash and verify the record against the manifest and
files. Check the installed record and bytes under the library write lock.
The same Pack ID, version, and hash is **Already installed**; do not create
a duplicate. If the installed bytes fail verification or the same Pack ID
and version have a different hash, reject the import. Never overwrite an
installed version. For a new entry,
Main creates the local library record after validation and writes it last.
An exact older version can be restored alongside a newer one. This does
not change PACKFMT-6's ordering for new builds or change any saved pin.

**PACKFMT-10 — Publish to and import from GitHub.** Use the author's
selected account and host from the existing
[GitHub connection model](./setup-and-connections-wizard.md#github-and-github-copilot).
Follow the [project publishing credential and transfer rules](./project-version-history-and-github-publishing.md#github-repositories-and-transfers)
for account selection, least privilege, secret handling, and public
confirmation. Do not treat Copilot sign-in or Pack site approval as
repository authorization.

**Sign-in and tools (Accepted on 2026-11-27).** Git and GitHub CLI (`gh`)
must be installed. If either is missing, name it, show how to install it,
and stop. The first release uses the author's existing `gh` sign-in under
SET-5. GitHub CLI 2.40 and later supports multiple accounts per host. If
the installed version lacks the account listing or selection options
below, show how to update `gh` and stop.

In the publish or import dialog, list every signed-in host and account from
`gh auth status --json hosts`. Never use `--show-token`. Show host and
account names, not the raw command output. The author picks one account
for each transfer. Remember the last host and account used for the selected
repository. Show the selected host and account in the approval summary.

To add an account, show `gh auth login --hostname <host>`. The author runs
the command outside the app, then refreshes the list.
If the selected account is no longer signed in, show the same command and
stop the transfer. If the account lacks access to the repository or owner,
show the exact denial without exposing credentials. Stop without trying
another account. In-app browser sign-in through device or OAuth flows comes
later.

When the transfer runs, Main reads the selected account's token with
`gh auth token --hostname <host> --user <account>`. This command does not
change the active `gh` account. Other tools keep their account.

Keep the token in memory. Pass it to a Git process that needs it through an
in-memory credential helper or a request header scoped to that process.
Keep the token out of command arguments, configuration, URLs, files, logs,
and model requests. Discard it when the operation ends.

**Git transfer (Accepted on 2026-11-27).** Transfer Pack bytes with Git.
File-by-file GitHub REST API requests would exceed the standard
authenticated GitHub.com limit of 5,000 requests per hour: a Fluent Pack
has about 17,000 icon files. Use an app-owned temporary repository and set
`core.hooksPath` to an empty app-owned directory for each Git operation.
Do not run local hooks, repository filters, Git Large File Storage (LFS),
or submodules.

1. Select the owner, an existing or new shared repository, and a branch.
   Default new repositories to **Private**. Use
   `packs/<packId>/<version>/`, so one shared repository can hold many
   Packs. For example, use
   `packs/fluent-regular/1.0.0/`. The version folder contains the same
   `library-record.json` and `package/` as the ZIP. Check the derived path
   for unsafe names and case collisions before approval.
2. Before asking for approval, fetch the selected branch tip or the starting
   commit for a new branch into the temporary repository. Do not check out
   files or fetch their contents in this initial fetch (a blobless fetch).
   Inspect the target version folder in that commit. If the folder exists
   on the target branch and all bytes match, report **Already published**.
   Report a conflict if the bytes differ or the starting commit for a new
   branch already contains the folder. For a new branch, record that it
   does not exist and show the starting commit if there is one.
   Before any remote write, show the selected account, host, owner,
   repository, visibility, branch and reviewed tip, version folder, Pack
   version, content hash, and exact outgoing file list. Check for known
   secret material.
   Ask for separate, explicit **Publish to GitHub** approval for that
   transfer, including repository or branch creation when selected.
   For a public destination, ask for a separate public confirmation.
   The author must have permission to share the contents with the
   selected audience. Local acceptance and source provenance do not
   grant redistribution rights.
3. Add the entire folder in one commit on top of the reviewed tip or the
   selected starting commit. Use an initial commit for an empty repository.
   Push with the reviewed commit as the expected old branch value, or
   expect the branch to be absent when creating it.
   Reject the push if that value changes, even if the new tip would allow
   a fast-forward push. Stop and ask for fresh approval. Never force-push,
   replace a published version folder, or switch targets to bypass branch
   rules. Do not create a GitHub Release or upload a ZIP. On success, show
   the repository, folder, and exact commit ID.
4. To import, select a GitHub repository, the exact commit ID, and the
   Pack version folder. Show the source and ask for approval to read it.
   Fetch only that exact commit. Read only the chosen version folder's
   files (a sparse read), without checking out or executing repository
   content. Use the same validation and library
   install path as ZIP import. Never substitute a branch tip or newer
   version for the selected commit.

**Size and progress.** Plan for 1,466 Azure source icons, 8,547 Fluent Regular
source icons, and 8,672 Fluent Filled source icons. Report accepted counts
separately from source counts when safety checks exclude icons.
The accepted local icon collection limits are 10,000 icons, 32,768 listed
files, 32 MiB per file, 256 MiB of listed bytes, and a 32 MiB manifest.
Apply the [proposed Icon Pack capacity](#icon-pack-capacity-proposed) to
both local storage and Pack Exchange when the amendment takes effect.

Apply the [PACK-55 limits](./product-packs.md#pack-55--pack-to-pack-dependencies)
to Component Packs: 20,000 bundled dependency icons, 42,000 listed files,
and 512 MiB per Pack. PACK-44's separate 32 MiB limit still applies to
component build output.

For either transport, cap the exchange at 65,536 entries including the
manifest, portable record, and directory entries. Apply the 512 MiB
expanded Pack limit to `package/` and validate the separate library record
against its bounded schema. Cap the ZIP itself at 520 MiB. MiB means
mebibyte (1,048,576 bytes). Count entries and expanded bytes as Main reads
them; do not trust archive headers alone. Apply stricter Pack-kind and
host limits as well.

Read, hash, and transfer package bytes in chunks or bounded batches in Main.
Keep transfer running without loading the icon gallery or opening preview.
Send the library view progress counts and status, paged metadata, and previews
on request. Stop and name any exceeded limit. Do not truncate a Pack.

<a id="structured-creation-and-minimum-v1-bundle-proposed"></a>

### Structured creation and minimum v1 bundle (Accepted)

- **PACKFMT-11:** Define one canonical strict `PackManifestV1` schema and
  validator for the logical records in PACKFMT-2, plus a strict
  `PackCandidateOutputV1` SDK response schema derived from its authorable
  content. The response carries `schemaVersion: 1`, the proposed identity and
  compatibility, component/fixture/state/control declarations, generated
  editable source files, selected evidence/asset IDs, and typed findings.
  Generated files contain bounded UTF-8 text and safe package-relative paths;
  original capture/font/icon bytes come only from main-held selected receipts,
  never model-supplied URLs or invented base64. Intermediate plans and
  needs-evidence/unsupported results are typed workflow outputs, not Packs.
  Main resolves receipt IDs, copies safe selected assets, computes each immutable
  file's byte count/SHA-256, and constructs references/validation records from
  actual operations. It serializes `manifest.yaml` and validates the entire
  package against `PackManifestV1` before reporting a saved candidate. YAML
  and SDK JSON share the same field definitions, not two competing Pack
  formats. Unknown fields/versions, broken IDs, missing required files, unsafe
  paths, and mismatched bytes fail closed.
- **PACKFMT-12:** The proposed v1 bundle contains editable generated
  React/TSX source, declared styles, fixtures, state, controls, tokens, themes,
  layouts, and packaged assets. It is not a screenshot hotspot or an arbitrary HTML
  document. Main builds the selected source with the pinned static-import
  allowlist and transfers only the verified, hash-bound output and selected
  assets to the proposed isolated gallery in
  [ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md).
  Generated code remains untrusted; a successful build or hash check is not
  proof of safety. Intake does not execute source, and preview does not fetch
  or install dependencies.
  The proposed helper runs the selected build in a sandboxed,
  context-isolated renderer without Node integration. The Pack policy denies
  network egress, ingress, and host loopback. The renderer has no credential, host filesystem, or
  trusted app IPC capability. It receives only selected preview data and
  validated packaged assets through app-owned handles. Raw harvested content
  is never injected as executable HTML; active or externally loading assets
  are rejected. Main validates all typed control requests and alone owns
  simulation state. Failed or unverifiable isolation blocks preview.
  Preserve stable targets, declared fixture/state bindings, and versioned
  app-supported primitives and controls. Unsupported primitives, bindings, or
  profiles produce an unsupported finding, not a hidden substitution.
  Pack-owned shells use harvested Pack tokens and original assets, not a
  generic look-alike UI.
  Fixture/state/payload schemas use a bounded JSON Schema subset: typed objects
  with required fields and no unknown properties, arrays with explicit limits,
  strings, numbers, booleans, and enums. No executable expressions or remote
  schema references are allowed. A binding names a declared field, not source
  to evaluate. Required edition-owned fields have no generated product-fact
  defaults; validation fixtures are explicitly labelled test data.
  Controls use stable IDs/targets, an operation from the supported catalog,
  a typed payload, explicit state preconditions, assignments to declared local
  state fields from literals or validated payload fields, and an observable
  next-state result. Invalid payloads/preconditions/targets fail without
  mutation. Initial state, fixture binding, reset, and deterministic control
  dispatch form the local preview contract. This does not approve the later
  published-runtime or compiled-Demo contract. Declare the v1 surface/control
  catalog and supported local preview profiles explicitly in compatibility;
  unknown catalog/profile versions fail closed. A local preview declaration
  must not be reported as support for an unverified published or film profile.
  Preserve editable source and dependencies with the package; a rendered
  screenshot is not the component.
- **PACKFMT-13:** A candidate records actual validation outcomes as passing,
  failing, blocked, or not run, with inspected input hashes and evidence scope.
  Missing fidelity evidence stays marked missing. Main checks the package,
  build, and runtime safety before making it ready. Edits invalidate affected
  results. Main records validation outcomes; the model does not supply them.
- **PACKFMT-14:** Store standalone working state under the app's user-data
  Pack workspace root and ready versions under a separate local Pack
  library root, neither beneath nor dependent on a Demo project. Main maps
  case-sensitive Pack/version IDs to safe storage keys; renderer/model strings
  cannot select arbitrary filesystem paths. A workspace retains its saved
  brief, selected Pack-owned evidence receipts, candidate packages, edits, and
  findings. It never persists live Send consent, credentials, or a resumable
  browser action queue. A library record contains the exact Pack ID, semantic
  version, package content hash, and inspected validation hashes, outside the
  package directory. For v1, compute the
  package hash as SHA-256 of the UTF-8 bytes of
  `JSON.stringify([1, manifestSha256, fileTuples])`, where `manifestSha256`
  hashes the exact manifest bytes and each tuple is
  `[packageRelativePath, byteCount, sha256]`. Sort tuples by the canonical,
  case-sensitive package path in ordinal order. Exclude the library record.
  Stage and verify all bytes before writing the ready record under a
  main-owned write lock. An interrupted install cannot expose a ready
  entry. Reject an existing same-version/different-hash entry; never overwrite
  it. Demo selection resolves this record by exact IDs/hash,
  without copying references or silently upgrading a pin.

<a id="icon-only-collection-extension-proposed"></a>

### Icon-only collection extension

The prototype covers creation, full-library intake from the shared page,
automatic save and reopen, asset validation, and exact-version reuse.
Direct reuse in Demo documents (PACKFMT-19) remains Proposed.

The v1 candidate and manifest schemas in `src/shared/packs.ts` require a
component, and the candidate requires an authorable file.
The v1 validator also requires a component build and all seven
component checks. Asset/file roles already represent originals, transformed
icons, and their evidence links. The icon-only extension reuses those records
without relaxing component validation. See
[PACK-43](./product-packs.md#pack-43--standalone-icon-only-collections)
and [ADR 0021](../architecture/decisions/0021-icon-only-pack-collections.md).

The current icon path caps selected assets and receipts at 128 and package
file and check-path lists at 512. The 1,466-SVG case needs 2,932 files for
originals and derivatives alone. The current browser receipt layout exceeds
the manifest parser's 32,768-node
limit. Increasing just the asset limit cannot make this collection fit.

- **PACKFMT-15 — Explicit format branch:** Introduce a strict candidate and
  manifest branch with `schemaVersion: 2` and `kind: "icon-collection"`.
  Existing component candidates and manifests retain version `1`, their
  required source/components, and their component validation/runtime rules.
  Dispatch by format version and kind before materialization or execution.
  Unknown versions/kinds fail closed. Do not silently relax v1 minimums or
  rewrite existing artifacts. This slice adds no v2 component
  format or automatic migration.
- **PACKFMT-16 — Reuse asset records:** The icon candidate has empty
  `components` and authorable `files` lists, and one or more
  `selectedAssetIds` linked to selected evidence. The materialized manifest
  has empty `components`, at least one asset, and a non-empty hashed file
  inventory. Reuse `{assetId, filePath, evidenceId}` and the existing file
  and reference records. Main validates each selected asset against its
  download receipt. Record the source site and sanitized page URL. The Pack
  can use the asset as soon as download and safety checks succeed. Optional
  SDK assistance uses the same strict candidate contract. Local asset
  selection does not need a model call. Main supplies the raw icon bytes.
  Retain originals and deterministic SVG derivatives using the existing
  `icon-original` and `icon-transformed` roles. An asset's evidence link
  resolves its original; its file link resolves the packaged icon. Verify
  the transform from those exact bytes. Source/build code, component-only
  files, controls, fixtures, and generated wrappers are forbidden.
  Support 1,466 selected icons with one receipt per icon in one collection.
  Align icon-only count limits across workspace intake and reopen, selection,
  candidate asset/evidence IDs, manifest assets and receipts, file inventory,
  and validation evidence paths. Budget source records and diagnostics
  separately from icons. Reuse the source record across acquisition batches.
- **PACKFMT-17 — Asset boundary and provenance:** Main materializes actual
  selected source bytes and their evidence files under strict path,
  file-count, byte, hash, and ownership checks. Bind each icon to its
  original hash and record its source as in PACKFMT-16.
  A browser screenshot or synthetic fixture cannot stand in for original
  icon bytes. Extend receipt provenance where required for source-file
  intake, preserving existing browser receipt meaning rather than
  inventing a captured product build. Reject unsafe SVG,
  external loads, unsupported formats, and failed decodes before display.
  For icon collection builds, omit SVGs with active or external content
  and record the named failures under the
  [PACK-43 amendment](./product-packs.md#unsafe-svg-and-retry).
  Render supported icons as inert images through app-owned bounded handles,
  never by injecting SVG into the trusted DOM. The branch has asset-format
  compatibility, not a React/control runtime, component build result, or
  fullscreen render profiles. It starts no generated-code helper and grants
  no network, filesystem, or dependency-install authority to Pack content.
  Define finite icon-only limits for individual and aggregate bytes
  (including originals, derivatives, and check files), metadata
  and manifest bytes, parser nodes and depth, decode dimensions and pixels,
  and concurrent work. Enforce them during acquisition, save, and reopen,
  not after buffering a collection. A count within budget does not waive
  byte, parser, or decode limits. Keep v1 limits and safe parsing rules.
- **PACKFMT-18 — Kind-specific validation:** Require actual schema/inventory,
  asset-safety, source-evidence, and deterministic icon-identity
  results. Retain passing/failing/blocked/not-run outcomes and freshness.
  Derive applicability from the strict branch: component build, controls,
  screen style/image-diff checks, and generated-code isolation are not
  applicable to this code-free collection. Record their applicability and
  reason separately from passing results; author/model flags cannot waive
  checks. Bind collection results to the inspected asset inventory,
  originals, source evidence, transform version, and asset-verifier
  compatibility. Do not manufacture source/control/runtime hashes.
  Main makes the collection ready when the non-empty packaged inventory
  passes the applicable checks on current inputs. Named failures for
  omitted unsafe SVGs stay in the Pack's check report. Reuse PACKFMT-14's
  staged, immutable library save. Write the ready record last.
  Verify the closed inventory and each listed file's bytes and hash at
  installation and offline reopen; reject missing, extra, or altered files.
  Read files in bounded batches. Return paged metadata and requested inert
  previews instead of sending every file's bytes to the renderer.
  Compute the v2 package hash with the PACKFMT-14 tuple algorithm, using `2`
  as the leading format value; retain `1` and existing hashes for v1.
  Component Packs retain their runtime safety checks.
- **PACKFMT-19 — Direct asset reuse (Proposed):** Add a logical
  `PackAssetRef` of `{packId, packVersion, assetId}`, distinct from
  `PackComponentRef`. The consuming project's exact lock also records the
  ready package hash and asset-format compatibility. Bind it to an
  authored icon/image position without requiring or inventing a component.
  A versioned cue/edition extension carries asset bindings; do not write an
  unsupported field into an old document that would strip it on reopen.
  Preserve old project schemas and component references; any document
  upgrade is explicit and preserves its story, actions, and references.
  Selection and project serialization remain separate from library creation.
  Main resolves the exact ready package and declared asset bytes.
  Altered, missing, or incompatible content blocks the affected use.
  No latest-version fallback, copied project reference, model-send grant,
  or dependency download is implied. Revalidate each claimed consuming
  preview/export profile before reporting support.

### Icon Pack capacity (Proposed)

Allow up to **32,000 icons per Icon Pack**. This fits the roughly 21,800
distinct Fluent UI System Icons in either [official download source](./sandboxed-pack-agent-tools.md#download-based-icon-sources)
and leaves room for growth. Count selected icons after variant selection,
including icons already in the draft. The 43,440 SVG files in the repository
ZIP include duplicate copies and do not set the Pack's icon count.

Apply the same icon count limit to intake, draft save and reopen, build,
validation, library installation, and Pack Exchange. Allow up to 64,100
listed files for the originals, SVG derivatives, and check files. Allow a
manifest of up to 64 MiB and 4 million parsed nodes. Keep the 32 MiB
per-file and 256 MiB total listed-byte limits. All limits apply
independently. Keep the 65,536-entry Exchange envelope limit and the
Component Pack limits unchanged. Keep the icon-only schema version and
content hash rules unchanged. Packs that exceed an older reader's limits
require a reader that supports the new capacity.

## Contracts and boundaries

- Pack Creator builds and saves Packs. The library owns immutable ready
  versions. The compiler owns exact Demo locks. Runtime
  controls follow
  [Playback and stage mode](./playback-and-stage-mode.md#published-demo-control-contract-proposed).
- Pack-owned references remain separate from project-owned references.
  [PACK-41](./product-packs.md#pack-41--reference-to-reviewed-selected-evidence)
  defines Pack capture review, redaction, evidence selection, and refresh.
- A web reference capture can come from any host and any port, including
  `localhost` and private network addresses, so an author can record a local
  server app. Its URL must use HTTP or HTTPS, and it must not contain a user
  name or password. This is the same scheme and credential rule that
  navigation in the reference browser uses.
  The receipt uses source ID `public-web`. Legacy and non-Component reference
  receipts use the product-build value `"Web reference capture"`. Earlier
  receipts keep source ID `bing-public-web`. Format 3 Component capture
  receipts use their group's recorded build identity, not that constant.
- The package contract refines
  [ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).
  Demo publishing and delivery permissions remain in
  [Render and delivery](./render-and-delivery.md).
- The standalone local v1 approval covers PACKFMT-1 through PACKFMT-4,
  PACKFMT-6, PACKFMT-8, PACKFMT-13 and PACKFMT-14, alongside the already
  accepted PACKFMT-11/12 and ADR 0017. It unblocks shared validators,
  candidate save and reopen, and immutable library installation.
  The earlier approval covers standalone local behavior,
  including where these requirements also mention later consumers.
  Demo pins, including asset bindings, the production recipe/lock, published
  runtime controls, and Demo Preview feedback remain Proposed.
  [Pack Exchange](#pack-exchange-accepted) has separate approval.
  M1 continues to preserve `PackComponentRef` without resolving or editing it.

## Failure and recovery

Failed validation leaves the last ready version and Demo pins unchanged.
An interrupted build creates no ready entry. A failed pin update retains the
last valid edition and names the incompatible component, control, or fixture.

For Pack Exchange, a rejected or stopped import leaves no new library entry.
A failed ZIP export leaves no partial final archive. If a GitHub response is
lost, check the exact destination and bytes before reporting success or
offering a retry. If repository creation succeeded but the Pack commit did
not, show the repository and report that the Pack was not published. Do not
delete the repository or retry a write without approval.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A complete Pack artifact validates and resolves in two editions with different fixture values. | Emit a fixture Pack, validate every listed record/file, and compile both exact pins. Inspect state and asset hashes. | Planned |
| Missing fields, unknown versions, unsafe local paths, broken links/targets, altered files, and stale acceptance are rejected. | Mutate each real emitted artifact in turn; assert the named failure, no outside-file read and unchanged installed version. | Planned |
| A breaking control/state/target change requires a major version. | Contract comparison with the prior version, including a semantic transition change with unchanged field names. | Planned |
| Intake and isolated preview perform no product-service call, credential access, or dependency installation. | Verify intake does not execute source. Run adversarial generated-code fixtures in the isolated helper and assert denied external effects and no dependency installation. | Planned |
| ZIP and Git restore exact accepted Pack versions. | Export and import both Pack kinds in a fresh profile. Compare the manifest, every listed file, and the content hash. Repeat an import, then import different bytes with the same ID and version. Verify one entry, no overwrite, and the correct result for each. Restore an older version alongside a newer one. | Planned |
| Intake rejects unsafe or altered content before installation. | Exercise invalid paths, links, duplicate and case-colliding entries, extra files, scripts outside the Pack format, bad hashes, incompatible schemas, and transfer limits at and above each ceiling. Interrupt intake. Verify no execution, outside write, or new ready entry. | Planned |
| Publishing needs separate approval and adds one immutable version folder. | Use a controlled GitHub repository. Verify that new repositories default to private. Cancel before the write and verify no repository, branch, or commit is created. Publish two Packs to the shared layout and verify one commit per publish and no GitHub Release. Repeat with identical bytes, conflicting bytes, a changed branch, and a protected branch. Check the public confirmation and verify no automatic retries or overwrites. Restore from the exact published commit. | Planned |
| The GitHub token stays in memory and out of files, URLs, and logs. | Publish and import through a controlled host with a test token. Inspect the remote URL, Git configuration, temporary repository, app files, and logs after success and failure. Check that the selected token goes to the authorized host and nowhere else. | Planned |
| Publishing with a non-active account leaves the active `gh` account unchanged. | Sign in with two test accounts on one host. Leave the first account active and select the second for a publish. Verify that the approval names the second account, the push uses that account, and the first account is still active afterward. | Planned |
| No local Git hooks run during publish or import. | Configure fixture hooks that record when they run. Publish and import through the temporary repository. Verify that both operations finish without creating a hook record. | Planned |
| A moved branch tip blocks the push. | After approval, move the remote branch forward, then repeat with the branch moved back to an ancestor. Verify both pushes fail, leave the remote tip unchanged, and require fresh approval. | Planned |
| Exchange handles the full Azure and Fluent collections without loading the gallery. | Round-trip all three accepted icon Packs and the finished Component Pack with their full bundled inventory. Test each Component Pack limit at its maximum and one over. Check progress details and bounded Main-to-view data. On a fresh profile, the Component Pack names missing pins; import the exact icon Packs and retry offline. | Planned |
| An explicit upgrade invalidates dependent compilation/gates without replacing old published artifacts. | Change one pin, inspect its dependency set, reject incompatibility, then accept a compatible version. | Planned |
| Structured creation saves an editable canonical Pack candidate without a Demo project. | With an offline injected SDK response, emit the strict response, materialize receipt-owned assets, serialize safe YAML, validate all listed files/IDs/hashes, close and reopen locally, then change a fixture/control/source file and revalidate. Reject extra fields, unsupported source/imports, invented receipts, unsafe paths, and stale acceptance. | Planned; offline implementation validation, not native/model/Azure acceptance |
| Generated Pack code runs only inside the verified preview boundary. | Run the packaged native acceptance tests in ADR 0017, including adversarial code, denial of network and host access, display ownership, bounded bridge and transport, stale bindings, and process-tree cleanup. | Planned |
| Format 3 preserves capture group metadata without capture payloads. | Build and import a package with reviewed groups. Inspect the package for receipt links and the absence of local paths, capture payloads, resource payloads, and private URL details. Remove a receipt, link one to a different group, or change its review state or build identity. Replace a Format 3 receipt's build identity with `"Web reference capture"`. Verify rejection in each case. Verify that legacy and non-Component reference receipts retain the constant. Change the local bytes before a build and verify that the receipt fails. | Planned |
| Interrupted builds preserve the last ready version. | Interrupt writes before the ready record or alter a same-version file. Preserve the prior version and its Demo pins. | Planned |
| An icon-only artifact uses existing asset records with no components or authorable files. | Download icons and build and preview the Pack. Reopen it and compare each asset's site, page URL, original, and derivative. Use the exact ready version in a demo. Reject empty collections, fake receipts, forbidden code files, unknown kinds or versions, and invalid transforms. | Planned |
| Icon builds enforce applicable checks and preserve component safety. | Fail each icon safety or integrity check and alter an input hash. The new version stays unavailable and the last ready version remains usable. Apply the existing v1 path and hash checks to component Packs. | Planned |
| Large icon collections keep strict limits and exact-version integrity. | Run the PACK-43 full-inventory fixture through the real writers and readers. Exercise each icon budget at its limit and one over. Mutate originals, derivatives, and receipt links; add an unlisted file. Require rejection before display or acceptance. Interrupt draft save and library installation before publication; reopen the last good revision and verify no new accepted record or overwrite. Check that the renderer receives pages and bounded previews, not the package bytes. | Planned |
| The raised limits hold across save, build, reopen, and exchange. | Build a 32,000-icon SVG fixture with originals, derivatives, and receipts within the byte limits. Save and reopen the Pack, then exchange it and compare its inventory and content hash. Try adding a 32,001st icon to the existing draft; expect rejection without truncation or draft changes. Exercise the listed-file, manifest byte and node, and package byte caps separately. | Planned |
| Exact icon pins work across projects without a component reference. | Resolve one accepted asset in two projects/editions and each claimed output; preserve exact bytes on reopen. Reject stale, missing, altered, or incompatible pins. Verify old documents remain unchanged and unsupported readers reject the versioned extension without dropping bindings. | Planned |

## Rollout and compatibility

M2 first delivers the reviewed local format and library. Pack Exchange follows
M2; it is not required to reuse a local Pack. Unknown format/runtime versions
fail closed without rewriting their bytes. The exchange envelope does not
migrate or change a stored Pack. The author approves each remote write.
Local icon collection reopen requires version-aware
readers, asset validation, and inert previews. Direct project reuse remains
a separate proposal in PACKFMT-19. Keep existing valid small icon
collections readable. Readers that cannot handle a larger inventory reject
it without truncation or rewriting. Existing v1 component Packs remain v1.

## Open questions and decisions

1. **Resolved — 2026-11-16, Ahmed Sabbour:** Approved
   "Option 1: full standalone local v1 scope (Recommended)" for
   PACKFMT-1–4, 6, 8, 13 and 14. See the standalone local approval boundary
   in [Contracts and boundaries](#contracts-and-boundaries).
   PACKFMT-11/12 and ADR 0017 remain Accepted.
   [Product Packs question 7](./product-packs.md#open-questions-and-decisions)
   remains open for source discovery.
2. Lead and Quality: set fidelity thresholds for the relevant acceptance
   checks.
3. **Superseded.** See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).
4. **Resolved — 2026-11-19, Ahmed Sabbour:** Selected
   "Approve the local icon-Pack design (Recommended)" for
   [PACKFMT-15–18](#icon-only-collection-extension) and the corresponding
   local scope of PACK-43 and ADR 0021. PACKFMT-19 remains Proposed.
   Site approval and model Send remain separate author decisions. The access
   path and resource budgets remain open in
   [Product Packs questions 10 and 11](./product-packs.md#open-questions-and-decisions).
