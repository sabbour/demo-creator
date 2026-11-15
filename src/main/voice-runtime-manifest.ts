import { voiceLimits, type LocalVoiceStatus, type VoiceSetupStatus } from "../shared/voice.js";
import path from "node:path";

export const voiceProductionApprovals = Object.freeze({
  noticesAndRedistribution: false,
  windowsDependenciesAndBackend: false,
  resourceSupervisorAcceptance: false,
  packagedOfflineExecution: false
});

const setupStatus: VoiceSetupStatus = Object.freeze({
  schemaVersion: 1,
  disclosureId: "",
  ready: false,
  downloadEnabled: false,
  executionEnabled: false,
  setup: Object.freeze({
    phase: "idle",
    setupId: null,
    receivedBytes: 0,
    expectedBytes: 156_880_105,
    stage: null,
    error: null
  } as VoiceSetupStatus["setup"]),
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
    "Voice download and execution are disabled. Runtime notices, Windows dependencies, and supervisor checks need approval.",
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
    "The pinned ggml-impl.h cites Maratyszcza/FP16 for its FP16 conversions. FP16 uses MIT; any distributed runtime must carry its copyright and license notice.",
    "The pinned release workflow leaves the optional llamafile component disabled.",
    "The selected files import VCOMP140.dll, MSVCP140.dll, VCRUNTIME140.dll, and VCRUNTIME140_1.dll plus Windows Universal CRT API-set DLLs. The archive does not include these Windows dependencies; the host must provide them or the approved package must include them."
  ],
  openGates: [
    "Complete third-party provenance and notices; approve redistribution of the unsigned pinned runtime and model.",
    "Approve the disclosed app-data destination and verify setup in an isolated test user-data folder.",
    "Choose supported Windows versions and approve their runtime dependencies and x64 CPU backend.",
    "Measure and accept the supervisor's 2 GiB process/job limits and process-tree cleanup.",
    "Approve the HTTPS redirect hosts for the pinned sources; downloads currently allow only each source origin.",
    "Run the pinned engine offline in the packaged app, then complete the manual device checks."
  ]
});

export function getLocalVoiceSetupStatus(): VoiceSetupStatus {
  return structuredClone(setupStatus);
}

export function getLocalVoiceSetupStatusForUserData(userDataDirectory: string): VoiceSetupStatus {
  const status = structuredClone(setupStatus);
  status.policy.destination = path.join(userDataDirectory, "local-voice");
  return status;
}

export function getFoundryVoiceModelCacheDirectory(appDataDirectory: string): string {
  return path.join(appDataDirectory, "Code", "chatDictationModels");
}

export function getFoundryVoiceSetupStatus(
  modelCacheDirectory: string,
  available: boolean,
  modelInstalled = false
): LocalVoiceStatus {
  return {
    schemaVersion: 1,
    available,
    modelInstalled,
    runtime: "Foundry Local 2.2.1",
    model: "nemotron-3.5-asr-streaming-0.6b",
    description: "The Nemotron model download is about 800 MB.",
    destination: modelCacheDirectory,
    licenseNotes: [
      "Foundry Local and ONNX Runtime use the MIT license.",
      "The model package includes its license and notices."
    ]
  };
}
