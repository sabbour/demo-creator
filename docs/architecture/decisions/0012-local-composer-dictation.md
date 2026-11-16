# ADR 0012: Transcribe composer dictation through a local process

**Status:** Accepted on 2026-11-14. The author chose VS Code's current
dictation approach, including its first-use download and user notices.
The Foundry Local implementation is in the current worktree. Acceptance and
release evidence are recorded in [CHAT-45](../../specs/chat-and-agent-ui.md#local-voice-dictation).

## Context

Demo Creator is a Windows Electron application. The renderer owns the
composer and microphone capture. Typed preload IPC connects it to main-owned
services. Dictation must produce editable text, keep audio local, and leave
Send under the author's control.

The earlier implementation used a whisper.cpp adapter, a pinned Whisper
model, and a Settings-led downloader. Its first microphone action opened
Settings rather than starting dictation. The selected approach replaces that
flow and retains the Windows Job Object supervisor.

### VS Code reference behavior

The source reference is microsoft/vscode commit
[`d53b9e1def17b1919021ee08c87a5b9453207fe2`][vscode-commit]
(2026-11-14). The [voice guide][voice-guide], dated 2026-11-11, describes
the public behavior. Release notes [1.131][release-131] introduce first-use
local-model download; [1.132][release-132] describe multilingual Nemotron,
onboarding, microphone progress, and local-package recovery.

| Area | VS Code behavior and primary source |
| --- | --- |
| Runtime | `foundry-local-sdk` **2.2.1** in [package.json][vscode-package]. The [local transcription contract][vscode-contract] identifies Foundry Local with ONNX Runtime and ONNX Runtime GenAI, running in an Electron utility process. Native addons load in that process, not in the renderer. |
| Model | Default alias `nemotron-3.5-asr-streaming-0.6b`. The [service][vscode-model] resolves the alias through the Foundry catalog, prefers a cached variant, downloads on a cache miss, then loads it. This call site does not pin an exact ONNX variant/version. |
| Runtime download host | The [build URL helper][vscode-cdn] publishes `https://main.vscode-cdn.net/dictation-runtime/foundry-local/2.2.1/{target}.tgz`. Targets include `win32-x64` and `win32-arm64`. Packaged builds download native files before importing the SDK. Development builds use the SDK's local native payload. |
| Runtime download size | The CDN response on 2026-11-14 gives **15,603,536 bytes** for [Windows x64][runtime-x64] and **15,540,783 bytes** for [Windows Arm64][runtime-arm64]. These are compressed runtime sizes, not model or installed-disk sizes. |
| Model download host and size | VS Code delegates the transfer to `model.download()`. Its source does not name a fixed model URL, byte total, or exact selected package. |
| Storage | Models use `cacheHome\chatDictationModels`; native files use `cacheHome\chatDictationRuntime\2.2.1\prebuilds\<target>`. [Cache home][vscode-cache] is the VS Code user-data root. The [importer][vscode-import] places the CPU model under `chatDictationModels\Microsoft\nemotron-3.5-asr-streaming-0.6b-generic-cpu-<version>\v<version>`. |
| Integrity | The [runtime provisioner][vscode-runtime] stages files, checks required native filenames, publishes atomically, and writes a per-platform completion marker. That client code does not compare the archive with a pinned cryptographic digest. The [publisher][vscode-upload] stores SHA-256 metadata and refuses a different upload at an existing version/target URL. These are separate checks. |
| Local-package integrity | The [importer][vscode-import] checks OCI blobs against SHA-256 descriptors, rejects invalid OCI paths and conflicting model identities, and requires ONNX files plus valid `genai_config.json`. A prepared folder receives structural/identity checks, not a pinned whole-package hash. Some unlabeled layouts are accepted on trust. |
| Licenses | NVIDIA's [model card][nvidia-model] links **OpenMDW-1.1** for the original model. The [Foundry Local JavaScript SDK license][foundry-license] is MIT. The converted model package and native libraries carry their own notices. |
| Platforms | The [runtime platform map][vscode-runtime] supports Windows x64/Arm64, macOS Apple silicon, and Linux x64/Arm64. Linux requires glibc 2.34 or later. |

### Download and notification sequence

1. The author invokes Dictate. The [chat action][vscode-actions] shows the
   introduction beside the input on first use and starts dictation immediately.
   The introduction is informational, not a download-consent dialog. Enabling
   dictation alone does not call the download path.
2. The [speech service][vscode-start] acquires the microphone first. Permission
   denial stops this start before local runtime/model preparation.
3. Local preparation provisions missing native files, creates the Foundry
   manager, resolves the model, downloads a missing variant, and loads it.
   The service starts capture while preparation runs and buffers audio until
   the streaming session opens. It streams mono 16 kHz PCM16 to Foundry Local.
4. During a model cache miss, the microphone control shows a download icon
   and progress ring. Cached-model loading shows a spinner. The [hover][vscode-ring]
   says **Downloading local model** and invites a click to cancel. Native
   runtime provisioning remains in the loading/preparing phase; its byte
   progress is not forwarded as model-download progress.
5. In screen-reader mode, a [progress notification][vscode-progress] appears
   after a 500 ms delay: **Preparing speech-to-text model…**, followed by
   **Downloading… N%** or **Loading model…**. It closes when preparation ends.
   Other users get the microphone progress control, not this notification.
6. Clicking the preparing control or using the dictation shortcut again
   cancels preparation. Escape cancels the session and removes its dictated
   text. The [desktop service][vscode-worker] tears down the utility worker;
   cancellation of the native model download relies on ending that process.
   The preparation notification itself has no Cancel action.
7. Preparation failure stops the session and shows an error. For network or
   not-found errors, the [notification][vscode-progress] offers
   **Install from Local Package...**. The error action is not a Retry button;
   invoking Dictate again starts another preparation. The failed preparation
   promise is cleared.
8. **Chat: Install Dictation Model from Local Package...** opens a local ZIP
   or folder picker. The [install action][vscode-install] shows an installation
   progress notification, then a success or error notification. It installs
   the model, not the native runtime. A model import alone is not a complete
   offline bootstrap on a machine without the runtime.
9. With the runtime and model cached, recognition works offline. Dictation
   inserts text without sending it. Stop keeps text; Escape removes the
   current session's text. A 20-minute automatic stop keeps text. The
   introduction is available again through **Chat: Dictate: Show Introduction**.

VS Code's default `dictation.experimental.llmCleanup=true` separately sends
transcript **text** to a Copilot model. Local speech recognition and online
text cleanup are distinct operations. Turning cleanup off keeps both on the
device. The [voice guide][voice-guide] describes both privacy settings.

## Options considered

1. **Keep keyboard input.** Avoids a speech runtime but does not meet the
   requested dictation behavior.
2. **Keep whisper.cpp and multilingual `ggml-base.bin`.** Reuses the current
   fixed-CLI/WAV adapter and smaller model. The earlier candidate was
   whisper.cpp v1.9.5 source at
   `d1be6fde11ac6e0407606b4e42fe72d34add8037`, the b5454 Windows x64 archive,
   and model revision `5359861c739e955e79d9a303bcbc70fb988958b1`. Both declare
   MIT. This is not the selected direction:
   it differs from VS Code's streaming runtime and first-use experience.
3. **Use Foundry Local and multilingual Nemotron, following VS Code.**
   Matches the requested runtime and download flow. It uses a native SDK
   worker, a multi-file ONNX package, and additional notices.
4. **Use browser recognition or cloud speech.** Changes the audio privacy
   boundary and offline behavior. It is not the selected approach.

## Decision

Use option 3: a main-owned Foundry Local worker with the
`nemotron-3.5-asr-streaming-0.6b` model alias. Match VS Code's first-use
introduction, microphone-permission order, model download, progress,
cancellation, cached loading, and local-package recovery. The
[CHAT-45 specification](../../specs/chat-and-agent-ui.md#local-voice-dictation)
defines the composer and typed IPC behavior.

Bundle Foundry Local 2.2.1 and its native dependencies with Demo Creator.
The first Dictate action acquires the microphone before the worker resolves or
downloads a model. The worker prefers a cached model variant; otherwise the
SDK downloads one. Opening the app or Voice Settings does not start a
download. Store the model cache at
`path.join(app.getPath("appData"), "Code", "chatDictationModels")`, matching
VS Code Stable. Keep Foundry runtime data and logs under
`app.getPath("userData")\local-voice`.

The worker runs on Windows x64 inside a Job Object before it loads native
code. Main owns its executable, worker path, model cache, lifecycle, and
installation picker. The renderer supplies bounded audio and job identifiers.
The SDK uses its catalog and download implementation, as in VS Code; the
application does not pin a separate model URL or whole-package digest.

Foundry Local 2.2.1's [`DownloadModel`][foundry-download] writes downloaded
files into the model directory. It serializes SDK downloads for that directory
with a cross-process file lock. The Windows lock uses an exclusive open of
`.download.lock` [foundry-windows-lock]. The SDK creates the model directory
before it acquires the lock, then checks for `inference_model.json` and no
`download.tmp` marker after it acquires the lock. The package importer stages
files outside the model version directory. Reuse requires the completion
metadata at the model root or an immediate version directory, plus valid model
files. It refuses targets with either SDK download marker and checks again
after staging. These checks are not a lock, and the importer adds no lock the
SDK does not honor. It publishes with a same-volume directory rename. A
populated target is not replaced. An incomplete target fails without changes.
If the SDK creates an empty directory after the final check, publication either
succeeds without losing cache files or fails without changing them. After a
successful publication, the SDK's post-lock cache check sees the completion
metadata.

The local-package importer accepts the Nemotron CPU ZIP or prepared folder.
It checks OCI blob checksums, model metadata when present, archive paths,
links, package size, and required model files. The bundled runtime and model
package carry their respective licenses and notices.

Demo Creator keeps audio and transcript text on the device during dictation.
Unlike VS Code's default optional Copilot text cleanup, it does not send the
transcript to an online cleanup service. Dictation never sends the chat
message.

## Warm-model amendment — Proposed

The author requests a loaded model between recordings to remove the repeated
4–5 second load. The current worker loads one model for one recording,
disposes its manager on finish, and exits. This amendment proposes a
long-lived worker. The original decision remains Accepted; the amendment and
its implementation are Proposed.

### Options

1. Keep one worker per recording. Isolation is simple, but every recording
   reloads the model.
2. Keep one supervised worker and loaded model, with a new SDK session for
   each recording. This removes repeat loads while retaining process isolation
   and bounded cleanup. This is the proposed approach.
3. Load the SDK in main or the renderer. A native failure would affect the
   application or capture process, so this loses the existing isolation.

### Proposed lifecycle and protocol

Main owns one lazy worker, manager, and selected model. Start it after the
first microphone permission succeeds. The model stays loaded after a
successful Stop, including a silent recording, until application shutdown or
an explicit retirement described below. An idle worker has no active speech
session or microphone. Keep the existing executable and worker paths, shared
VS Code model cache path,
controlled environment, verified helper, Windows Job Object, suspended
launch, kill-on-job-close, and 4 GiB process and job memory limits.
The loaded model occupies memory while the application is open, including
between recordings.

Foundry Local 2.2.1 exposes `model.load()`, `model.isLoaded()`,
`model.createAudioClient()`, and a separate
`createLiveTranscriptionSession()` for each session. The manager owns the
model handle. Session `stop()` drains processing; `dispose()` releases the
queue and native session. Keep the manager and model; create and dispose a
fresh session for every recording. The SDK's `append()` copies PCM into a
native queue, so the existing total audio and memory bounds remain essential.
The direct audio client is deprecated in SDK 2.2.1; this amendment keeps the
existing API instead of changing the SDK integration.

Replace the one-shot line protocol with explicit start, audio, finish, and
terminal messages. Bind every message and response to a main-assigned job ID
and generation. Main admits one job at a time; it rejects stale messages and
does not reuse the slot until the previous session has ended and cleanup is
confirmed. Serialize launch, stop, cancellation, installation, and shutdown.
The worker drains the final stream and disposes the session before reporting
its final result and reusable state. Drop per-recording PCM, queued work,
stream readers, transcript segments, partial text, callbacks, and failure
state before admitting the next job. Main and renderer retain only the
existing bounded final review text until Insert or Discard.

Cancel, owner loss, target change, malformed output, timeout, or SDK failure
invalidates the job and terminates the process tree. A Promise timeout alone
does not stop native work. Main waits for confirmed tree exit before
unblocking the slot; failure to confirm exit keeps the slot blocked. The next
recording starts a fresh worker and model. This trades a reload after
cancellation or failure for reliable cleanup. Late messages from a retired
worker cannot affect a new job.

The current native supervisor waits indefinitely for the worker and does not
implement `VoiceProcessSpec.deadlineMs`. Main's Foundry adapter applies a
180-second preparation timer, pauses it during download, and the voice service
applies a 180-second finish timer. A blanket 180-second process-lifetime timer
would kill an intentionally idle worker.

Preserve bounded work instead:

- Main enforces at most 180 seconds for lookup and load, and 180 seconds from
  Finish through tail validation, stream drain, and session cleanup. Bound
  stalled download to 180 seconds without forward progress; cancel terminates
  the process tree.
- Bound SDK session start, each append, stop, and disposal to 15 seconds.
  Main also bounds worker communication so a blocked worker event loop cannot
  defeat these limits. A timeout retires the whole worker.
- Enforce the 20-minute recording limit in main as well as capture. Request
  capture to stop and finalize the transcript at the limit. If capture or
  finalization does not respond, terminate the worker after the applicable
  bounded deadline. Retain the 16 MiB preparation buffer, total PCM,
  transcript, output, and IPC limits. Reset per-recording accounting after
  cleanup; bound idle output separately.
- Idle time has no recording deadline. Keep the Job Object limits and its
  handle for the entire worker lifetime. The native supervisor must observe
  main-process death independently of the worker and close the job on parent
  death. Give main a separate supervisor control channel that is not inherited
  by the worker. On cancellation or root-worker exit, the supervisor terminates
  the job and confirms that no job processes remain before it reports exit.
  Bound this confirmation by the cleanup deadline rather than wait forever.
  If the helper dies before reporting tree exit, keep recording blocked until
  main establishes tree exit.

Serialize model installation against recordings and worker retirement. After
the picker returns a source and before cache mutation, retire the warm worker
and confirm tree exit; a dismissed picker leaves it warm. Apply the same rule
to future uninstall and model-change actions. If the loaded package is
observed missing or replaced externally, retire the worker before reuse.
Status checks must not load a second model or race a cache mutation.
Normal shutdown retires the idle or active worker and waits for confirmed
tree exit before quitting; the supervisor handles abrupt main-process death.

### Delivery and release gate

Pipeline owns implementation in `src/main/voice-foundry-worker.mts`,
`src/main/voice-foundry-adapter.ts`, `src/main/voice-service.ts`,
`src/main/voice-process-adapter.ts`, `src/main/voice-process-supervisor.ts`,
`native/voice-process-supervisor/src/main.cc`,
`src/main/voice-model-installer.ts`, and `src/main/index.ts`. Update
`src/shared/voice.ts` for any new internal limits. Preserve the renderer IPC
contract and the existing 3,200-byte audio frames.

Extend `test/voice-foundry.test.ts`, `test/voice.test.ts`,
`test/voice-production.test.ts`, `test/voice-model-import.test.ts`, and
`scripts/test-voice-process-supervisor.mjs`. Cover two sequential recordings,
fresh session state, silence, long idle, distinct output and no old audio or
text, duplicate and concurrent operations, stale events, each deadline,
stalled download, 20-minute limit, buffer and memory limits, worker and
parent death, descendant cleanup, failed cleanup, shutdown, install races,
cancelled picker, duplicate and competing imports, an import during an SDK
download, failed import, and clean retry.

**Release blockers:** The SDK API exposes separate sessions, but a real
two-recording check must establish that disposing a session leaves this model
loaded and that the next session produces independent output. Pipeline runs
that check with the pinned SDK and installed Nemotron model in an isolated
worker, records `isLoaded()` after disposal and after the second session, and
checks distinct output.

The SDK's public session API does not state whether native model state retains
audio or transcript data after disposal. Inspect the native ownership and
teardown contract or obtain an SDK guarantee that the session releases that
data. Independent output checks and proof of native data release are separate
requirements. If reuse or data release cannot be established, keep the
one-process-per-recording design until the SDK boundary is corrected.

## Settings and composer UX amendment — Proposed

This amendment proposes one **Voice dictation** Settings pane and inline
composer download progress. The original runtime decision remains Accepted.
The UX amendment's acceptance criteria are Planned in the
[CHAT-45 specification](../../specs/chat-and-agent-ui.md#local-voice-dictation).

These screenshots are UX references from another app. Demo Creator uses its
own Fluent controls and does not copy that app's branding or assets. The
Settings reference contains only the right pane; the account and repository
sidebar is excluded.

![Reference screenshot from another app: Voice dictation Settings with microphone, shortcut, push-to-talk, and model controls.](./images/0012-voice-settings-reference.png)

### Proposed Settings pane

Keep the controls in this order:

| Row or section | Target behavior |
| --- | --- |
| **Input device** | List available microphones. Offer **System default** and use the selected microphone for dictation and testing. |
| **Microphone permissions** | Explain desktop microphone access. **Open preferences** opens the operating system's microphone privacy settings. |
| **Test microphone** | **Test mic** records a short local sample and shows the selected input's level. Release the microphone and discard the sample when the test ends. Store and send nothing; do not transcribe the sample or download a model. |
| **Shortcut** | Let the author configure the dictation shortcut. Show the saved combination as key chips. |
| **Push to talk** | When enabled, hold the shortcut to record; release it to stop and transcribe. When disabled, the shortcut toggles recording. Keep the existing cancellation and explicit-Send rules. |
| **Transcription models** | Each row has a radio selector, model name, status, and **Download** button. Show **Not installed · size**, **Downloading N%**, or **Installed**. Disable the Download button while its model downloads. |

Selecting a model does not download it. A Settings download starts only from
the author's **Download** action and does not start capture. First Dictate
retains microphone permission before missing-model preparation. Opening the
app or this pane starts neither capture nor a download.

Show only models that the bundled Foundry runtime can resolve. Keep the
multilingual `nemotron-3.5-asr-streaming-0.6b` alias as the selected runtime
direction. Before listing an English-only Nemotron option, verify its alias,
language support, platform variant, and package size in the Foundry catalog.
If the runtime cannot resolve that option, omit its row. The reference's
English-only name and 756 MB size are not Demo Creator catalog facts.

Keep **Install from local ZIP** and **Install from local folder** in the
Transcription models section, alongside model details, licenses, and storage.
Retain error recovery through local-package installation. Model changes,
downloads, and imports use the existing main-owned process and cache boundary;
retire a warm worker before changing its model or package.

### Proposed composer progress

![Reference screenshot from another app: composer toolbar with Downloading 15%, a circular progress indicator, and Send.](./images/0012-composer-download-reference.png)

During a model download, show the percentage and one **Cancel download**
control in the status row below the composer. Do not add a second download
indicator in the toolbar. During a model-only download, keep the microphone
disabled and labelled **Dictate**. Cancellation preserves the draft and uses
the existing process-tree cleanup boundary. Keep accessible phase
announcements, loading feedback, and the existing Send gate during voice work.

## Consequences

- Authors start dictation and see model-download progress at the composer.
- The first model download needs network access and about 800 MB of data for
  the CPU variant. Later sessions reuse a cached or locally imported model.
- The bundled native runtime increases the application size. The current
  worker supports Windows x64.
- The composer preserves its existing changed-draft and explicit-Send
  safeguards. The worker enforces a 4 GiB Job Object memory limit and bounded
  audio and transcript sizes.
- The previous Whisper files remain in the user-data folder and are not used
  by Foundry Local.
- The proposed UX groups microphone setup and model installation in one
  Settings pane. Download progress uses one composer status row; microphone
  and shortcut device checks remain Planned.

## Related decisions

- [ADR 0010: Electron and the official Copilot SDK](./0010-m1-electron-and-copilot-sdk.md).
- [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md).
- [Chat and agent UI specification](../../specs/chat-and-agent-ui.md#local-voice-dictation).
- [Architecture overview](../overview.md#9-architecture-decisions).

[vscode-commit]: https://github.com/microsoft/vscode/commit/d53b9e1def17b1919021ee08c87a5b9453207fe2
[voice-guide]: https://code.visualstudio.com/docs/configure/accessibility/voice
[release-131]: https://github.com/microsoft/vscode-docs/blob/b8d9adca67e06a847cc20921ca7a7450ea302dc2/release-notes/v1_131.md#built-in-dictation-across-vs-code-experimental
[release-132]: https://github.com/microsoft/vscode-docs/blob/b8d9adca67e06a847cc20921ca7a7450ea302dc2/release-notes/v1_132.md#dictation-onboarding-and-customization
[vscode-package]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/package.json
[vscode-contract]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/platform/localTranscription/common/localTranscription.ts#L82-L98
[vscode-model]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/platform/localTranscription/node/localTranscriptionService.ts#L529-L623
[vscode-cdn]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/build/dictation-runtime/common.ts#L155-L172
[runtime-x64]: https://main.vscode-cdn.net/dictation-runtime/foundry-local/2.2.1/win32-x64.tgz
[runtime-arm64]: https://main.vscode-cdn.net/dictation-runtime/foundry-local/2.2.1/win32-arm64.tgz
[vscode-cache]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/platform/environment/common/environmentService.ts#L52-L62
[vscode-runtime]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/platform/localTranscription/node/foundryLocalRuntime.ts
[vscode-upload]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/build/dictation-runtime/upload.ts#L59-L95
[vscode-import]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/platform/localTranscription/node/foundryLocalModelImport.ts
[nvidia-model]: https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b
[foundry-license]: https://github.com/microsoft/foundry-local/blob/5c351213118b8fcfe735c985273250c5ddee01e3/sdk_v2/js/LICENSE
[foundry-download]: https://github.com/microsoft/Foundry-Local/blob/v2.2.1/sdk_v2/cpp/src/download/download_manager.cc
[foundry-windows-lock]: https://github.com/microsoft/Foundry-Local/blob/v2.2.1/sdk_v2/cpp/src/platform/windows/cross_process_file_lock.cc
[vscode-actions]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/contrib/chat/browser/actions/chatSpeechToTextActions.ts#L87-L115
[vscode-start]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/contrib/chat/browser/speechToText/chatSpeechToTextService.ts#L841-L948
[vscode-ring]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/contrib/chat/browser/speechToText/dictationDownloadRing.ts#L75-L122
[vscode-progress]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/contrib/chat/browser/speechToText/chatSpeechToTextService.ts#L1053-L1257
[vscode-worker]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/services/localTranscription/electron-browser/localTranscriptionService.ts#L133-L155
[vscode-install]: https://github.com/microsoft/vscode/blob/d53b9e1def17b1919021ee08c87a5b9453207fe2/src/vs/workbench/contrib/chat/electron-browser/actions/installDictationModelAction.ts#L42-L87
