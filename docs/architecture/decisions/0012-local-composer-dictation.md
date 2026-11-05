# ADR 0012: Transcribe composer dictation through a local process

**Status:** Proposed. The author requested voice input, preferably with a
local Whisper model. No engine/model installation, microphone recording,
dependency change, or implementation is part of this proposal.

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
   and private scratch-file cleanup.

## Decision

Propose option 4. The initial engine candidate is a pinned Windows CPU build
of `whisper.cpp` with a compatible Whisper model. The exact build, model,
command-line contract, output format, terms, and packaged execution remain
unverified. Do not select an arbitrary program from PATH, invoke a shell with
user text, or claim that a local model is already available.

Use an app-owned transcription service in main with a narrow proposed
contract: start one job with an app-assigned ID and composer target/revision;
accept validated mono PCM chunks; finish input; cancel; and return bounded
transcript text or a typed error. Renderer messages carry no executable,
model path, output path, or command-line arguments. Main resolves configured,
validated engine/model files from explicit setup and launches the executable
without a shell. The adapter verifies its supported version and result shape.
It exposes no general subprocess or filesystem API.

Capture starts only from the author's microphone gesture and Windows
permission. Stop ends capture before inference. Cancellation invalidates the
job before terminating its owned process, so a late result cannot insert
text. The renderer inserts a successful transcript into the still-matching
composer draft, or asks for explicit insertion if that draft changed.
Dictation never calls the SDK, edits project source, or sends a message.

Use memory for audio where possible. If the verified engine requires a WAV,
main creates it only in a job-scoped app-owned user-data location outside
projects, SDK directories, and shared OS temporary folders. Main owns finite
audio, file, process, and time limits and cleanup on every exit path.
The exact ceilings, insertion rules, permission/error states, and planned
validation belong to
[CHAT-45](../../specs/chat-and-agent-ui.md#local-voice-dictation).
Do not silently expand those limits to make an incompatible engine work.

Provisioning is a separate explicit setup action with provenance, license,
version/digest, size, destination, and resource disclosure. Missing or
incompatible setup disables dictation, not typing. No silent download,
installation, browser recognition, cloud service, or SDK audio fallback is
permitted. This record authorizes no provisioning or recording during design.

## Consequences

- Audio can stay local and dictation can work without Copilot sign-in.
  A later deliberate Send still follows the ordinary chat outbound rules.
- The engine can fail or be cancelled without replacing the editor's typed
  draft or changing a saved story.
- A subprocess requires Windows packaging/provenance checks, enforceable
  resource limits, cancellation, and cleanup tests. Model inference speed
  and peak memory must be measured; the proposed limits are not benchmarks.
- File-only inference creates a short-lived local audio copy. Cleanup
  failures must be visible and block further recording; no audio or
  transcript scratch output belongs in logs, projects, or chat metadata.
- A local executable is not an OS sandbox. Only a trusted, explicitly
  provisioned runtime may run; audio and its transcript remain untrusted data.
- Exact engine/model selection and redistribution terms block enabling voice
  until verified. They do not block the rest of the chat design or authorize
  a remote substitute. All acceptance checks remain Planned.

## Related decisions

- [ADR 0010: Electron and the official Copilot SDK](./0010-m1-electron-and-copilot-sdk.md).
  Retain main/preload trust boundaries; dictation does not widen SDK inputs.
- [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md).
  The editor owns applying proposed changes; speech only edits the composer.
- [Chat and agent UI specification](../../specs/chat-and-agent-ui.md).
- [Architecture overview](../overview.md#9-architecture-decisions).
