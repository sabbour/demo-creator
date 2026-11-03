# Repository instructions

## Documentation

- Every contributor, including every Squad member, must follow
  [the documentation authoring guide](docs/authoring/README.md) when creating
  or changing product documentation.
- Create each new document from the matching template in
  `docs/authoring/templates/`. Do not edit the shared templates. For an
  existing document, preserve its applicable template structure and rules.
- Replace template markers and remove author comments. Tailor or omit sections
  that do not help the reader, as the authoring guide describes.
- Do not use chat, memory, or work history as a substitute for a product
  specification or architecture decision record.

## Proposals and architecture decisions

- When product behavior or a capability is proposed or changed, the Lead
  creates or updates its template-based specification. Update the existing
  specification when it covers the same scope instead of creating a duplicate.
- When a consequential architectural approach is proposed or decided, the Lead
  creates or updates a template-based ADR. Use the next unused number and never
  renumber existing ADRs. A routine change that makes no architectural choice
  does not need an ADR.
- Keep proposals distinct from implementation, testing, release, and
  deployment. New specifications and ADRs start as **Proposed**; change their
  status only when the proposal is approved or the decision is made. Use
  **Planned** for acceptance criteria until evidence exists.
- Before approving proposal or architecture work, check that the relevant
  documents use the correct templates, have no remaining placeholders or
  author comments, use accurate statuses, and link to related documents.
- These rules apply to product documentation, not routine session logs, agent
  history, or runtime notes.
