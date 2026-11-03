# Work Routing

How to decide who handles what.

## Routing Table

| Work Type | Route To | Examples |
|-----------|----------|----------|
| Architecture and review | Lead | Scope, shared contracts, proposed ADRs, architecture review, issue triage |
| Frontend and playback | Experience | Authoring UI, chat/cards/canvases, product-pack surfaces, playback and stage controls |
| Demo compilation | Pipeline | Story model, AI orchestration, narration, timing, deterministic film rendering |
| Connections and delivery | Integrations | Delegated sign-in, safe browser capture, Azure publishing, Microsoft Graph delivery |
| Tests and gates | Quality | Timing, visual fidelity, reproducibility, safety boundaries, acceptance coverage |

Each task has one accountable owner. The coordinator selects the primary route;
involve another specialist only for a clear dependency or a bounded review.

## Issue Routing

| Label | Action | Who |
|-------|--------|-----|
| `squad` | Triage: analyze issue, assign `squad:{member}` label | Lead |
| `squad:{name}` | Pick up issue and complete the work | Named member |

### How Issue Assignment Works

1. When a GitHub issue gets the `squad` label, the **Lead** triages it — analyzing content, assigning the right `squad:{member}` label, and commenting with triage notes.
2. When a `squad:{member}` label is applied, that member picks up the issue in their next session.
3. Members can reassign by removing their label and adding another member's label.
4. The `squad` label is the "inbox" — untriaged issues waiting for Lead review.

## Rules

1. **Single owner:** assign one accountable specialist using the routing table; the coordinator handles cross-domain scoping and handoffs.
2. **No default fan-out:** involve another specialist only when there is a concrete dependency, an explicit request, or a bounded review need.
3. **Quality:** route test and gate work to Quality; include Quality in feature work only when acceptance coverage is a concrete part of that assignment.
4. **Support agents:** Scribe merges accepted durable decisions when needed.
   Rai and Fact Checker review automatically before shipping; Rai also reviews
   before merge. They also review on demand or as explicitly selected bounded
   gates; they are not routine routing destinations. Automatic reviews do not
   add a routine gate; Rai's critical red verdict still blocks shipping. Ralph
   monitors work when activated.
5. **Quick facts:** the coordinator answers simple lookups directly.
6. **Issue labels:** `squad` is the triage inbox handled by Lead; `squad:{member}` routes work to that named roster member.
