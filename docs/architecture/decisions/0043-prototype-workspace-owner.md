# ADR 0043: Keep Prototypes within their Project

**Status:** Accepted.
**Acceptance:** Planned.

## Context

The [Prototype agent](../../specs/prototype-agent.md) builds editable
simulations from exact versions of one or more Packs. A Project can contain
multiple Prototypes and their versions. Its Editions use those versions
in demos. This decision replaces the previous standalone Prototype owner
design with Project ownership.

## Options considered

| Option | Trade-off |
| --- | --- |
| Store Prototypes under a Project. | Keeps Prototypes and the Editions that use them in the same Project. Reuses Project Chat, task controls, and permissions. Authors choose a Project before creating a Prototype. |
| Give each Prototype a workspace owner. | Lets authors work outside a Project. Requires a separate owner and Director adapter, plus an ownership transfer or cross-owner link when an Edition uses the Prototype. |

## Decision

Keep Prototypes and their version histories in the owning Project. **New
Prototype** creates a draft within that Project. The Project agent starts the
Prototype agent as a native SDK child task in the Project's persistent
parent session, following ADR 0035. Main binds the task to the Project
lifetime, Prototype ID, draft revision, and reviewed inputs. The task writes
to private staging and reads the selected public Pack kits. Main applies
the approved candidate to the bound draft and records an immutable version.

[ADR 0042](./0042-director-worker-sessions.md) continues to apply to
Project and Pack workers. Director routes Prototype work through the
Project. It does not start Prototype workers or native Prototype tasks.
Director retains its Library functions.

The Project worker reports native Prototype child task status and results
through the
[shared Director reporting contract](../../specs/chat-and-agent-ui.md#chief-director-multi-worker-coordination--accepted).
Director displays Project status and per-Prototype status, bounded progress
and result summaries, and links to Project Chat and the exact Prototype.
Project Chat retains the full child task transcript and controls. The
monitor receives no transcript or raw child task output. This reporting
adds no Prototype owner or session.

An Edition pairs one exact Prototype version with its specific Demo. The
Edition stays Project-owned and keeps its Story under the
[Edition and Story models](../../specs/demo-authoring-pipeline.md#data-model).
The exact version comes from a Prototype in the same Project.

## Consequences

Authors can build multiple Prototypes without changing the source Packs.
Project Chat owns task status, review, Stop, and recovery. Main checks the
exact Prototype on each action so work on one draft cannot change another.
The [Prototype specification](../../specs/prototype-agent.md#compose-a-screen-from-several-packs)
defines how exact Pack kits share a screen. Edition integration needs an
explicit version and screen reference; the current model uses Pack component
references and has no Prototype version field.

## Related decisions

- [ADR 0031: Versioned Pack consumer contract](./0031-versioned-component-pack-consumer-contract.md)
- [ADR 0032: Exact local Pack dependencies](./0032-pin-local-pack-dependencies.md)
- [ADR 0035: Native SDK child tasks](./0035-native-sdk-child-agent-tasks.md)
- [ADR 0042: Project and Pack worker sessions](./0042-director-worker-sessions.md)
- [Architecture decision index](../overview.md#9-architecture-decisions)
