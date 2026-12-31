# Third-party notices

## Local dictation

Dictation uses Foundry Local JavaScript SDK 2.2.1, ONNX Runtime 1.31.0, and
ONNX Runtime GenAI 0.18.0 under the MIT license. It also includes Microsoft
Windows ML 2.4.89 under the Microsoft Windows ML Runtime license. The
distribution includes their licenses and third-party notices in
`dist/licenses/foundry-local-sdk-LICENSE` and `dist/licenses/dictation/`.

The downloaded Microsoft Nemotron model package includes an MIT `LICENSE`
and a `NOTICES` file. The notice links to the
[NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/)
and lists Silero VAD under MIT. NVIDIA's
[model card](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b)
lists OpenMDW-1.1.

The public Windows release omits the Copilot runtime and Windows ML native
payloads. The setup entry gets the exact Copilot CLI `1.0.124-3` prerelease
from [GitHub](https://github.com/github/copilot-cli/releases/tag/v1.0.124-3)
and the Windows ML DLL from the
[Foundry Local 2.2.1 npm package](https://www.npmjs.com/package/foundry-local-sdk/v/2.2.1).
It shows vendor terms and asks for consent before downloading. The Windows ML
license is linked from the setup and copied into `dist/licenses/dictation/windows-ml`.
The vendored Copilot SDK is MIT; its license is in `dist/licenses/copilot-sdk-LICENSE`.

Local model import uses `yauzl`, `pend`, and `buffer-crc32` under the MIT
license. Their licenses are in `dist/licenses/`.

## Microsoft Edge WebView2 SDK

The Windows browser host uses the Microsoft Edge WebView2 SDK. The application
distribution includes the SDK license and notices in
`dist/licenses/webview2/LICENSE.txt` and `dist/licenses/webview2/NOTICE.txt`.
The SDK package is available from
[NuGet](https://www.nuget.org/packages/Microsoft.Web.WebView2/).

## Playwright Core

The app uses `playwright-core` version 1.64.1 under the Apache License 2.0.
The package and its license file are included with the application.

## External video decoders

FFmpeg and FFprobe are separate, user-installed tools. Demo Creator does not
bundle, download, install, or redistribute these executables. Settings provides
links and instructions for obtaining a Windows build, then lets the author
select and verify the local files.

FFmpeg's license and linked libraries depend on the selected build. Some builds
include GPL components. Review the selected supplier's license, copyright, and
source notices. A recorded SHA-256 hash detects a changed file; it does not
establish the publisher's identity or replace a license review.

- Project and source: <https://ffmpeg.org/>
- Windows build links: <https://ffmpeg.org/download.html#build-windows>
- Licensing information: <https://ffmpeg.org/legal.html>

This notice describes the external decoder integration. It does not replace
the notices supplied with other application dependencies or assets.

## MXC process isolation

The Windows process-isolation integration uses `@microsoft/mxc-sdk` version
1.0.1 under the MIT license. The package and its dependencies are installed
with the application. Their license files remain with those packages.

## Local permission policy

The local permission evaluator uses `@open-policy-agent/opa-wasm` version
1.10.0 under the Apache License 2.0. The bundled evaluator's license is copied
to `dist/licenses/opa-wasm-LICENSE`.

The compiled permission policy includes the OPA WebAssembly runtime, built
with Open Policy Agent version 1.22.2, also under the Apache License 2.0.
The application does not need an OPA executable or a hosted policy service
to evaluate permissions.

- Evaluator source: <https://github.com/open-policy-agent/npm-opa-wasm>
- OPA source and license: <https://github.com/open-policy-agent/opa>
- Policy source: `policy/permissions.rego`

## Public suffix domain parsing

Site boundary checks use `tldts` and `tldts-core` version 7.5.4 under the MIT
license. Their license files are copied to `dist/licenses/tldts-LICENSE` and
`dist/licenses/tldts-core-LICENSE`.

