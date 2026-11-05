# Write Demo Creator documentation

Use this page when you create or change product documentation in this
repository. It explains how to choose a template, where each document belongs,
and how to maintain specifications, ADRs, and the architecture overview.

## Template source

The eight files in [templates](./templates/) are unchanged copies from the
Agentweaver authoring guide at source commit `6fbb875f7`.

Keep the template files unchanged. This page contains the authoring rules for
this repository. Do not edit a template to change a single document; copy it,
then tailor the copy.

## Choose one primary purpose

| Reader question | Use this template | Home in this repository |
| --- | --- | --- |
| How do I learn this by doing it? | [Tutorial or getting started](./templates/tutorial.md) | Not used yet |
| How do I complete this task? | [How-to](./templates/how-to.md) | `docs/how-to/` |
| What does this command, setting, field, or response mean? | [Reference](./templates/reference.md) | Not used yet |
| Why does this work this way? | [Explanation](./templates/explanation.md) | `docs/architecture/` |
| Why did this fail, and what can I safely do? | [Troubleshooting](./templates/troubleshooting.md) | Not used yet |
| How is this system structured, and what are its trade-offs? | [Architecture deep dive](./templates/architecture.md) | `docs/architecture/overview.md` |
| What behavior should change, and how will we know it works? | [Specification](./templates/specification.md) | `docs/specs/` |
| Why did we choose this architectural approach? | [Architecture decision record (ADR)](./templates/adr.md) | `docs/architecture/decisions/` |

The [M1 authoring guide](../how-to/author-m1-projects.md) describes the
implemented behavior in the current worktree. Add tutorials, reference pages,
and troubleshooting articles only after the behavior they describe exists.

## Homes in this repository

- **Specifications:** `docs/specs/<descriptive-name>.md`, copied from
  [specification.md](./templates/specification.md). New specifications start
  with **Status: Proposed**.
- **ADRs:** `docs/architecture/decisions/NNNN-descriptive-decision.md`, copied
  from [adr.md](./templates/adr.md), titled `# ADR NNNN: ...`. Use the next
  unused four-digit number. Never renumber an ADR.
- **Architecture overview:** [docs/architecture/overview.md](../architecture/overview.md),
  copied from [architecture.md](./templates/architecture.md) and tailored with
  the arc42 12-section model. Section 9 of the overview indexes every ADR with
  its actual status.

## Rules that apply to every document

- Create every new document from the matching template above. When you change
  an existing document, keep the rules and structure that still apply to it.
- Replace every uppercase placeholder marker from the template and remove all
  template author comments.
- Omit sections that don't help the reader. In the architecture overview,
  explain omitted or combined sections in a short tailoring note.
- Keep proposals distinct from implementation, testing, and deployment. In
  acceptance tables, use **Planned** until real evidence exists.
- Link specifications, ADRs, and the overview to each other instead of copying
  facts between them.
- Keep unknowns as explicit open questions.
- Invoke and use the `simple-technical-english` skill for all documentation,
  including specifications and ADRs.
- When reviewing designs or changes, invoke and use the `ponytail-review`
  skill. This does not add a review gate. If a required skill is unavailable,
  report that it did not run.
- When describing a demo, distinguish Demo Creator's own status from the
  maturity of the depicted experience. Do not add repeated caveats solely
  because the experience is aspirational, in preview, or a prototype. Keep
  qualifiers needed for accuracy or safety.
- Write plain, precise technical English in active voice, following the
  Microsoft Writing Style Guide.

## Specifications and ADRs

- When a product capability or behavior is proposed or changed, the Lead
  creates or updates a specification from
  [the specification template](./templates/specification.md). Update the
  existing specification when it covers the same scope instead of creating a
  duplicate. Describe intended behavior, not shipped behavior.
- When a consequential architectural approach is proposed or decided, the Lead
  creates or updates an ADR from [the ADR template](./templates/adr.md). Use
  the next unused four-digit number in `docs/architecture/decisions/`; never
  renumber an existing ADR. A routine change that makes no architectural
  choice does not need an ADR.
- Start specifications and ADRs as **Proposed**. Change their status only
  when the proposal is approved or the decision is made. An accepted
  specification or ADR does not mean that its behavior is implemented, tested,
  released, or deployed. Keep acceptance criteria **Planned** until evidence
  exists.
- Link each relevant specification, ADR, and architecture overview. Update the
  canonical document when a proposal or decision changes; do not rely on chat,
  memory, or work history as its record.
- Before approving proposal or architecture work, check the relevant documents
  for the correct template, complete placeholders and removed author comments,
  accurate status, and valid links.

These proposal and decision rules do not require product documentation for
routine session logs, agent history, or runtime notes.
