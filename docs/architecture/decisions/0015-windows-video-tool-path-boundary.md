# ADR 0015: Validate Windows video-tool paths with a narrow native helper

**Status:** Proposed.

## Context

The author requested automatic FFmpeg detection, including the per-user
Microsoft WinGet Links alias, with manual override and retry without an app
restart. The existing main-owned video-tool store is the correct policy and
persistence owner. The missing boundary is Windows path inspection, not a
new setup service.

`src\main\video-tools-store.ts` currently derives a package root from
`process.env.LOCALAPPDATA` and uses Node `lstat`/`realpath`. These do not
provide a Windows Known Folder result or the full no-follow reparse
attribute/tag and held-handle contract required by
[SET-32–SET-34](../../specs/setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed).
The public dependencies in `package.json` provide no such helper.

The repository already has a Windows Node-API add-on in
`native\webview2-host`. Its binding links WebView2 and uses headers/libraries
from the browser spike. Its exports are browser-host operations, not safe
filesystem primitives. Current `scripts\build.mjs` and app packaging do not
build or stage a video-tool path helper. Reusing the browser's binary would
couple local decoder setup to that separate fixture boundary.

## Options considered

1. **Keep the current Node-only checks or reject every WinGet alias.**
   This adds no native build work, but cannot establish the requested
   Windows boundary. Using an environment root or ordinary link traversal
   weakens that boundary; refusing the supported alias omits the requested
   behavior.
2. **Add filesystem exports to the WebView2 host.**
   This reuses its Node-API wrapper but also brings its browser libraries,
   spike-owned build inputs and separate activation/package requirements
   into decoder setup. Those dependencies do not help inspect paths.
3. **Add one independent Windows-only Node-API helper.**
   This requires native build and package fixtures, but uses documented
   Windows APIs directly. It needs no new runtime package, shell command,
   generic foreign-function library or browser activation.

## Decision

Propose option 3. Add `native\video-tools-paths\src\addon.cc` and its
`binding.gyp`, using raw Node-API headers from the selected Electron build
and Windows SDK libraries (`shell32`, `ole32`, `bcrypt` and the normal
Windows file APIs). Do not depend on WebView2 or its spike inputs.

Expose only the small interface defined in the specification's
[Windows path helper contract](../../specs/setup-and-connections-wizard.md#windows-path-helper-proposed):
the current user's Local AppData path, bounded enumeration of the fixed
WinGet package directory, and a guard for a regular pair or the one allowed
WinGet alias. A guard owns non-inheritable handles until it is closed.
It supplies structural identities and bounded streaming hashes; it never
executes a decoder.

Use these documented Windows primitives:

- [`SHGetKnownFolderPath`](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shgetknownfolderpath)
  with `FOLDERID_LocalAppData`, `KF_FLAG_DONT_VERIFY` and the current process
  user (`hToken = NULL`). Do not use environment variables as root authority
  or pass `KF_FLAG_CREATE`. Free the result with `CoTaskMemFree`.
- [`CreateFileW`](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
  with `FILE_FLAG_OPEN_REPARSE_POINT`, plus
  `FILE_FLAG_BACKUP_SEMANTICS` for directories. Walk from the local drive
  root, hold validated ancestor handles, and deny shared write/delete access
  while the pair is guarded.
- [`GetFileInformationByHandleEx`](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfileinformationbyhandleex)
  with `FileAttributeTagInfo`, `FileStandardInfo` and `FileIdInfo`.
  Reject reparse attributes on every component except the recognized alias.
  Check normalized handle paths with
  [`GetFinalPathNameByHandleW`](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfinalpathnamebyhandlew).
- [`FSCTL_GET_REPARSE_POINT`](https://learn.microsoft.com/en-us/windows/win32/api/winioctl/ni-winioctl-fsctl_get_reparse_point)
  through `DeviceIoControl` on the held alias handle. Accept only the
  `IO_REPARSE_TAG_SYMLINK` file entry and validate the
  [`REPARSE_DATA_BUFFER`](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_reparse_data_buffer)
  offsets, substitute name and relative flag. Resolve one target only into
  the specification's exact Gyan package/source/build layout.
- [`FindFirstFileExW`](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-findfirstfileexw)
  / `FindNextFileW` for bounded immediate package names, with validated
  ancestors held. Distinguish enumeration completion from failure.
  Use `BCrypt` SHA-256 over bounded `ReadFile` chunks from held file handles,
  not from paths reopened after inspection.

These are API references, not reports of live machine probes or a completed
implementation. The specification owns exact path rules, capacity
reservations, verification order and failure/recovery behavior.

`src\main\video-tools-paths.ts` will be the sole typed loader at a fixed
app-owned binary path. The existing store keeps mode, candidate and
verification policy. The existing trusted IPC/preload bridge exposes only
typed status and explicit actions, never the native object or raw handles.
Missing helpers, sharing conflicts and unavailable Windows primitives fail
closed. No Node-only or arbitrary-link fallback is permitted.

## Consequences

- The supported WinGet alias can be inspected without making arbitrary
  reparse traversal part of automatic or manual discovery.
- Pair checks use stable held handles and validate both members before any
  version process and after the complete pair check. A per-file version loop
  alone is insufficient.
- Native build, Electron architecture compatibility, fixed binary staging
  and `asarUnpack` become implementation obligations. They are not proved
  by the existing WebView2 fixture or by this document.
- Known Folder, reparse tags, sharing conflicts, ancestor changes, capacity
  errors and pair mutation need synthetic fixtures. A test-only fake Windows
  boundary may supply repository fixture roots; production must not expose
  a root override. Acceptance remains **Planned** in the specification.
- This is not publisher-signature verification or an OS sandbox for
  author-selected executables. It adds no installation, download, registry
  scan, network call, provider change or browser permission.

## Related decisions

- [Setup and connections wizard specification](../../specs/setup-and-connections-wizard.md).
- [ADR 0011: Bounded resource representations](./0011-bounded-resource-context-and-enrichment.md).
  Its accepted explicit manual selection and external-decoder licensing
  boundaries remain unchanged; automatic mode is a Proposed additive delta.
- [ADR 0010: Electron and the official Copilot SDK](./0010-m1-electron-and-copilot-sdk.md).
  This helper uses the selected desktop stack; it does not change model access.
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md).
  The helper is independent of that browser host and does not activate it.
- [Architecture overview, decision index](../overview.md#9-architecture-decisions).
