# Third-party notices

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
