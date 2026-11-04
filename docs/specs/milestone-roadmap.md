# Specification: Demo Creator milestone roadmap

**Status:** Approved.

This roadmap is for the Demo Creator team. It defines the proposed order and outcomes for the minimum lovable product. Acceptance criteria remain Planned until implementation evidence exists.

## Problem and goals

The product has several connected capabilities: demo authoring, reusable Packs, playback, films, hosted sites, and delivery. A milestone roadmap gives the team a clear order for these capabilities and their dependencies.

The roadmap must support a working authoring experience first. It must also define the Demo and Pack data contracts before implementation depends on them.

## Non-goals

- This roadmap does not set dates or estimate effort.
- It does not claim that any planned capability is implemented, tested, released, or deployed.
- It does not expand the first Pack beyond selected screens in the real Azure portal.
- It does not require a remote Pack registry or team synchronization service.
- It does not define detailed behavior that belongs in the linked specifications.

## Intended behavior and requirements

### Content-model specifications

Before M1 implementation, update the [demo authoring pipeline specification](demo-authoring-pipeline.md) to define the Demo model and schema. The schema must represent a demo and its components, their fields, and their relationships. It must cover the project and edition boundary, references, story, actions, and the component model used by authoring and playback. It must define how a Demo refers to reusable Pack components.

Before M2 Pack implementation, create a template-based Pack format specification linked to the [product Packs specification](product-packs.md). Define the Pack manifest, required fields, stable identifiers and version rules, reusable components and assets, fixtures and stable targets, captures and provenance, tests and fidelity results, license and source references, validation and compatibility rules, and ZIP/Git import and export rules.

The Demo and Pack schemas must define how a Demo component refers to a compatible Pack component, including version and validation behavior. Record unresolved product decisions as open questions in the relevant specifications. Approve each specification before implementation relies on its contract.

### M1 — Authoring workspace

M1 delivers project and edition authoring. Users can describe a demo, add source references, and review the planned story and actions. A project has one References area. Editions can link to project references. References guide visual fidelity; they do not add story content or actions. M1 does not include playback.

### M2 — Capture, Packs, and preview

M2 delivers a standalone Pack Builder and shared Pack library, the first generated Azure portal Pack, and the first playable demo preview. Build the capture agent and Pack Builder before creating the first Pack. Treat the following as ordered internal checkpoints, not separate releases:

1. Approve the Pack format specification and its compatibility contract with the Demo schema.
2. Build the standalone Pack Builder and shared library. Prompt-led creation from Pack-owned references is the primary workflow.
3. Build the capture agent and create the first Pack for selected screens in the real Azure portal. Require deterministic fidelity tests and author acceptance before the Pack version is available in the library.
4. Add the accepted Pack to a project as a reference and create the first playable demo preview.

Each Pack must have its own preview in Pack Builder. The author must be able to inspect component appearance and try its controls and interactions before accepting a component or Pack version. This Pack preview is separate from previewing a complete demo. Pack preview must not perform live service actions or mutate a source system.

Keep live capture read-only by default. Require approval for mutations and preserve source provenance and redaction rules. The Azure portal Pack is limited to the selected screens.

### Pack Exchange — follow-on milestone

After M2, add ZIP import and export, Git import, and publishing a Pack as a Git repository. Validate imported Packs against the approved Pack format and fidelity rules. Require approval before publishing a repository. If hosted delivery needs repository-backed Packs, complete Pack Exchange before that hosted milestone.

### M3 — Live Presenter

Add live, interactive playback of the approved demo flow, with safe navigation, recovery, and clear behavior when a target page differs from the Pack.

### M4 — Films

Let users create, review, and export a film from an approved demo flow.

### M5a — Hosted Site

Let users host and share a demo site with agreed sign-in and access controls. Define the site lifecycle and ownership before release. If the hosted build uses repository-backed Packs, it depends on Pack Exchange.

### M5b — Delivery

Support remaining delivery routes, such as downloadable artifacts and connected destinations. Require explicit connection setup and per-action approval where needed.

## Contracts and boundaries

- The Demo schema is the contract for a demo and its components. The Pack schema is the contract for reusable Pack content. The linked specifications define their compatibility.
- A Pack Builder is a standalone workspace. It does not require an open demo project.
- A Pack owns its references. The project References area remains separate, and editions link to project references. Adding a Pack to a project does not move or replace project references.
- Pack preview is for isolated review of Pack components. Demo preview is for the complete demo flow.
- Pack preview does not authorize actions on a live service. Capture and other actions that can change data use the approval rules in the [live capture browser specification](live-capture-browser.md).
- Detailed playback, film, delivery, connection, and quality rules remain in the [playback and stage mode](playback-and-stage-mode.md), [render and delivery](render-and-delivery.md), [setup and connections](setup-and-connections-wizard.md), and [quality gates](quality-gates.md) specifications.

## Failure and recovery

- If a Pack fails a deterministic test or author review, do not add that version to the shared library.
- If an imported Pack fails format or fidelity validation, do not add it to the library.
- If a Pack or Demo does not meet its approved schema, report the validation failure and do not accept it as valid input to the next milestone.
- Do not perform live service actions from Pack preview.
- An approval for an external action applies only to the action and resource shown to the user. If either changes, request approval again.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| The Demo schema represents a demo and its components, fields, and relationships. | Validate representative Demo examples against the approved schema. | Planned |
| The Pack schema defines reusable components and how Demos refer to compatible Pack versions. | Validate Pack and Demo examples, including incompatible versions and missing components. | Planned |
| M1 supports project references linked to editions without adding story or actions. | Create and edit project references; confirm story and actions stay unchanged. | Planned |
| M1 supports authoring and review without playback. | Create a project and edition, then inspect the planned story and actions. | Planned |
| Pack Builder works without an open demo project and uses prompts and Pack-owned references as its primary creation path. | Create a Pack from the app without creating or opening a demo project. | Planned |
| Authors can preview Pack appearance and exercise component controls and interactions in isolation. | Preview a Pack component and verify that no live service action or mutation occurs. | Planned |
| The first Azure portal Pack passes deterministic tests and author acceptance before it is added to the library. | Run the Pack's fidelity tests and confirm that failed or unaccepted versions are not available for projects. | Planned |
| A project can use an accepted Pack and create a playable demo preview. | Add a Pack to a project and run the first complete preview. | Planned |
| ZIP/Git import and export and repository publishing follow the approved Pack format. | Test valid and invalid archives and Git sources; confirm invalid imports are rejected and publishing needs approval. | Planned |
| Later milestones keep their defined boundaries and dependencies. | Verify each milestone against its linked specifications before release. | Planned |

## Rollout and compatibility

Deliver M1 before M2. Approve the Demo schema before M1 implementation depends on it. Approve the Pack format and the Demo-to-Pack compatibility contract before M2 implementation depends on them. Keep M2's internal checkpoints in order and release M2 only after the first playable demo preview.

Deliver Pack Exchange after M2. It may proceed separately from live presentation and film work. If hosted delivery needs repository-backed Packs, complete Pack Exchange before M5a. Do not add a schedule or date estimate until dependencies and acceptance criteria are agreed.

## Open questions and decisions

- Which Azure portal screens are in the first Pack?
- What exact component and version compatibility rules will the Demo and Pack schemas use?
- What schema and format versioning rules will the Pack specification require?
- What detailed fidelity and interaction checks will determine Pack acceptance?
- Does hosted delivery require repository-backed Packs, or can it use another approved source?
- What connection and approval details are required for later delivery routes?

The linked specifications must resolve these questions before implementation depends on the affected behavior.
