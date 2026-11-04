# Specification: Capture live product references with an app-owned browser

**Status:** Proposed.

This specification is for contributors who build the live capture browser:
the part of Demo Creator that opens real product pages, collects references
and evidence, and returns them to the pipeline and the pack builder. Nothing in
this document is implemented. The choice of an app-owned browser profile is
recorded in
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md).

## Problem and goals

Faithful surfaces and verified claims need evidence from the real product:
screenshots, computed styles, icons, menu order, and live data such as prices
and model catalog entries. Earlier attempts showed three problems:

- A copied user browser profile loses its sign-in when the copied session
  expires.
- An embedded in-app browser can't read cross-origin iframes, and the Azure
  portal renders much of its content in cross-origin, out-of-process iframes.
- A browser window in the background stops repainting, so captures come back
  blank or stale.

Goals:

1. The author signs in once, including multifactor authentication (MFA), and
   the session persists in a profile that the app owns.
2. The app reads every frame of a page, including cross-origin and
   out-of-process iframes.
3. Captures are complete, reproducible, and carry provenance.
4. The browser is read-only by default, and nothing sensitive is stored.

## Non-goals

- The capture browser doesn't play demos. Demos use recreated surfaces from
  [product packs](./product-packs.md).
- The capture browser doesn't bypass sign-in, MFA, consent, or conditional
  access. The author completes them.
- The capture browser doesn't make changes in a real tenant without explicit
  approval.

## Intended behavior and requirements

Requirement IDs use the prefix `CAP`.

### Triggers

**CAP-1:** The app starts a capture when:

- the author pastes a reference link;
- a surface or cue needs a reference that doesn't exist;
- a fidelity test fails;
- drift watch runs (see [Product packs](./product-packs.md#drift-watch)); or
- a claim needs evidence, such as a live price or a model catalog entry (see
  [Citations](./ai-decision-layer.md#citations)).

### Browser and profile

- **CAP-2:** The app creates and owns a persistent Microsoft Edge
  profile in the app's data folder. The app never copies or opens the author's
  personal browser profile.
- **CAP-3:** The author signs in with Microsoft Entra ID, including MFA, in an
  app window that uses this profile. Later sessions reuse the profile's
  sign-in until it expires.
- **CAP-4:** The app controls the browser through Playwright or the Chrome
  DevTools Protocol (CDP), in headed or headless mode.
- **CAP-5:** Each capture uses a fixed viewport and DPR. The default is a
  1536 × 864 CSS-pixel viewport at DPR 1.25. Reference captures for packs use
  100% and 125% UI scale.
- **CAP-6:** The controller attaches to every frame, including cross-origin
  and out-of-process iframes, and reports a frame it couldn't attach to as a
  capture failure.
- **CAP-7:** A headed capture keeps its window visible and in the foreground
  for the capture, and holds the capture slot described in
  [Demo authoring pipeline](./demo-authoring-pipeline.md#capture-slot).
- **CAP-8:** The capture browser's profile is separate from the connections
  that the [setup and connections wizard](./setup-and-connections-wizard.md)
  manages. The wizard's tokens are never loaded into the capture profile, and
  the capture profile's cookies are never used for API calls.

### Author takeover

- **CAP-9:** The capture panel shows a live view of the browser with a
  **Take over** control. When the author takes over, automation pauses, and
  the author completes MFA, consent, or difficult navigation. Automation
  resumes only when the author hands control back.
- **CAP-10:** The capture agent offers takeover when sign-in or consent
  appears, when a decision is low confidence, or when the agent reaches its
  step limit.

### Captures

**CAP-11:** A capture can collect:

| Item | Requirement |
| --- | --- |
| Screenshots | Full-page, scrolled screenshots, including open dropdown and hover states. |
| DOM and styles | DOM, computed styles, and element boxes for every frame. |
| Accessibility tree | The accessibility tree, including menu and option order. |
| Icons | SVG symbols and `defs` used on the page. |
| Assets and fonts | Assets and fonts harvested from network responses. |
| Live data | Values such as prices or catalog entries, each with a retrieval timestamp. |
| Reference clips | Short video clips of click paths. |
| Provenance | URL, capture time, viewport, DPR, and product build where the page exposes it. |

### Agent loop

- **CAP-12:** For an automated capture, an LLM turns the capture request into
  a goal and a plan.
- **CAP-13:** At each step, the controller collects candidate elements from
  the accessibility tree. Microsoft-Decision-1 picks the next action from the
  candidates (DEC-10 in the
  [decision catalog](./ai-decision-layer.md#decision-catalog)).
- **CAP-14:** Before the action runs, Microsoft-Decision-1 classifies it
  (DEC-11). After the action, it decides whether the goal is satisfied
  (DEC-12). The loop stops when the goal is satisfied, when the step limit is
  reached, or when the author takes over.

### Safety

- **CAP-15:** The capture browser is read-only by default.
- **CAP-16:** Every intended action is classified as navigate, read, or
  mutate. Mutate covers create, delete, deploy, purchase, share, and send.
  Any action that can make a change needs the author's approval in the capture
  panel, regardless of its classification or whether the page belongs to an
  allowlisted sandbox subscription. Any action classified below the auto-act
  threshold also needs approval.
- **CAP-17:** The browser opens only domains on an allowlist. A navigation to
  another domain is blocked and reported.
- **CAP-18:** Before the app stores a capture, it redacts email addresses,
  avatars, real subscription and tenant IDs, and keys. Redaction applies to
  screenshots, DOM, accessibility trees, network captures, and clips.
- **CAP-19:** The app never persists access tokens, refresh tokens, cookies,
  or authorization headers in a capture. The browser profile keeps its own
  session state; nothing else does.
- **CAP-20:** The app writes an audit log entry for each navigation, action,
  classification, approval, denial, takeover, and stored capture, with time
  and actor.

## Contracts and boundaries

- **Inputs.** A capture request has a URL or goal, a viewport and DPR, the
  items to collect, and the requesting component (pipeline, pack builder,
  drift watch, or claim registry).
- **Outputs.** A capture is a folder of redacted artifacts with a provenance
  record and an audit log reference.
- **Ownership.** The capture browser owns the browser profile, the allowlist,
  redaction, and the audit log. It doesn't own pack content or claims.
- **Identity.** The author's Entra identity in the profile is the only
  identity the browser uses. The capture browser has no service credentials.

## Failure and recovery

- If the sign-in has expired, the capture pauses and asks the author to sign
  in again in the capture window.
- If a frame can't be attached, the capture fails and names the frame URL. A
  partial capture is never stored as complete.
- If redaction fails for any artifact, the app discards the whole capture.
- If the app stops during a capture, unsaved artifacts are discarded and the
  audit log records an incomplete capture.
- A denied mutation stops the loop and records the denial.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| After one sign-in with MFA, a new app session opens the Azure portal without signing in again until the session expires. | Manual check with a test account. | Planned |
| The controller reads DOM and computed styles inside a cross-origin, out-of-process portal iframe. | Integration test against a recorded portal page with an out-of-process iframe. | Planned |
| A headed capture never produces a blank or stale screenshot because the window was in the background. | Test that moves another window over the capture window during capture. | Planned |
| Screenshots use a 1536 × 864 viewport at DPR 1.25 by default (1920 × 1080 device pixels). | Unit test of capture metadata and image size. | Planned |
| An action classified as mutate doesn't run until the author approves it. | Integration test with a "Create" button on a test page. | Planned |
| A navigation to a domain outside the allowlist is blocked and logged. | Unit test with a non-allowlisted URL. | Planned |
| Stored captures contain no email address, tenant ID, subscription ID, key, token, cookie, or authorization header. | Scan of stored artifacts against redaction patterns and a seeded secret. | Planned |
| Every navigation, action, classification, and approval appears in the audit log. | Integration test that compares actions with log entries. | Planned |
| The capture profile never contains a token issued to the setup wizard. | Test that inspects the profile after a wizard sign-in. | Planned |

## Rollout and compatibility

The first-release platform is defined in the
[architecture overview](../architecture/overview.md#1-introduction-and-goals).
Support for other browsers or operating systems is an open question.

## Open questions and decisions

1. Should the profile's session data be encrypted beyond the operating system
   user's file permissions?
2. Can a network-level guard, such as blocking write requests to Azure
   Resource Manager, back up the mutate classification without blocking the
   portal's read requests that use `POST`?
3. What step limit applies to the agent loop?
4. Which domains are on the default allowlist, and who can change it?
5. Does a headless capture need the capture slot?
6. How does the app redact avatars reliably across products?

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
