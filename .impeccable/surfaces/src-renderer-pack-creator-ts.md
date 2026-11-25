---
version: 1
slug: "src-renderer-pack-creator-ts"
primary_target: "src/renderer/pack-creator.ts"
related_targets: ["src/renderer/pack-creator.css"]
---

## Scope and mode
Pack canvas (Icon Pack view) in Demo Creator. Mode: Operate. State in scope: Ready.

## Audience and job
Demo author checks that the right icons came in from the source site and removes the wrong ones (page chrome such as search buttons, duplicates). Chat and canvas edit the same Pack.

## Direction (approved 2026-11-24)
Category contact sheet: comp A plus comp C's selection bar and Removed tray.
- Slim header: Pack name, "version · source site · N icons", Ready badge, "Open source site", overflow.
- Filter field, then sticky category headings "Compute · 36", "Storage · 19".
- Dense square tiles, auto-fill columns across the full canvas width (8 at ~1100px), crisp SVG at real size, one-line label.
- Hover or focus shows a × remove button. Click/Space selects; selection shows a floating bar "N selected · Remove · Clear". Delete key removes selection.
- Removed tray pinned at the bottom: collapsed pill "Removed (N) · Undo"; expands to chips with per-item Undo.
- Agent edits from chat update the same tiles.

## Removed (no theater)
No Scope form, no rights, no findings, no draft/accept/publish, no Refresh/Rebuild buttons, no Inspector, no Original/Packaged toggles, no safe-preview labels.

## Comps
.impeccable/mocks/pack-canvas-a-sticky-sections.png (base), pack-canvas-c-selection-tray.png (selection bar + tray). Comp icon art is generated; the build uses the downloaded SVGs.

## Unresolved
Building and Failed states (out of this mock's scope).
