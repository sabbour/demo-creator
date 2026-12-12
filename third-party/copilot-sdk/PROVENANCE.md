# Vendored `@microsoft/copilot-sdk` Provenance

- **Repository:** `https://github.com/microsoft/copilot-sdk`
- **Tag:** `v2.0.11`
- **Commit SHA:** `fb287b4e21c276b3f44d5d6901538d323cd8a4cc`
- **Subdirectory:** `nodejs`
- **Upstream `package.json` version:** `0.0.0-dev` (kept unchanged from tag `v2.0.11`)
- **Bundled Copilot Runtime Version:** `1.0.124` (`cliVersion.ts`, pinned local build `1.0.124-3`)
- **License:** MIT (`LICENSE` in this directory)
- **Vendored Date:** `2026-12-11`

This vendored copy is used because the configured npm mirror did not publish
`@microsoft/copilot-sdk@2.0.11` and the public npm registry was unreachable.

## Temporary local runtime build input

Until `@microsoft/copilot-sdk@2.0.11` and `@microsoft/copilot-sdk-win32-x64`
are published on the npm mirror, `scripts/prepare-vendored-copilot-sdk.mjs`
requires the exact pinned local cache build
`%LOCALAPPDATA%\copilot-sdk\cli\1.0.124-3`, verifies SHA-256 checksums on
every build, stages the runtime into `dist/copilot-runtime/win32-x64` for
explicit `build.extraResources` packaging (`copilot-runtime/win32-x64`), and
populates `node_modules/@microsoft/copilot-sdk-win32-x64` for development runs.
Replace the `"file:third-party/copilot-sdk/nodejs"` dependency in
`package.json` with `"2.0.11"` once the mirror syncs the release.
