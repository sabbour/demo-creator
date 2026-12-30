# ADR 0050: Pin the applied Prototype preview for demos

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Authors use Packs to build interactive screens in a Project, then apply
a Prototype version. They need to use those same screens in a demo. Today
[Apply](../../../src/main/prototype-workspace.ts) saves the version's source
and Pack pins but does not keep the candidate's offline preview. The
[Edition and Story models](../../specs/demo-authoring-pipeline.md#data-model)
have no Prototype version pin, and `PackComponentRef` points to a reusable
Pack component, not a screen in an applied Prototype.

The demo needs to play and record the same local simulation. Editing the
Prototype draft must leave earlier demos unchanged. Existing M1 Editions
must remain readable without migration.
Written cues already describe what an author wants to show. They do not
identify executable controls. The same pin must support generation from
those cues or a new Chat prompt without changing the saved stage.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep the reviewed preview with the applied version and pin it from the Edition. | Plays the same preview that the author reviewed. Requires storage for one preview per applied version and a small interface to drive its interactions. |
| Rebuild the preview from the pinned source whenever the demo opens. | Saves preview storage. Playback then depends on the availability of the original Pack inputs and build tools. A change to tools can change what the audience sees. |
| Copy the Prototype into the Edition as new Pack components or widen `PackComponentRef`. | Reuses the Pack surface path but duplicates the simulation or gives a Pack reference two meanings. The Edition and the applied Prototype could diverge. |
| Follow the Prototype draft or latest applied version. | Requires no permanent pin. A later edit can change the stage or break a cue in an existing demo. |
| Generate a new application or infer selectors from written cues. | Accepts broad input but cannot identify the reviewed controls or guarantee that the same interaction runs after a later edit. |

## Decision

Keep the exact reviewed offline preview with the applied Prototype version.
Bind Apply approval to the review digest of the candidate, including the
preview and manifest bytes and exact Pack versions. Main checks the digest
and commits both artifacts and the version together. The Project owns the
artifacts; Main resolves and verifies them. The manifest declares an
initial screen and screen-local controls and interactions, action kinds,
bounded input rules, and destinations. Each screen's `controls` entries
declare `target` and `kind`. Interaction IDs are unique within their screen;
optional `input` declares `type: string|number|boolean`, optional `required`,
and optional `enum` of values matching that type. The host uses this bounded
descriptor, not a general schema interpreter; the manifest is independent of
Project data. The Edition stores `prototypeVersionRef:
{projectId,prototypeId,revision,contentHash}`; `revision` is the applied
version revision and `contentHash` is the approved review digest. A cue
stores `prototypeScreenId`; a targeted action stores `target` and
`prototypeInteraction: {interactionId,input?}`. A hold stores neither.
The revision is a positive integer; the digest is a lowercase 64-character
SHA-256 hash. A copied cue can omit an unresolved screen in a draft; every
cue must resolve before review or rehearsal.
These fields are the shared contract for manual editing, generation, and
execution. See [the data model](../../specs/demo-authoring-pipeline.md#data-model)
and [the manifest and execution contract](../../specs/prototype-agent.md#make-a-demo-from-a-prototype-version--proposed).

Start with forward-only rehearsal of reviewed actions in Story order.
Preflight in a disposable instance and rehearse in a fresh instance after
the check passes. The host enforces a script-only, opaque-origin sandbox
with no preload, app bridge, network, or navigation. Each instance has its
own typed channel. Replay discards the instance and starts fresh at the
initial screen; it is not rewind. Timed choreography, recording, and
rewind are later work. Keep the live Browser for reference capture.

Generate an ordered action proposal from existing written cues or a new
Chat prompt, using the pinned interaction catalog. Existing narration,
cue order, and IDs are preserved; old action descriptions are intent, not
commands. An ambiguous cue asks for a choice. Manual editing remains
available when generation fails. A stale or rejected proposal writes no
Story data. See the [generation contract](../../specs/demo-authoring-pipeline.md#generate-demo-actions-from-written-cues--proposed).

Use the serialized, version-checked `ProjectStore` save path to create an
Edition with one exact version pin and its own Story. Creation needs a Pack
link. An existing Edition keeps working after the last link is removed.
Leave M1 Edition files and `PackComponentRef` unchanged. The
[Prototype specification](../../specs/prototype-agent.md#make-a-demo-from-a-prototype-version--proposed)
defines creation, target validation, and recovery.

## Consequences

An Edition does not need a second stage build or a fresh Pack lookup.
Preview storage grows with applied versions, not with the number of Editions
that use them. The Project must retain each pinned preview. Existing
Prototype versions without a demo-ready preview remain readable. Authors
apply a new demo-ready version to use those screens in a new Edition.

If the required preview or interaction interface is unavailable, the
Edition remains readable but cannot rehearse. Main does not substitute
another version. Later recording uses the same interaction interface.

## Related decisions

- [ADR 0001: Compile one Story to the site and film](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0009: Store M1 Projects in YAML](./0009-m1-project-file-layout.md)
- [ADR 0043: Keep Prototypes within their Project](./0043-prototype-workspace-owner.md)
- [Issue #64: Make a demo from an applied Prototype version](https://github.com/sabbour/demo-creator/issues/64)
- [Issue #26: Make Component Packs usable by Project agents](https://github.com/sabbour/demo-creator/issues/26)
- [Architecture decision index](../overview.md#9-architecture-decisions)
