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
    "Voice download and execution are disabled. The production manifest and redistribution terms need approval.",
  policy: {
    language: "Detect the spoken language and transcribe in that language. Do not translate.",
    automaticSend: false as const,
    inferenceThreads: voiceLimits.inferenceThreads,
    committedMemoryBytes: voiceLimits.committedMemoryBytes,
    maxModelBytes: voiceLimits.maxModelBytes,
    destination: "Voice files use the app's user-data folder. The exact folder is not approved.",
    diskDisclosure:
      "Runtime archive: 8,928,640 bytes. Model: 147,951,465 bytes. The five runtime files total 3,472,384 bytes. Total staging and installed disk space is unknown."
  },
  licenseNotes: [
    "The pinned whisper.cpp source and model declare MIT. The release archive contains no license or notice files.",
    "The source includes miniaudio 0.11.24 (MIT-0 or public domain) and stb_vorbis 1.22 (MIT or public domain). common-whisper includes both, including for WAV input.",
    "The origin of the FP16-derived ggml-impl.h content is unknown. A separate official snapshot has an MIT notice, but its link to this file is unknown.",
    "The optional llamafile component is off by default in source. Its presence in this binary is unknown.",
    "The runtime uses Microsoft VCOMP140 OpenMP, not LLVM OpenMP. Its package version, compatibility, system availability, and redistribution terms are unknown."
  ],
  openGates: [
    "Complete and approve third-party license notices, provenance, and redistribution terms.",
    "Check Windows runtime dependencies, compatibility, availability, and CPU backend selection.",
    "Approve the complete extraction and file-hash manifest.",
    "Check that the suspended-child Job Object supervisor enforces the two-thread and 2 GiB committed-memory limits.",
    "Check offline execution and device behavior in the packaged app."
  ]
});

export function getLocalVoiceSetupStatus(): VoiceSetupStatus {
  return structuredClone(setupStatus);
}
