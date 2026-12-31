# Set up the Windows release

Use this guide to start the runnable Windows x64 ZIP. The ZIP contains Demo
Creator and its setup entry. Setup gets two vendor dependencies only after
you review their terms and consent.

## Before you begin

- Use Windows 10 version 1803 or later, or Windows 11, on x64.
- Keep the extracted folder writable. Do not run from inside the ZIP or put
  the extracted folder under `Program Files`.
- Use a connection to GitHub and the official npm registry. Setup checks
  archive and file hashes before installing dependencies. If npm is
  unavailable, setup uses Microsoft's public npm mirror with the same hash.
- The setup uses Electron's bundled Node runtime and Windows `tar.exe`. It
  does not require npm, Node.js, Python, administrator rights, or a Windows
  policy change.

## Extract and start Demo Creator

1. Extract the entire ZIP to a writable folder. Keep `Demo Creator.exe`
   and `resources` together.
2. Double-click `Demo Creator.exe`. It opens setup when dependencies are missing.
3. Choose **View vendor terms** to read the Copilot CLI, OneAuth, and Windows ML terms.
   Choose **Download and start** to accept the applicable terms and consent
   to the two downloads. Choose **Cancel** to stop without downloading.
4. Wait for setup to finish. It opens the authoring window automatically.
   Future runs use the installed files when their hashes still match.

The SDK and application are separate from the vendor runtime licenses. Setup
downloads only the pinned Copilot CLI `1.0.124-3` prerelease files and the
x64 Windows ML `2.4.89` DLL from the Foundry Local SDK `2.2.1` package.

## Verify the result

`Demo Creator.exe` opens after setup. For a separate check of the installed
dependencies without starting the application, run the repository command
`npm run verify:release -- <extracted-folder> --installed` from a source checkout.

## Build and check the release

On Windows x64, install Node.js 24 or later, Python 3, NuGet CLI, and
Visual Studio Build Tools with the Desktop development with C++ workload.
The release build does not need the developer's pinned Copilot cache.

```powershell
npm ci
npm run package:win:release
npm run test:release
npm run verify:release
```

To download and check both official archives through Electron's network stack
after building, run `npm run test:release-network`. This command downloads to
a temporary folder and deletes it afterward. It does not open a normal app
profile or accept vendor terms. The check follows GitHub's redirect and
compares both complete archive hashes.

The output is `release-public\Demo-Creator-0.1.1-win-x64.zip`. The package
command checks the unpacked output and ZIP inventory. The local
`npm run package:win` command keeps its existing bundled layout.

## If the task fails

If a download or integrity check fails, setup shows an error and does not
start the app. Check the network and retry setup; it downloads the missing
or changed dependency again. If Windows `tar.exe` is missing, install or
restore that Windows component. Do not run a script or executable from an
untrusted location.

## Next step

Open [Create and edit an M1 project with chat and canvases](./author-m1-projects.md)
to create a project and use the app.
