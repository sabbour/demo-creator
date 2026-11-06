import { voiceLimits, type VoiceSetupStatus } from "../shared/voice.js";

const setupStatus: VoiceSetupStatus = Object.freeze({
  schemaVersion: 1,
  ready: false,
  downloadEnabled: false,
  executionEnabled: false,
  candidate: {
    engine: {
      name: "whisper.cpp",
      version: "v1.9.5",
      sourceCommit: "d1be6fde11ac6e0407606b4e42fe72d34add8037",
      release: "b5454",
      archiveUrl: "https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip",
      archiveBytes: 8_928_640,
      archiveSha256: "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb",
      license: "MIT"
    },
    model: {
      name: "ggml-base.bin",
      language: "multilingual",
      revision: "5359861c739e955e79d9a303bcbc70fb988958b1",
      downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin",
      bytes: 147_951_465,
      sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
      license: "MIT"
    },
    inspectedRuntimeFileCount: 5,
    inspectedRuntimeBytes: 3_472_384
  },
  verificationNotice:
    "Static inspection matched the pinned archive and model hashes. It did not approve a production manifest, redistribution, download, or execution. Files present on disk would not mean voice input is ready.",
  policy: {
    language: "Detect the spoken language and transcribe in that language. Do not translate.",
    automaticSend: false as const,
    inferenceThreads: voiceLimits.inferenceThreads,
    committedMemoryBytes: voiceLimits.committedMemoryBytes,
    maxModelBytes: voiceLimits.maxModelBytes,
    destination: "App-owned user-data directory; the exact destination is not yet approved.",
    diskDisclosure:
      "Known download sizes: runtime archive 8,928,640 bytes and model 147,951,465 bytes. The inspected five-file runtime subset is 3,472,384 bytes. Additional staging and installed disk requirements are not verified."
  },
  licenseNotes: [
    "The pinned whisper.cpp source and model declare MIT. The release archive contains no license or notice files.",
    "The source includes miniaudio 0.11.24 (MIT-0 or public domain) and stb_vorbis 1.22 (MIT or public domain); common-whisper includes both even for WAV input.",
    "The provenance of the FP16-derived ggml-impl.h content is unresolved. A separate official snapshot has an MIT notice, but its identity as the original source is not proven.",
    "The optional llamafile component is default-off in source and is not confirmed as part of the inspected binary subset.",
    "The runtime uses Microsoft VCOMP140 OpenMP, not LLVM OpenMP. Its package version, compatibility, system availability, and redistribution terms are not verified.",
    "No complete license-notice or redistribution review has been approved."
  ],
  openGates: [
    "Complete and approve third-party license notices, provenance, and redistribution terms.",
    "Verify Windows runtime dependencies, compatibility, availability, and CPU backend selection.",
    "Approve the complete extraction and file-hash manifest.",
    "Verify a suspended-child Job Object supervisor that enforces the two-thread and 2 GiB committed-memory limits.",
    "Verify packaged offline execution and device behavior."
  ]
});

export function getLocalVoiceSetupStatus(): VoiceSetupStatus {
  return structuredClone(setupStatus);
}
