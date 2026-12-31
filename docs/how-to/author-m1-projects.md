# Create and edit an M1 project with chat and canvases

Use this guide to create a project, add references, plan an edition, and edit a
story with chat and canvases in the Demo Creator desktop app.

Demo Creator 0.1.0 is the published GitHub source release that contains the M1
and bounded M1b implementations. Version 0.1.1 is the next patch and targets a
runnable Windows x64 ZIP. Public Windows binaries remain gated pending
third-party distribution review, and hosted deployment is unreleased. These
steps cover building and running the source locally for authoring. They do not
describe playback, Pack Builder, live capture, or publishing.

## Before you begin

- Use Windows x64.
- The app supports a minimum window width of 640 CSS pixels, or the available
  display width if it is smaller. At 720 CSS pixels or less, Chat moves below
  the active editor. At wider widths, Chat sits beside it.
- Install Node.js `>=24` and npm.
- Install Python 3 and Visual Studio Build Tools with the Desktop development
  with C++ workload. The Windows source build uses `node-gyp` to compile the
  native app helpers and WebView2 host.
- Make the NuGet CLI available on `PATH`. The build uses it to download
  Microsoft Edge WebView2 SDK `1.0.4314.35` when the SDK is missing.
- Put the exact Copilot runtime build `1.0.124-3` at
  `%LOCALAPPDATA%\copilot-sdk\cli\1.0.124-3`. The build requires its pinned
  files and SHA-256 values; see the [Copilot SDK provenance
  record](../../third-party/copilot-sdk/PROVENANCE.md). This build input is already required on the machine; scripts/prepare-vendored-copilot-sdk.mjs verifies it but does not download it.
- To generate a draft or send a chat request, sign in with the stored Copilot
  user account. The app does not accept a token or use `gh` sign-in as a
  fallback.
- Choose a project folder where you can create `demo.yaml` and a `references`
  folder. The app does not overwrite an existing `demo.yaml`.
- The app copies imported media into the project. For HTTP(S) links, it reads
  only safe public metadata and an optional thumbnail when you add the link. It
  does not read full page content.

## Start the app and create a project

1. In PowerShell, install the packages and start the desktop app from the
   repository:

   ```powershell
   npm install
   npm run build
   npm start
   ```

2. Use the custom title bar to minimize, maximize, restore, or close the
   window. It shows Demo Creator branding and the open project name. Use the
   workspace command area below it for **New project** and **Open**. Project
   edits save automatically. The command area shows the save state and any
   operation status or error. The app checks your stored Copilot sign-in and
   available models each time it starts. While it checks, the Copilot icon
   shows a sync badge. A green checkmark-circle means Copilot is ready. A
   yellow warning triangle means there is an issue. Select the icon in the
   Chat header to open **Settings** and read the full status. Select
   **Check Copilot** there to retry or refresh. The check sends no project
   content. Settings is available before and after you open a project. If
   Copilot blocks generation, the edition also shows the reason beside
   **Generate draft**.
   The blank title-bar area is intended for dragging, and the native frame
   supports resizing. Direct Windows acceptance for dragging, Snap Layout
   hover, and title-bar double-click is pending.

3. If you close the app with unsaved edits, choose **Save**, **Discard**, or
   **Cancel**. **Cancel** or a failed save keeps the window open with your
   edits. If chat or canvas metadata is not saved, choose **Retry save and
   close** or **Cancel**; the app does not offer **Discard** for this state.
   If an external project change blocks the metadata save, cancel the close,
   select **Reload**, and check that the project and chat context remain
   available. An active save finishes before the app closes. The title-bar
   close button and native close events use the same flow. The **Alt+F4** path
   still needs manual Windows acceptance.

4. Select **New project** in the workspace command area. On the welcome
   screen, select **Create a project**. Enter a project name and description,
   then select **Choose folder**.

5. Choose an existing folder for the project. The app creates and saves
   `demo.yaml` in that folder.

