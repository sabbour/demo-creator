# ADR 0049: Migrate to Copilot SDK v2 and keep a separate runtime process

**Status:** Accepted.

## Context

Demo Creator uses `@github/copilot-sdk` 1.0.28. Its packaged Windows app
starts a Copilot runtime executable in a separate process. The 1.0.34
SDK has event types for tool calls inside a program but lacks the
session option to enable programmatic tool calling. The
[GitHub public preview](https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/)
requires SDK 2.0.11 or later. A spike used `@microsoft/copilot-sdk` 2.0.11
with bundled runtime 1.0.124 and called custom host tools.

The v2 SDK runs the runtime in the app process by default. Demo Creator
needs to retain control over runtime startup, exit, and restart without
restarting Electron Main. It also must preserve the existing permission
and custom model contracts on session creation and resume.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep SDK v1 and direct tool calls. | Preserves current packaging and behavior. Cannot test programmatic tool calling in the app. Updating to 1.0.34 adds event types but not the opt-in. |
| Use SDK v2 with the default in-process runtime. | Removes the app's subprocess startup path. An in-process runtime failure can affect Electron Main, and the app loses a separately managed runtime lifecycle. |
| Use SDK v2 with a spawned runtime. | Enables the preview while retaining independent runtime startup and shutdown. Requires resolving and packaging the v2 executable and testing both development and installed builds. |

## Decision

Pin `@microsoft/copilot-sdk` 2.0.11 and use
`RuntimeConnection.forSpawnedStdio()` to start its matching bundled
runtime in a subprocess. Keep Electron Main in charge of host tools and
permissions. Use the same process boundary in development and packaged
builds. Preserve the runtime working directory, filtered environment,
sign-in, lifecycle, and Stop behavior. Process separation aids recovery;
it does not replace the app's permission and tool checks.

Move session configuration to v2 in the existing SDK adapter:

| Configuration | v2 mapping |
| --- | --- |
| Host tools | Move tool definitions from `tools` to `tools.definitions`. Preserve tool handlers and hooks. |
| Approvals | Move the existing callback to `permissions.onRequest`. Preserve each mode's approval and denial behavior; do not broaden Autopilot permissions. |
| Custom models from #27 | Move the selected endpoint and model registration from `providers` and `models` to `inference.providers` and `inference.models`. Keep Copilot sign-in and the existing renderer settings and model picker. |
| Programmatic tool calling | Keep it off during migration. Lane 7 uses `tools.programmaticToolCalling.enabled: true` on session creation and cold resume when the experiment is on. |

Keep the #27 bring-your-own-key (BYOK) model binding and policy in Main.
Pass the same selected endpoint, deployment, and capabilities to the v2
session adapter. Preserve protected credentials, destination validation,
and visible fallback. Do not send an existing request to another provider
after a failure. The Foundry Decision-1 Browser driver still uses its
own connection.

## Consequences

- Replace the old package in `package.json` and `package-lock.json`.
  Update the Electron archive unpack rules (`asarUnpack`) and replace
  the hard-coded `@github/copilot-sdk-win32-x64` runtime path. Use the
  v2 package's actual platform package and executable layout. Test
  launch from `app.asar.unpacked`, not just from the development checkout.
- Before enabling Lane 7, exercise session creation and cold resume with
  the feature off. Verify Copilot sign-in, a selected #27 endpoint and
  model, approval and denial in manual mode and Autopilot, tool results
  and hooks, cancellation, and recovery after runtime exit. Repeat the
  launch and session checks in a packaged Windows build. Check that the
  installed runtime stays out of Electron Main and that no stale child
  process remains after shutdown.
- The repository has no `.npmrc` override. The effective npm mirror
  reported `2.0.8-preview.2` as latest and did not resolve `2.0.11`.
  The public registry was not reachable from this environment. While the
  mirror lacks `2.0.11`, Demo Creator vendors the `nodejs` package from
  `https://github.com/microsoft/copilot-sdk` tag `v2.0.11` (commit
  `fb287b4e21c276b3f44d5d6901538d323cd8a4cc`) under
  `third-party/copilot-sdk/nodejs` with its upstream MIT license (keeping
  upstream `package.json` `"version": "0.0.0-dev"` from tag `v2.0.11`) and
  stages, for local `package:win`, the pinned `1.0.124-3` Windows runtime from
  `%LOCALAPPDATA%\copilot-sdk\cli\1.0.124-3` (SHA-256 verified on every
  local build) into `dist/copilot-runtime/win32-x64` via explicit
  `build.extraResources` (`copilot-runtime/win32-x64`). Replace the
  `file:third-party/copilot-sdk/nodejs` dependency with `"2.0.11"` and
  lock its registry integrity values once the mirror syncs `2.0.11` and
  its platform packages. Do not use the older preview as a substitute.
- The separate Windows x64 release package omits the Copilot runtime and
  both Windows ML payloads (x64 and Arm64). The setup entry uses Electron's
  bundled Node runtime and Windows `tar.exe`; it does not require an installed
  Node, npm, Python, or a change to Windows script policy. It restores only
  the six pinned Copilot files to `resources\copilot-runtime\win32-x64` and
  the x64 `Microsoft.Windows.AI.MachineLearning.dll` to the Foundry SDK's
  unpacked `prebuilds\win32-x64` directory. Local `package:win` keeps its
  bundled layout, including the Foundry dependencies described in
  [ADR 0012](./0012-local-composer-dictation.md). This layout does not
  change [ADR 0014's distribution checks](./0014-authenticated-reference-capture.md#gates-outside-this-decision).
- If rollout fails, turn off programmatic calling first. If v2 itself
  fails, restore the previous SDK, adapter, and packing rules together.
  Leave saved drafts unchanged; if an older runtime cannot resume a v2
  session, open a fresh session on the saved draft.

## Related decisions

- [Component Pack build efficiency specification](../../specs/component-pack-build-efficiency.md#7-programmatic-tool-calling)
- [ADR 0010: Electron and Copilot SDK](./0010-m1-electron-and-copilot-sdk.md)
- [ADR 0047: Add custom models to Copilot sessions](./0047-add-custom-models-to-copilot-sessions.md)
- [ADR 0048: Use a decision model inside the Pack Browser tool](./0048-use-decision-model-in-pack-browser-tool.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
