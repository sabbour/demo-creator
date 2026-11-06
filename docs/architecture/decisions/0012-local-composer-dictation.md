# ADR 0012: Transcribe composer dictation through a local process

**Status:** Proposed. The author requested voice input, preferably with a
local Whisper model. The candidate below is pinned from public sources;
approved local static inspection matched the archive/model bytes and digests,
not runtime behavior. All acceptance remains Planned. This amendment
defines bounded source-only work and conditional setup behavior. The separate
download-only inspection approval below does not authorize installation,
engine execution, or microphone use.

## Context

Demo Creator is a Windows Electron application with a TypeScript renderer,
typed preload IPC, and Node.js services in main. The inspected package
manifest and source contain no speech engine, microphone capture, or usable
local Whisper integration. The official Copilot SDK is the model-generation
boundary; its presence does not establish speech recognition.

The author wants to dictate an editable chat message. Audio must remain local
by default, recording must be visible and user-started, and a transcript must
never send itself. The choice must fit the current desktop process boundary
without giving the renderer or a model arbitrary executable/file access.

## Options considered

1. **Keep keyboard input only.** No new runtime or audio privacy risks, but
   does not meet the requested voice-input behavior.
2. **Use browser recognition or a cloud speech service.** This avoids shipping
   a local inference runtime, but does not establish offline execution and
   could send audio outside the app. It is not a fallback for this proposal.
3. **Run Whisper in the renderer with a browser/WASM runtime.** This can keep
   audio local, but introduces a model/runtime loader, renderer memory and
   CPU pressure, and a separate compatibility surface. No compatible runtime
   is installed or verified here.
4. **Use one main-owned local transcription subprocess.** Keep permission
   and capture in the renderer, pass bounded audio through typed IPC, and run
   a fixed configured executable/model through a narrow adapter. This isolates
   engine failure from the editor and fits the existing Node.js host. It adds
   explicit runtime/model provisioning, process cancellation, resource limits,
   and cleanup of any abandoned private job files.

## Decision

Propose option 4 with one exact source-backed candidate:

