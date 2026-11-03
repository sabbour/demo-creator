# Write Demo Creator documentation

Use this page when you add or change a specification, an architecture decision
record (ADR), or the architecture overview in this repository.

## Template source

The files in [templates](./templates/) are copied without changes from the
Agentweaver authoring guide:

- Source guide: `Q:\Copilot\repos\agentweaver-v1\.worktrees\docs-rewrite-specs-adrs-20261102\docs\authoring\README.md`
- Source templates: `docs/authoring/templates/` in the same worktree
- Source commit: `6fbb875f7`

Keep the template files byte-identical to that commit. Follow the source guide
for the full authoring rules. Do not edit a template to change a single
document; copy it, then tailor the copy.

## Choose one primary purpose

| Reader question | Use this template | Home in this repository |
| --- | --- | --- |
| How do I learn this by doing it? | [Tutorial or getting started](./templates/tutorial.md) | Not used yet |
| How do I complete this task? | [How-to](./templates/how-to.md) | Not used yet |
| What does this command, setting, field, or response mean? | [Reference](./templates/reference.md) | Not used yet |
| Why does this work this way? | [Explanation](./templates/explanation.md) | `docs/architecture/` |
| Why did this fail, and what can I safely do? | [Troubleshooting](./templates/troubleshooting.md) | Not used yet |
| How is this system structured, and what are its trade-offs? | [Architecture deep dive](./templates/architecture.md) | `docs/architecture/overview.md` |
| What behavior should change, and how will we know it works? | [Specification](./templates/specification.md) | `docs/specs/` |
| Why did we choose this architectural approach? | [Architecture decision record (ADR)](./templates/adr.md) | `docs/architecture/decisions/` |

Demo Creator has no shipped behavior, so it has no tutorials, how-to guides,
reference pages, or troubleshooting articles yet. Add them only after the
behavior they describe exists.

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

- Replace every uppercase placeholder marker from the template and remove all
  template author comments.
- Omit sections that don't help the reader. In the architecture overview,
  explain omitted or combined sections in a short tailoring note.
- Keep proposals distinct from implementation, testing, and deployment. In
  acceptance tables, use **Planned** until real evidence exists.
- Link specifications, ADRs, and the overview to each other instead of copying
  facts between them.
- Keep unknowns as explicit open questions.
- Write plain, precise technical English in active voice, following the
  Microsoft Writing Style Guide.
