# ADR 0005: Capture live references with an app-owned browser profile

**Status:** Proposed.

## Context

Product packs, drift watch, and claim verification need evidence from live
product pages that require a Microsoft Entra ID sign-in, often with
multifactor authentication (MFA). The Azure portal renders much of its content
in cross-origin, out-of-process iframes. Earlier attempts found that:

- a copied user browser profile loses its sign-in when the copied session
  expires;
- an embedded in-app browser can't read cross-origin iframes; and
- a browser window in the background stops repainting, so captures are blank
  or stale.

Decision drivers:

- A sign-in that persists across app sessions without copying the author's
  personal profile.
- Access to every frame, including cross-origin and out-of-process iframes.
- Reproducible captures at a fixed viewport and device pixel ratio.
- Safety: read-only by default, redaction, and an audit log.

## Options considered

1. **Copy the author's browser profile.** Reuse existing sign-ins with no new
   sign-in. Copied sessions expire or are rejected, the copy contains personal
   data unrelated to captures, and it can conflict with the running browser.
2. **Embedded in-app browser view.** Keeps capture inside the app window. The
   embedded view can't read cross-origin iframe content, which the portal
   needs, and background rendering is unreliable.
3. **Manual screenshots and file uploads only.** No automation risk. Captures
   lack DOM, computed styles, icons, and provenance, so fidelity tests and
   drift watch can't run.
4. **App-owned persistent Edge or Chromium profile controlled by Playwright or
   the Chrome DevTools Protocol.** The app creates its own profile, the author
   signs in once in an app window, and automation attaches to all frames at a
   fixed viewport and DPR. The app must manage the profile, the capture slot,
   author takeover, and safety controls.

## Decision

Choose option 4. The app owns a persistent Edge or Chromium profile, controlled
by Playwright or CDP in headed or headless mode, at a fixed viewport and DPR.
The author signs in and handles MFA, consent, and difficult navigation through
a takeover control. The browser is read-only by default: every action is
classified, mutations need approval or an allowlisted sandbox subscription,
navigation is limited to an allowlist, captures are redacted, tokens are never
stored in captures, and every step is audited. The profile is separate from
the identities that the
[setup and connections wizard](../../specs/setup-and-connections-wizard.md)
manages. Details are in the
[live capture browser specification](../../specs/live-capture-browser.md).
This decision covers M2 capture. It does not choose the request-time
authenticated-reference path proposed in
[ADR 0014](./0014-authenticated-reference-capture.md).

## Consequences

- Captures can include DOM, computed styles, icons, and accessibility trees
  from every frame, which fidelity tests need.
- The author signs in once per profile session, not once per capture.
- The profile holds a live session to the author's tenants, so it needs
  protection on disk. Encryption beyond file permissions is an open question.
- Headed captures hold the capture slot and need a visible foreground window.
- Action classification can be wrong, so the fallback treats uncertain actions
  as mutations that need approval.

## Related decisions

- [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](./0002-llm-generation-with-decision-model-control.md)
- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0007: Connect services through a wizard with least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
