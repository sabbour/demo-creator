# ADR 0051: Render the pinned Stage with timed Speech audio

**Status:** Proposed.

## Context

An author wants a video of the interactive demo they reviewed. Rehearsal
advances on a key press. A video needs a clock instead. A cue can contain
several actions, and a change of voice can move a word without changing
the Story. Starting all actions at the cue boundary loses that connection.

## Options considered

| Approach | Trade-off |
| --- | --- |
| Record the author's window during rehearsal. | Little new playback code, but the recording depends on key presses, window size and other visible controls. |
| Build a separate scene renderer and estimate speech duration. | Easy to schedule, but it duplicates the reviewed interface and cannot follow pauses in the actual recording. |
| Drive a fresh copy of the pinned Stage from measured word times. | Reuses the reviewed interactions and isolates capture. The host must match actions to words and control motion while it captures frames. |

## Decision

Use the third approach for [local MP4 export](../../specs/render-and-delivery.md#local-mp4-export).
The Electron main process (Main) owns one export job, its immutable inputs,
temporary files and destination. It loads the saved Edition and verifies
the applied preview and manifest. The capture host uses the same sandbox,
interaction checks and pointer and typing code as rehearsal, with a
[frame clock](../../specs/playback-and-stage-mode.md#timed-prototype-playback).
It receives no app credentials or file access.

Keep [Speech settings and synthesis](../../specs/setup-and-connections-wizard.md#narration-in-settings)
in Main. The existing Decision connection tests a model with an API key.
For Speech, use the author's Azure command-line interface (CLI) sign-in
with Microsoft Entra ID. This keeps key entry out of the renderer and
ties the request to the chosen resource. The [cue audio contract](../../specs/demo-authoring-pipeline.md#speech-audio-for-local-export)
passes audio and word times together. Main schedules both tracks from
those same results. Silent export needs neither an Azure account nor audio.

## Consequences

Authors can export older reviewed demos without changing the project
format. They choose word positions for actions that have no saved timing.
Those choices last for one job. A new synthesis requires a new mapping.
Frame capture can take longer than playback, but a slow encoder does not
move an action relative to a spoken word.

## Related decisions

- [ADR 0001: One Story source](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0006: Frame-driven motion](./0006-frame-driven-zoom-and-virtual-cursor.md)
- [ADR 0007: Service identities](./0007-connections-wizard-and-least-privilege-identities.md)
- [ADR 0015: Local video tools](./0015-windows-video-tool-path-boundary.md)
- [ADR 0050: Applied preview pin](./0050-pin-prototype-preview-for-demos.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