| Component | Proposed pin and public evidence |
| --- | --- |
| Engine source | `whisper.cpp` [v1.9.5](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.5), commit `d1be6fde11ac6e0407606b4e42fe72d34add8037`. This release has no binary asset. |
| Windows x64 CPU archive | The [b5454 prerelease](https://github.com/ggml-org/whisper.cpp/releases/tag/b5454) points to the same commit. Candidate `whisper-bin-x64.zip`, [asset 616096933](https://api.github.com/repos/ggml-org/whisper.cpp/releases/assets/616096933), 8,928,640 bytes, SHA-256 `6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb`. This is not a verified stable Windows package. |
| Multilingual model | [`ggml-base.bin`](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin), repository `ggerganov/whisper.cpp`, revision `5359861c739e955e79d9a303bcbc70fb988958b1`, LFS size 147,951,465 bytes (about 141.1 MiB), SHA-256 `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe`. |

The authorized 2026-11-06 download-only static inspection recorded in
`inspection-summary.json` and `inspection-manifest.json` matched both downloaded
files to the byte sizes and SHA-256 digests above. ZIP CRC, size, path/type,
and count checks passed; all 41 PE files (26 executables, 15 DLLs) were parsed
as AMD64. Their total uncompressed size is 23,147,520 bytes. The inspector
did not extract, install, execute or load native code, use a microphone,
or change repository source.

The inspection proposed this five-file subset, with locally checked hashes,
not an execution-verified or production-approved runtime:

| Archive path | Bytes | SHA-256 |
| --- | --- | --- |
| `Release/whisper-cli.exe` | 479,744 | `331dba46d6427105d2b802cdbc7eae916ea1c5abf9b0d3b5cfe460d8db8e4366` |
| `Release/whisper.dll` | 1,370,112 | `034396d75bb5720c1851674ff64a96192b58f6927b68d334ebd254ce6cad9674` |
| `Release/ggml.dll` | 62,464 | `31fe18616d872af9b6134b47a6dff8072ae4ecbe5df0273f4f8dc36766c9db8e` |
| `Release/ggml-base.dll` | 693,248 | `bede0d6b2d387236ecd2b5dd676d51c8984b5b6e0ae461a12174e9c01345c5f0` |
| `Release/ggml-cpu-x64.dll` | 866,816 | `4b4b05caba40d4309b5d710ef74c59ba190516b8489f27bdb1ba11ae33c6e9d3` |

The subset totals 3,472,384 bytes. Neither that count nor the full archive's
uncompressed size establishes the required staging/setup disk space.
`ggml-cpu-x64.dll` is a proposed backend, not a verified host CPU choice;
dynamic backend selection and complete dependency closure remain open.
Static imports identify MSVC runtime, OpenMP (`VCOMP140.DLL`), and UCRT
dependencies, but their installed presence/compatibility was not checked.
Signature verification was not performed. The reports retain
`production_eligible=false` and `runtime_verified=false`.

The archive contains no license or notice files. The source identifies
[whisper.cpp as MIT licensed](https://github.com/ggml-org/whisper.cpp/blob/d1be6fde11ac6e0407606b4e42fe72d34add8037/LICENSE)
and [Whisper code and model weights as MIT licensed](https://github.com/openai/whisper#license).
Complete compiler/runtime and embedded third-party notice review remains
open. The archive's `SDL2.dll` is excluded from the proposed subset; its
version-matched notice would also need resolution if distributed. Static
inventory and upstream license declarations do not approve redistribution.

Use an app-owned transcription service in main with the typed job protocol
in [CHAT-45](../../specs/chat-and-agent-ui.md#local-voice-dictation).
Main binds each job to the trusted window, project/edition target, and job
generation. The renderer sends bounded PCM and revision tokens, not draft
text, executable/model paths, or arguments. Main exposes no general
subprocess or filesystem API.

The pinned [audio reader](https://github.com/ggml-org/whisper.cpp/blob/d1be6fde11ac6e0407606b4e42fe72d34add8037/examples/common-whisper.cpp)
accepts encoded audio on binary stdin on Windows. Main therefore wraps mono
16 kHz signed PCM16 in an in-memory WAV and pipes it to `whisper-cli.exe`;
stdout is plain transcript text. No audio or transcript file is required.
Use only the fixed argument vector defined by CHAT-45 and the pinned
[CLI source](https://github.com/ggml-org/whisper.cpp/blob/d1be6fde11ac6e0407606b4e42fe72d34add8037/examples/cli/cli.cpp).
Do not use `--output-file -`: the Windows path opens `CON`, not stdout.
The author approved automatic language detection (`--language auto`) on
2026-11-06: transcribe in the detected language, without translation or
automatic Send. No extra VAD model is needed.

The [release workflow](https://github.com/ggml-org/whisper.cpp/blob/d1be6fde11ac6e0407606b4e42fe72d34add8037/.github/workflows/release.yml)
builds shared libraries and CPU variants. The
[backend loader](https://github.com/ggml-org/whisper.cpp/blob/d1be6fde11ac6e0407606b4e42fe72d34add8037/ggml/src/ggml-backend-reg.cpp)
uses executable/current directories and `GGML_BACKEND_PATH`.
An approved package manifest must pin every executable and non-system DLL
that can load, including the supervisor, and identify required Windows system
dependencies. Main must use absolute manifest-owned paths, an app-owned
working directory, and a controlled environment and backend path. Reject
unexpected backend libraries; never search the user's PATH or project folder.

Before inference, a main-owned Windows supervisor must create the child
suspended, assign it to a Job Object with kill-on-close and enforced resource
limits, then resume it. Do not spawn first and attach limits later. Failed
containment means no inference. CLI flags do not enforce the 180-second
deadline, memory ceiling, output bounds, or cancellation. A kill request is
not proof of exit; release the job only after confirmed process-tree exit.

The author approved the Windows process budget on 2026-11-06: two Whisper
inference threads and a 2 GiB committed virtual memory cap. The engine may
create supporting threads; this is not a two-total-OS-thread limit or a RAM
working-set cap. The fixed flags request the two inference threads; the
Windows Job Object supervisor must enforce the committed-memory cap before
engine use. Policy approval does not establish enforcement or readiness.

Capture starts only from the author's microphone gesture and Windows
permission. Stop ends capture before inference. Cancellation invalidates the
job before terminating its owned process, so a late result cannot insert
text. The renderer inserts a successful transcript into the still-matching
composer draft/selection, or offers explicit Insert/Discard if either changed.
Dictation never calls the SDK, edits project source, or sends a message.

Provisioning is a separate explicit setup action with provenance, license,
version/digest, size, destination, and resource disclosure. On 2026-11-06,
the author requested **Local voice input** in Settings and an offer of the
same explicit setup/download flow on the first microphone attempt without
setup, conditional on verification of the candidate. Keep one main-owned
provisioning flow for both entry points; do not extend the setup wizard.
Opening Settings or attempting the microphone is not download consent.
Before **Download**, disclose the pinned source/runtime/model, licenses,
download and disk sizes, resolved app-owned destination, and approved process
budget. Main accepts only its approved manifest identity and fresh disclosure
consent, never renderer-selected URLs, paths, or executable arguments.

Show actual download/verification progress, errors, Cancel, and explicit
Retry; preserve typing and any valid existing setup. Download completion
does not mean Ready and never launches an engine/helper, requests microphone
permission, or resumes the original microphone attempt. Missing or
incompatible setup disables dictation, not typing or access to the setup
offer. No silent download, installation, browser recognition, cloud service,
or SDK audio fallback is permitted. Readiness remains false until the pinned
executable/DLL/model set, supervisor limits, packaged offline execution,
cleanup, and explicitly authorized device checks pass. No installed engine
is established here. CHAT-45 defines the shared Settings/first-use states
and disclosure/cancellation contract.

**Next source-only scope — Integrations Luna:** Implement the strict shared
types, trusted main/preload job boundary, PCM/WAV encoder, fixed argument
builder, bounded stdin/stdout/stderr handling, supervisor interface and
fail-closed readiness, renderer draft/selection lifecycle, and the shared
Settings/first-use setup offer in CHAT-45. Exercise those paths with synthetic
PCM and controlled process-stream/device/download-state fixtures, without
downloading or launching an engine or using a microphone.
Keep the production launch path unavailable until its real prerequisites
pass; do not substitute a fixture engine or fabricate Ready. The language
and process-budget policies are approved; this source-only scope does not
require artifact inspection.

## Consequences

- Audio can stay local and dictation can work without Copilot sign-in.
  A later deliberate Send still follows the ordinary chat outbound rules.
- The engine can fail or be cancelled without replacing the editor's typed
  draft or changing a saved story.
- A subprocess requires Windows packaging/provenance checks, enforceable
  resource limits, cancellation, and cleanup tests. Model inference speed
  and peak memory must be measured; the limits are not benchmarks.
- In-memory WAV input avoids new job files. Existing abandoned job files
  still require cleanup before capture; cleanup failures must be visible and
  block further recording. No audio or transcript scratch output belongs in
  logs, projects, or chat metadata.
- A local executable is not an OS sandbox. Only a trusted, explicitly
  provisioned runtime may run; audio and its transcript remain untrusted data.
- The exact candidate enables bounded offline source work, not voice
  readiness. On 2026-11-06, the author authorized download-only inspection of
  this pinned pair in a disclosed app-owned staging location. The static
  byte/digest and inventory results above do not authorize installation,
  execution, or recording, or establish that future in-app provisioning is
  implemented or eligible. Required runtime/backend compatibility, complete
  dependency pins/notices, signatures, supervisor/resource proof, packaged
  execution, and device checks still block enabling voice. Download remains
  gated; readiness remains false. The
  upstream memory estimate is not Windows peak-memory or 180-second evidence.
  All acceptance checks remain Planned.

## Related decisions

- [ADR 0010: Electron and the official Copilot SDK](./0010-m1-electron-and-copilot-sdk.md).
  Retain main/preload trust boundaries; dictation does not widen SDK inputs.
- [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md).
  The editor owns applying proposed changes; speech only edits the composer.
- [Chat and agent UI specification](../../specs/chat-and-agent-ui.md).
- [Architecture overview](../overview.md#9-architecture-decisions).
