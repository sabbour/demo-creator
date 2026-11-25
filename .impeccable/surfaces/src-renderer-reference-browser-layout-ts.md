---
version: 1
slug: "src-renderer-reference-browser-layout-ts"
primary_target: "src/renderer/reference-browser-layout.ts"
related_targets: ["src/renderer/index.ts"]
---

## Scope and mode
Browser canvas tab in Demo Creator (Pack and Demo flows). Mode: Operate.

## Audience and job
Demo author who browses a site themselves about as often as they let the agent drive it. They must always know who controls the tab, see what the agent is doing, take over in one click, and see the whole page.

## Direction (approved 2026-11-25)
Comp C, status bar, without the corner inset:
- Toolbar: one row: back, forward, reload, wide address field (Enter navigates), Share toggle button ("Share" / "Shared", like the original), overflow. User: "i don't want a share switch, i want it a button like before (share)".
- Page: laid out at the chosen viewport size, scaled down to fit and centered on a neutral letterbox; never cropped, never scaled above 100%.
- Status bar: slim 32px bar pinned at the bottom of the Browser tab.
  - Agent driving: brand tint #ebf3fc, thin brand top border, sparkle icon + "Agent is using this tab", current activity + inline progress when known, text button "Take over", divider, viewport menu "Desktop 1440 × 900 · 74%".
  - You driving: neutral ground, globe icon + "You are browsing", divider, viewport menu.
- Tabs strip only when 2+ tabs.

## Removed
Go button, share switch, tab-strip activity pill, viewport select in the toolbar, corner state preview.

## Comps
.impeccable/mocks/browser-c-status-bar.png (approved; ignore the top-right inset). Alternates: browser-a-control-chip.png, browser-b-agent-frame.png.

