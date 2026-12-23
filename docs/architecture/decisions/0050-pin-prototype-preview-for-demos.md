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

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep the reviewed preview with the applied version and pin it from the Edition. | Plays the same preview that the author reviewed. Requires storage for one preview per applied version and a small interface to drive its interactions. |
| Rebuild the preview from the pinned source whenever the demo opens. | Saves preview storage. Playback then depends on the availability of the original Pack inputs and build tools. A change to tools can change what the audience sees. |
| Copy the Prototype into the Edition as new Pack components or widen `PackComponentRef`. | Reuses the Pack surface path but duplicates the simulation or gives a Pack reference two meanings. The Edition and the applied Prototype could diverge. |
| Follow the Prototype draft or latest applied version. | Requires no permanent pin. A later edit can change the stage or break a cue in an existing demo. |

## Decision

Keep the exact reviewed offline preview with the applied Prototype version.
Bind Apply approval to the review digest of the candidate, including the
preview and manifest bytes. Main checks the digest and commits the artifact
and version together. The Project owns the preview; Main resolves and
verifies it.

Start with forward-only rehearsal of reviewed actions in Story order.
Preflight in a disposable instance and rehearse in a fresh instance after
the check passes. The host enforces a script-only, opaque-origin sandbox
with no preload, app bridge, network, or navigation. Each instance has its
own typed channel. Timed choreography, recording, and rewind are later
work. Keep the live Browser for reference capture.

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
- [Architecture decision index](../overview.md#9-architecture-decisions)
