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

This specification is for Pack Creator, pipeline, and runtime contributors.
It defines the missing Pack format and Demo compatibility prerequisite in
[M2](./milestone-roadmap.md#m2--capture-packs-and-preview).
[Product Packs](./product-packs.md#pack-creator-workflow-proposed) owns creation
and author review. This document owns the serialized artifact, validation,
version compatibility, and later exchange rules. No implementation or
validation evidence is claimed for the approved and accepted scope.

## Problem and goals

A saved Demo already retains `PackComponentRef` fields, but the current app
does not resolve them. A reusable Pack needs a complete, inspectable contract
so a component works in another edition without copied source, hidden
scenario defaults, or a silently substituted version.

Goals:

1. Resolve an exact accepted Pack version and compatible component.
   The proposed Demo asset bindings also resolve individual icon assets.
2. Validate required content before preview or compilation executes it.
3. Keep reference evidence, rights, fidelity, and author acceptance traceable.
4. Use the same contract for the local library and later ZIP/Git exchange.

## Non-goals

- No remote registry, general plugin system, automatic dependency installation,
  source-code execution during intake, or team synchronization service.
- No automatic import of an entire hand-built demo or its browser profile.
- No M1 schema migration, Pack UI, or enabled exchange/publish action.
- No license grant or assurance of third-party support.

## Intended behavior and requirements

Requirement IDs use the prefix `PACKFMT`. Field and file names below describe
intended behavior, not an implemented schema.

### Package and manifest

- **PACKFMT-1:** Use a local directory with `manifest.yaml` and only the files
  listed in that manifest. Parse plain YAML data with the existing safe
  parsing constraints: no aliases, custom executable tags, duplicate keys,
  or unsupported schema versions. `schemaVersion` is integer `1` for this
  component format, independent of the existing Demo schema. The icon-only
  extension below uses format version `2`.
- **PACKFMT-2:** A component manifest requires the following logical records.
  Lists cannot be empty unless explicitly stated. PACKFMT-15–18 define the
  separate icon-only branch.

  | Record | Required content |
  | --- | --- |
  | Identity | Stable case-sensitive `packId`, semantic `version`, non-empty name, product identity, captured product build, and Pack format version. |
  | Compatibility | Runtime control API version, supported render-profile constraints, viewport/UI-scale combinations, and themes. Exact runtime compatibility must be checked, not inferred from the Pack version alone. |
  | Components | Unique stable `componentId`, entry asset, declared fixture/state schemas and initial state, control definitions, stable targets, shell/token/theme/layout dependencies, and supported states. |
  | Controls | Unique component-scoped `controlId`, stable target, supported operation and payload schema, state preconditions, transition definition, visible result, and semantic tags used by gates. |
  | Files | Package-relative path, MIME/role, byte count, and SHA-256 for each component bundle, token/theme/layout file, font, icon original/transformed asset, capture, test artifact, and license. |
  | References | Pack-scoped ID, selected immutable evidence hash, sanitized source locator, capture/retrieval time, product build, viewport, DPR and scale when applicable, redaction/review state, and rights/provenance. No cookies, tokens, or private raw browser data. |
  | Validation | Test definition/version and inspected component/control/reference/profile input hashes, deterministic results and evidence paths, fidelity thresholds, and DEC-7 record when present. |
  | Rights and source | License path, supported-use restrictions, source file/revision hashes for adapted content, and attribution. Missing or unresolved required rights block acceptance. |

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

### Exact pins and compatibility

- **PACKFMT-5:** The existing Demo link remains
  `{packId, packVersion, componentId}`. The later production lock also records
  the accepted package content hash and runtime/profile compatibility.
  Resolve the exact version and component in the accepted local library.
  Missing, draft, rejected, altered, or incompatible content blocks compile
  with the affected ID and reason. Do not use a semver range, latest version,
  alias, or automatic download as a substitute.
- **PACKFMT-6:** Freeze accepted versions. Changed bytes under the same version
  fail integrity validation. A removed/renamed component, target or control,
  a narrowed fixture/payload schema, or changed transition semantics requires
  a major version. Additive compatible controls/components use a minor
  version; compatible fidelity/asset fixes use a patch version. Every new
  version needs current validation and author acceptance. A newly accepted
  version must be newer than the latest accepted version for that Pack. Reject
  lower versions; for example, reject `1.0.1` after `2.0.0`.
- **PACKFMT-7:** Updating a pin is an explicit author change. Show the version,
  content, control/schema, and fidelity differences. Revalidate component
  mappings, edition fixtures, compiled actions, gate results, and output
  compatibility. Keep the previous pin and artifacts until the new version
  is accepted; never modify a published edition in place.

### Local library and later Pack Exchange

- **PACKFMT-8:** Pack Creator's working candidates stay separate from immutable
  accepted library entries. The library can be used without Git or a remote
  registry. A Demo links a library entry without copying Pack references into
  project references. Selecting a Pack does not authorize sending its
  contents to a model. Store the local author's acceptance and exact package
  content hash in a main-owned library record outside the immutable package
  payload. This avoids a package that must contain its own final hash.
  The package hash covers the manifest and all listed immutable files;
  validation evidence records its inspected inputs, not a self-referential
  result-file hash. Acceptance or freshness changes never rewrite that
  accepted version's bytes.
- **PACKFMT-9:** In the follow-on Pack Exchange milestone, ZIP export contains
  the same manifest and listed files. ZIP intake rejects absolute/escaping
  paths, duplicate or case-colliding Windows paths, links/reparse targets,
  undeclared files, bad hashes, unsupported schemas, and configured archive
  size/count/expansion limits before retaining a candidate. It never writes
  outside its app-owned intake directory or overwrites an installed version.
- **PACKFMT-10:** Git import selects a repository and exact revision under
  explicit author approval. Read only the Pack subtree and validate it through
  the same intake path; do not execute hooks, builds, package installers,
  submodules, or repository scripts. Git export/publishing requires an
  explicit destination and separate per-action approval. Import/export
  provenance is not proof of license permission or fidelity acceptance.
  Imported validation or foreign acceptance claims are evidence to review,
  not automatic local trust.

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
  Main resolves receipt IDs, copies reviewed assets, computes each immutable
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
  Missing fidelity thresholds, native capture, required rights, or runtime
  evidence cannot be recorded as passing. Such a schema-valid draft may be
  saved/reopened in the workspace, but cannot enter the accepted library.
  A candidate edit advances its revision/content hash and invalidates affected
  results and acceptance. Main-owned review/acceptance records are outside the
  immutable payload; the LLM response cannot supply them.
- **PACKFMT-14:** Store standalone working state under the app's user-data
  Pack workspace root and accepted versions under a separate local Pack
  library root, neither beneath nor dependent on a Demo project. Main maps
  case-sensitive Pack/version IDs to safe storage keys; renderer/model strings
  cannot select arbitrary filesystem paths. A workspace retains its saved
  brief, selected Pack-owned evidence receipts, candidate packages, edits, and
  findings. It never persists live Send consent, credentials, or a resumable
  browser action queue. An accepted library record contains the exact Pack ID,
  semantic version, package content hash, local author acceptance and inspected
  validation hashes, outside the package directory. For v1, compute the
  package hash as SHA-256 of the UTF-8 bytes of
  `JSON.stringify([1, manifestSha256, fileTuples])`, where `manifestSha256`
  hashes the exact manifest bytes and each tuple is
  `[packageRelativePath, byteCount, sha256]`. Sort tuples by the canonical,
  case-sensitive package path in ordinal order. Exclude the library record.
  Stage and verify all bytes before publishing the accepted record under a
  main-owned write lock. An interrupted install cannot expose an accepted
  entry. Reject an existing same-version/different-hash entry; never overwrite
  it. Reopening a
  draft, reviewing a component, and installing an accepted version are distinct
  operations. Later Demo selection resolves this record by exact IDs/hash,
  without copying references or silently upgrading a pin.

<a id="icon-only-collection-extension-proposed"></a>

### Icon-only collection extension

The approved local scope covers creation, draft save and reopen, full-library
intake from the shared page, asset validation, and exact-version library
acceptance. Direct reuse in Demo documents (PACKFMT-19) remains Proposed.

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
originals and derivatives alone, or 4,401 listed files in the current layout
with separate icon licenses, Pack license, and check files. Its current
reviewed browser receipts alone exceed the manifest parser's 32,768-node
limit. Increasing just the asset limit cannot make this collection fit.

- **PACKFMT-15 — Explicit format branch:** Introduce a strict candidate and
  manifest branch with `schemaVersion: 2` and `kind: "icon-collection"`.
  Existing component candidates and manifests retain version `1`, their
  required source/components, and their unchanged validation/runtime rules.
  Dispatch by format version and kind before materialization or execution.
  Unknown versions/kinds fail closed. Do not silently relax v1 minimums or
  rewrite existing accepted artifacts. This slice adds no v2 component
  format or automatic migration.
- **PACKFMT-16 — Reuse asset records:** The icon candidate has empty
  `components` and authorable `files` lists, and one or more
  `selectedAssetIds` linked to selected evidence. The materialized manifest
  has empty `components`, at least one asset, and a non-empty hashed file
  inventory. Reuse `{assetId, filePath, evidenceId}` and the existing file,
  rights, and reference records rather than adding an icon catalog or fake
  source entries. Main validates each selected asset against its reviewed
  receipt and `pack-asset` permission. Optional SDK assistance uses the same
  strict candidate contract; local asset selection can construct it without
  a model call. Model output supplies neither raw icon bytes nor acceptance.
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
  selected source bytes and their license/evidence files under strict
  path, file-count, byte, hash, and ownership checks. Record each icon's
  source identity, actual origin and revision evidence, and original hash.
  A browser screenshot or synthetic fixture cannot stand in for original
  icon bytes. Extend receipt provenance where required for source-file
  intake, preserving existing browser receipt meaning rather than
  inventing a captured product build. Reject unsafe SVG,
  external loads, unsupported formats, and failed decodes before display.
  Render supported icons as inert images through app-owned bounded handles,
  never by injecting SVG into the trusted DOM. The branch has asset-format
  compatibility, not a React/control runtime, component build result, or
  fullscreen render profiles. It starts no generated-code helper and grants
  no network, filesystem, or dependency-install authority to Pack content.
  Define finite icon-only limits for individual and aggregate bytes
  (including originals, derivatives, licenses, and check files), metadata
  and manifest bytes, parser nodes and depth, decode dimensions and pixels,
  and concurrent work. Enforce them during acquisition, save, and reopen,
  not after buffering a collection. A count within budget does not waive
  byte, parser, or decode limits. Keep v1 limits and safe parsing rules.
  Each reviewed receipt links its original and the exact hashed license file
  and retains its attribution, permitted uses, and restrictions. A license
  link must reflect verified terms for that source and icon, not assumed
  terms for a similarly named library. Receipts with verified common terms
  can link to one license file. Keep the explicit review bound to the exact
  group membership, original hashes, and license and rights data. Reuse the
  reviewed license files for Pack-level evidence rather than repeating the
  license text per icon. Pack-level allowed uses cannot exceed any included
  icon's reviewed permission.
- **PACKFMT-18 — Kind-specific validation:** Require actual schema/inventory,
  asset-safety, source-evidence, rights, and deterministic icon-identity
  results. Retain passing/failing/blocked/not-run outcomes and freshness.
  Derive applicability from the strict branch: component build, controls,
  screen style/image-diff checks, and generated-code isolation are not
  applicable to this code-free collection. Record their applicability and
  reason separately from passing results; author/model flags cannot waive
  checks. Bind collection results to the inspected asset inventory,
  originals, evidence/rights records, transform version, and asset-verifier
  compatibility. Do not manufacture source/control/runtime hashes.
  A collection manifest remains `draft` while required results are
  incomplete; `validated-candidate` requires all applicable results to pass
  on current inputs. Exact author acceptance remains a separate library
  operation. Main stages draft files separately from metadata and publishes
  the new draft revision after verification. Reuse PACKFMT-14's staged,
  immutable library installation and publish its acceptance record last.
  Verify the closed inventory and each listed file's bytes and hash at
  installation and offline reopen; reject missing, extra, or altered files.
  Read files in bounded batches. Return paged metadata and requested inert
  previews instead of sending every file's bytes to the renderer.
  Compute the v2 package hash with the PACKFMT-14 tuple algorithm, using `2`
  as the leading format value; retain `1` and existing hashes for v1.
  Runtime acceptance for component Packs remains unchanged.
- **PACKFMT-19 — Direct asset reuse (Proposed):** Add a logical
  `PackAssetRef` of `{packId, packVersion, assetId}`, distinct from
  `PackComponentRef`. The consuming project's exact lock also records the
  accepted package hash and asset-format compatibility. Bind it to an
  authored icon/image position without requiring or inventing a component.
  A versioned cue/edition extension carries asset bindings; do not write an
  unsupported field into an old document that would strip it on reopen.
  Preserve old project schemas and component references; any document
  upgrade is explicit and preserves its story, actions, and references.
  Selection and project serialization remain separate from library creation.
  Main resolves only the exact accepted package and declared asset bytes;
  altered, missing, draft, or incompatible content blocks the affected use.
  No latest-version fallback, copied project reference, model-send grant,
  or dependency download is implied. Revalidate each claimed consuming
  preview/export profile before reporting support.

## Contracts and boundaries

- Pack Creator owns candidates and hash-bound acceptance. The library owns
  immutable accepted versions. The compiler owns exact Demo locks. Runtime
  controls follow
  [Playback and stage mode](./playback-and-stage-mode.md#published-demo-control-contract-proposed).
- Pack-owned references remain separate from project-owned references. Supply,
  redaction, rights, and refresh use the
  [production reference workflow](./demo-authoring-pipeline.md#references-in-demo-production-proposed).
- A web reference capture can come from any host and any port, including
  `localhost` and private network addresses, so an author can record a local
  server app. Its URL must use HTTP or HTTPS, and it must not contain a user
  name or password. This is the same scheme and credential rule that
  navigation in the reference browser uses.
  The receipt uses source ID `public-web` and the product-build value
  "Web reference capture". Receipts saved earlier
  keep source ID `bing-public-web`.
- The package contract refines
  [ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).
  Publishing/delivery permissions remain in
  [Render and delivery](./render-and-delivery.md).
- The standalone local v1 approval covers PACKFMT-1 through PACKFMT-4,
  PACKFMT-6, PACKFMT-8, PACKFMT-13 and PACKFMT-14, alongside the already
  accepted PACKFMT-11/12 and ADR 0017. It unblocks shared validators,
  candidate save and reopen, immutable library installation, and exact-version
  acceptance records. Approval covers standalone local behavior only,
  including where these requirements also mention later consumers.
  Demo pins, including asset bindings, the production recipe/lock, published
  runtime controls, Demo Preview feedback, and ZIP/Git exchange remain Proposed.
  M1 continues to preserve `PackComponentRef` without resolving or editing it.

## Failure and recovery

Failed validation retains diagnostics and leaves the existing library and
Demo pins unchanged. Intake never overwrites an accepted version. A stale
reference or test result requires current evidence and another acceptance.
Interrupted intake leaves no accepted entry. A failed pin update retains the
last valid edition and names the incompatible component/control/fixture.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A complete Pack artifact validates and resolves in two editions with different fixture values. | Emit a fixture Pack, validate every listed record/file, and compile both exact pins. Inspect state and asset hashes. | Planned |
| Missing fields, unknown versions, unsafe local paths, broken links/targets, altered files, and stale acceptance are rejected. | Mutate each real emitted artifact in turn; assert the named failure, no outside-file read and unchanged installed version. | Planned |
| A breaking control/state/target change requires a major version. | Contract comparison with the prior version, including a semantic transition change with unchanged field names. | Planned |
| Intake and isolated preview perform no product-service call, credential access, or dependency installation. | Verify intake does not execute source. Run adversarial generated-code fixtures in the isolated helper and assert denied external effects and no dependency installation. | Planned |
| ZIP/Git exchange preserves valid bytes and rejects unsafe paths, links, collisions, and over-limit content. | Exchange fixtures through the real intake path; compare accepted files and confirm no outside write or overwrite. | Planned for Pack Exchange |
| An explicit upgrade invalidates dependent compilation/gates without replacing old published artifacts. | Change one pin, inspect its dependency set, reject incompatibility, then accept a compatible version. | Planned |
| Structured creation saves an editable canonical Pack candidate without a Demo project. | With an offline injected SDK response, emit the strict response, materialize receipt-owned assets, serialize safe YAML, validate all listed files/IDs/hashes, close and reopen locally, then change a fixture/control/source file and revalidate. Reject extra fields, unsupported source/imports, invented receipts, unsafe paths, and stale acceptance. | Planned; offline implementation validation, not native/model/Azure acceptance |
| Generated Pack code runs only inside the verified preview boundary. | Run the packaged native acceptance tests in ADR 0017, including adversarial code, denial of network and host access, display ownership, bounded bridge and transport, stale bindings, and process-tree cleanup. | Planned |
| Incomplete evidence and interrupted library installation cannot become acceptance. | Seed blocked/not-run fidelity and rights results; assert draft save is allowed but install is denied. Interrupt writes before the accepted record, alter a same-version file, and supply an old hash-bound approval; assert no accepted entry/overwrite and preserved prior version. | Planned |
| An icon-only artifact uses existing asset records with no components or authorable files. | Materialize a generic selected icon set, round-trip strict candidate/manifest YAML and local storage, and verify original/derived bytes and receipts. Reject empty collections, fake receipts, forbidden code files, unknown kinds/versions, and invalid transforms. | Planned |
| Icon acceptance checks actual applicable results without weakening component gates. | Fail each icon check and alter an input hash; deny acceptance. Confirm component-only checks are not passing claims, asset safety is required, and no build/helper/model is dispatched for local packaging. Re-run v1 component validation and hash cases unchanged. | Planned |
| Large icon collections keep strict limits and exact-version integrity. | Run the PACK-43 full-inventory fixture through the real writers and readers. Exercise each icon budget at its limit and one over. Mutate originals, derivatives, license files and receipt links; add an unlisted file. Require rejection before display or acceptance. Interrupt draft save and library installation before publication; reopen the last good revision and verify no new accepted record or overwrite. Check that the renderer receives pages and bounded previews, not the package bytes. | Planned |
| Exact icon pins work across projects without a component reference. | Resolve one accepted asset in two projects/editions and each claimed output; preserve exact bytes on reopen. Reject stale, missing, altered, or incompatible pins. Verify old documents remain unchanged and unsupported readers reject the versioned extension without dropping bindings. | Planned |

## Rollout and compatibility

M2 first delivers the reviewed local format and library. Pack Exchange follows
M2; it is not required to reuse a local Pack. Unknown format/runtime versions
fail closed without rewriting their bytes. No migration or remote publishing
is authorized by this proposal.
Local icon collection acceptance and offline reopen require version-aware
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
   [Product Packs questions 7, 8 and 9](./product-packs.md#open-questions-and-decisions)
   remain open for source discovery, non-isolated library validation, and
   first-Pack rights evidence.
2. Lead and Quality: set fidelity thresholds and archive size/count/expansion
   limits before the relevant acceptance checks can pass.
3. Lead and Integrations: confirm redistribution and hosted-use rights for
   each starter Pack before its accepted release. A local-use license does
   not establish permission to share a hosted demo externally.
4. **Resolved — 2026-11-19, Ahmed Sabbour:** Selected
   "Approve the local icon-Pack design (Recommended)" for
   [PACKFMT-15–18](#icon-only-collection-extension) and the corresponding
   local scope of PACK-43 and ADR 0021. PACKFMT-19 remains Proposed.
   Source agreements, Pack rights, and permission to send assets to a model
   still require the author's separate decisions. The access path, resource
   budgets, and applicable terms remain open in
   [Product Packs questions 10–12](./product-packs.md#open-questions-and-decisions).
