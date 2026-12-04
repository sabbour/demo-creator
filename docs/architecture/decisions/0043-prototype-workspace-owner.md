# ADR 0043: Give Prototypes their own workspace owner

**Status:** Accepted.
**Acceptance:** Planned.

## Context

The [Prototype agent](../../specs/prototype-agent.md) builds editable
simulations from exact versions of one or more Packs. Pack owners maintain the
input kits. Project owners author demos. A Prototype needs its own writable
draft and review workflow without permission to change either input Packs or
Project files.

## Options considered

| Option | Trade-off |
| --- | --- |
| Store the Prototype under a Pack. | Reuses the Pack workspace. A flow that uses several Packs has no natural home, and Prototype edits share a boundary with Pack authoring. |
| Store the Prototype under a Project. | Reuses Project ownership and navigation. Every Prototype needs a destination Project before authoring, even when the author only wants to explore a flow. |
| Give each Prototype a workspace owner. | Gives the draft, exact inputs, and review their own boundary. Requires a new owner service and worker adapter. |

## Decision

Use a Prototype owner with an app-owned local workspace. **New Prototype**
creates and registers that workspace before Director admits any work. The owner
stores the draft, Pack pins, checkpoints, and decisions. For each attempt,
Main records the exact owner lifetime, draft revision, and reviewed input.
An attempt writes to private staging, with read-only access to the selected
public Pack kits. Main applies an approved candidate to the bound draft.

Use the named session, admission, and recovery model from ADR 0042, with a
Prototype adapter in `DirectorAgentAdapterRegistry`. Keep native SDK child
tasks inside the exact worker session, using the task model in ADR 0035.
Child results return to their parent. The Prototype owner publishes approved
outputs through the existing Director dependency rules. Project and Pack
owners retain their accepted routing and write permissions. Director retains
Library functions.

An Edition pairs one exact Prototype version with its specific Demo. The
Edition stays Project-owned and keeps its Story under the
[Edition and Story models](../../specs/demo-authoring-pipeline.md#data-model).
The Prototype owner supplies the version; it does not own the Edition.

## Consequences

Authors can build and review a Prototype without changing a Pack or choosing
a destination Project. Prototype workers share Director admission and
per-attempt controls, but the Prototype owner must supply its own disclosures,
effects, and cleanup evidence. The
[Prototype specification](../../specs/prototype-agent.md#compose-a-screen-from-several-packs)
defines how exact Pack kits share a screen. Edition integration needs an
explicit version and screen reference; the current model uses Pack component
references and has no Prototype version field.

## Related decisions

- [ADR 0031: Versioned Pack consumer contract](./0031-versioned-component-pack-consumer-contract.md)
- [ADR 0032: Exact local Pack dependencies](./0032-pin-local-pack-dependencies.md)
- [ADR 0035: Native SDK child tasks](./0035-native-sdk-child-agent-tasks.md)
- [ADR 0042: Project and Pack worker sessions](./0042-director-worker-sessions.md)
- [Architecture decision index](../overview.md#9-architecture-decisions)