6. Edit project details or the story plan. The app saves those changes
   automatically. Wait for the save state to show that the project is saved.
   If another app changes `demo.yaml`, reload the project before you continue.

## Find a recent project

1. When the app starts, it shows **Recent projects** on the welcome screen.
   The app does not open a project automatically. Each row shows the project
   name and full path.

2. Select a project row to open it. The app validates it before switching from
   the current project. If you have unsaved edits or pending chat or canvas
   metadata, the existing confirmation and save steps still apply.

3. Select **Remove from recent projects** to forget a project. This removes
   only its list entry. It does not open, save, change, or delete the project,
   its files, or its chat and canvas state. To see the project in the list
   again, open it.

4. If the recent list cannot be read, the app shows an error instead of an
   empty list. You can still create or open a project. The app does not change
   the saved list when it cannot read it.

## Add project references

1. Select **References** in the project navigation.

2. Enter an HTTP or HTTPS URL in **Add a file or link**, then select **Add**.
   You can also paste a URL, image, or text, drop files on the input, or select
   **Browse** to choose files.

3. Supported files include PNG, JPEG, WebP, SVG, MP4, WebM, Markdown (`.md` or
   `.markdown`), plain text (`.txt`), and Word (`.docx`). The app copies each
   file into the project and assigns it a new filename. `.doc` is not
   supported.

4. The app saves imported references automatically before automatic
   enrichment starts. If automatic enrichment is off or suspended, no model
   request runs. Select **Generate reference details** to start a one-time
   request; confirm the send when prompted.

