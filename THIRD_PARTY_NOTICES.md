# Third-party notices

## Microsoft Edge WebView2 SDK

The Windows browser host uses the Microsoft Edge WebView2 SDK. The application
distribution includes the SDK license and notices in
`dist/licenses/webview2/LICENSE.txt` and `dist/licenses/webview2/NOTICE.txt`.
The SDK package is available from
[NuGet](https://www.nuget.org/packages/Microsoft.Web.WebView2/).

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

The process-isolation runner uses `@microsoft/mxc-sdk` version 1.0.1 under
the MIT license.