5. Select **Edit** to change a reference title, notes, or link. To remove a
   reference, first unlink it from every edition. Then select **Remove**.
   Removal saves the reference record change automatically; it does not
   guarantee immediate deletion of the copied file. The app keeps files
   needed by other references or available editor Undo/Redo. A failed save
   preserves previously saved media. Reopening clears editor Undo/Redo, but
   a removed reference's file can remain after reopen and later saves.
   Eventual automatic cleanup is not defined. See the
   [retention and cleanup limits](../specs/demo-authoring-pipeline.md#failure-and-recovery).

6. Select **Preview** to view saved local media. The app converts SVG to an
   inert PNG for preview. For a saved link, select **Preview metadata** to
   inspect its saved details. The preview shows a verified local thumbnail
   when available and reports when none was saved or the thumbnail is
   unavailable. If sign-in is needed, it shows **Needs sign-in to read**. The
   app does not read authenticated page content. If you edit the URL, the
   preview does not show the old metadata or thumbnail for the new URL. It
   labels the saved metadata as belonging to a different link. The preview uses
   only saved details and a local thumbnail; it does not open or fetch the link,
   read page content, send a chat request,
   or run enrichment. Select **Open link** separately to open the saved link in
   your browser.

## Set up an Azure Narration voice

Use **Settings > Narration** to choose a voice for exported demos. **Voice
input** controls local dictation and has separate settings.

1. Install the Azure command-line interface (CLI). In PowerShell, run
   `az login`, then use `az account set --subscription <subscription-id>` to
   select the subscription that contains your existing Speech or Foundry
   resource. Replace `<subscription-id>` with the subscription ID. The account
   needs permission to read the resource and synthesize speech in Azure public
   cloud.

2. Open **Settings > Narration**. Enter the full Azure resource ID, the
   resource's region, and a voice short name available in that region.

3. Select **Check account**. Review the account, tenant, user ID (principal)
   and subscription. If the account is wrong, switch accounts in the Azure
   CLI and select **Check account** again.

4. Read the fixed sample and cost notice. Select **Test voice** to send the
   sample to Azure Speech with the displayed account. The request can incur
   charges. Select **Play sample** to listen, then select **Save**. The app saves the
   tested identifiers in `app-settings.json`; the Azure credential stays in
   the main process. A failed test or save keeps the previous saved selection.

5. After restarting the app, select **Check account**, then **Test voice**
   before using Narration. A successful test of the unchanged saved selection
   makes the voice ready immediately. After changing the selection, test it
   and select **Save**. If you switch Azure accounts, check the account and
   test the voice again. An account mismatch clears the earlier test approval.

Leaving Narration cancels the request and stops playback. If Azure Speech
is still stopping, wait before you retry. If the message persists, restart
Demo Creator. For other errors, follow the instructions beside the controls.

## Plan an edition

1. Select **Add edition** beside **Editions**. Enter the edition name and
   optional description.

2. Select project references to link them to the edition. The edition stores
   their IDs; it does not own the reference records.

3. Add cues and enter narration. Each cue has an **Actions** section. Select
   **Add action** inside that cue, choose an action kind, and enter a summary.
   Enter a target when the action needs one. Select **Edit action** to change
   an action.

4. Use the up and down buttons to change cue and action order. Remove a cue or
   action when it is no longer needed.

5. The app saves your edits automatically. Wait for the save state to show
   that the project is saved. Then select **Mark reviewed**. The plan needs at
   least one cue, narration for every cue, and a summary for each action. The
   readiness message names any missing item and links to the first field to
   fix. Editing a cue, action, or reference link returns the edition to Draft.

## Generate and apply a draft

1. Wait for the project description to save. The app saves edits automatically.
   A draft request uses only that saved description, fixed app instructions,
   and the M1 output schema.

2. Wait for the startup Copilot check to finish. If the Chat header shows a
   yellow warning triangle, open **Settings** and select **Check Copilot** to
   retry. Read the status, then choose a model from the available list in the
   edition editor or chat panel.

3. Open an edition and select **Generate draft**. The app sends one request
   with only the saved project description. It shows a separate chat message
   with the disclosure `Sent: project description only`. It does not open a
   consent dialog.

4. Select **Review changes** in the chat message to open the edition's
   Editor. Review the grouped **Before** and **Proposed** values in the change
   review panel. Use **Filter changes** to find an entry. Select **Discard** to
   leave the saved project unchanged. Select **Apply changes** to save the
   proposed story. The edition stays in Draft state.

5. If you edit and save the story after the comparison, the first
   **Apply changes** refreshes the comparison but does not save the proposed
   story. Review the new comparison, then select **Apply changes** again to
   apply it. This refresh works only for the same project while its saved
   description stays unchanged. Mark the saved plan reviewed as a separate
   step.

## Use chat and canvases

1. Open a project. Use the left navigation or a chat link to open project
   details, references, or an edition. Both paths use the same editor. A chat
   link can also select a cue or action.

2. In the chat panel, select an edition and a model. Enter a request. To add
   reference context, use **Choose context and draft actions**, then select
   **Mention an edition or reference…**. You can also select
   **Include content in chat Send** on a reference row.

3. Check the composer context before you send. It shows the selected edition
   and any selected References, plus whether each Reference contributes saved
   notes, retained file content, or its exact saved URL. The request also
   includes the saved story for each selected edition. A Reference mention adds
   context only. It does not change edition links. Unselected references,
   other editions, and canvas state are not added. The app does not fetch a
   page when you send a link. A URL or path already in your message or story
   is sent as text; the app does not open it.

   Chat cannot send retained video content. Use saved video notes instead.
   Chat can send retained `.docx` content only with `gpt-6.1-sol`. If that
   model is not available, remove the `.docx` content selection or use saved
   notes.

4. Select **Send** to send the request and context shown above to the selected
   model. This starts the request immediately; no additional confirmation
   appears. After the response, expand **Request details** to inspect the exact
   prompt, instructions, response schema, and any supplied reference content.
   These details do not apply the proposed changes.

5. Review the proposed changes in the chat panel. Use a cue or action link to
   open that item in the shared Editor. Select **Review changes** to open the
   grouped, filterable review panel. Select **Discard** to leave the saved
   story unchanged. Select **Apply changes** to save the reviewed story to
   `demo.yaml`; the edition returns to Draft.

6. Select **Undo changes** to undo the last applied story change. Undo is
   available only while the saved project has not changed. A later project
   edit or save makes that undo unavailable.

7. Use the **Editor** and **Browser** tabs to switch between the edition
   editor and an open browser. The app saves the chat history and canvas
   context in local app data, separate from `demo.yaml`. Reopening a project
   restores that context. Historical cards are inactive; the app does not
   replay their actions or resend their requests. You can keep using the
   editors from navigation when Copilot is unavailable.

## Verify the result

Confirm that the project folder contains `demo.yaml`. If you added local
media, confirm that the files are under `references/`. Reopen the project to
check that names, links, cue order, action order, review state, chat history,
open canvases, and selected items remain unchanged.

Run the local checks from PowerShell when you change the app:

```powershell
npm run typecheck
npm test
npm run build
npm run smoke:electron
```

The Electron smoke uses the real renderer, preload, IPC, and project store. It
stubs native dialog choices and uses local deferred model fixtures. It uses an
isolated project under `test/.electron-smoke-workspace/` and removes that
project after the run. A fake SDK checks startup status, an unavailable result,
Settings retry, and readiness after a later renderer startup. It checks the
status icons, labels, and focus. The smoke does not check a real Copilot
sign-in, call a live model, or send project data. It also checks the custom
controls, close decisions, native close event, and active chat/canvas layout at
640, 720, 800, and 1280 CSS pixels. A manual Windows check still needs to
confirm dragging, Snap Layout hover, title-bar double-click, and **Alt+F4**.

## If the task fails

- **The project changed outside the app:** Select **Reload** and review the
  disk version. Reloading discards local unsaved project edits. If chat or
  canvas metadata is pending, cancel any close prompt first. Reload preserves
  the external project file and recovers the local chat and canvas state.
- **The project cannot save:** Read the validation message. Fix the project
  data or media file it names, then wait for the app to save again.
- **A reference cannot be removed:** Unlink it from every edition, then
  remove it. Removal saves automatically.
- **Copilot is not ready:** Select the Copilot icon in the Chat header to open
  **Settings**. Read the connection status and select **Check Copilot** to
  retry. If generation is blocked, the edition shows the reason beside
  **Generate draft**. A `gh` login or token environment variable does not
  provide a fallback.
- **A draft request fails:** Read the displayed error. The app does not select
  another model automatically, and the saved plan remains unchanged. Keep
  authoring manually or try again after the reported connection or model issue
  is resolved.
- **Local diagnostics:** For a failed Copilot session creation or send, the app
  writes a record to `diagnostics/copilot.jsonl` in its user data folder.
  Records contain the time, operation, app-generated request ID, and supported
  structured error codes and HTTP status values when available. They do not
  contain the SDK error message, model, prompt, headers, or URLs. The file is
  limited to 1 MiB; the app clears it before the next record would exceed that
  limit. If a write fails, the app shows a fixed warning. A request error can
  also report that the write failed or is still pending. Pack Creator keeps its
  fixed request failure notice and shows the warning separately.
- **A description-only draft is stale:** If you edit and save its story in
  Demo Creator, the first **Apply changes** refreshes the comparison and does
  not save the proposed story. Review the refreshed comparison and select
  **Apply changes** again. The app rejects the draft if the project or its
  saved description changed.
- **An ordinary chat or batch proposal is stale or invalid:** The app rejects
  the proposal and keeps the saved story. Reload the project if another app
  changed `demo.yaml`. Then prepare a new request.
- **Chat or canvas state does not save:** If the app says the project saved but
  chat state did not, the story is already in `demo.yaml`. Select **Retry
  saving chat and canvas state**. This saves local history and canvas context;
  it does not repeat the project save or send a model request. If the project
  changed outside the app, cancel the close prompt and select **Reload** to
  recover the metadata without replacing the external YAML.

## Next step

Read the [M1 authoring requirements and data model](../specs/demo-authoring-pipeline.md#m1-scope-and-approved-choices),
the [M1b chat and canvas contract](../specs/chat-and-agent-ui.md#m1b-foundation-and-later-capabilities),
the storage rules in [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
