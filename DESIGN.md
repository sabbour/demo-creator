---
name: Demo Creator
description: A Windows authoring workspace for narrated product demos, built on Fluent 2 light.
colors:
  brand: "#0f6cbd"
  brand-hover: "#115ea3"
  brand-pressed: "#0c3b5e"
  brand-tint: "#ebf3fc"
  ink: "#242424"
  ink-secondary: "#424242"
  ink-tertiary: "#616161"
  ink-disabled: "#bdbdbd"
  ground: "#ffffff"
  ground-subtle: "#fafafa"
  ground-canvas: "#f5f5f5"
  ground-muted: "#f0f0f0"
  ground-pressed: "#e0e0e0"
  stroke: "#d1d1d1"
  hairline: "#e0e0e0"
  success: "#0e700e"
  success-tint: "#dff6dd"
  warning: "#9d5d00"
  warning-tint: "#fff4ce"
  danger: "#bc2f32"
  danger-tint: "#fde7e9"
  danger-solid: "#c50f1f"
typography:
  title:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "36px"
  subtitle:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
  subtitle2:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "22px"
  body:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  body-strong:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
  caption:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
  caption-strong:
    fontFamily: "Segoe UI Variable, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: "16px"
  mono:
    fontFamily: "Consolas, Courier New, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
rounded:
  small: "2px"
  medium: "4px"
  large: "8px"
  xlarge: "12px"
  pill: "999px"
  circle: "50%"
spacing:
  size20: "2px"
  size40: "4px"
  size60: "6px"
  size80: "8px"
  size100: "10px"
  size120: "12px"
  size160: "16px"
  size200: "20px"
  size240: "24px"
  size320: "32px"
  size400: "40px"
  size480: "48px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.ground}"
    rounded: "{rounded.medium}"
    typography: "{typography.body-strong}"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.brand-hover}"
    textColor: "{colors.ground}"
  button-primary-pressed:
    backgroundColor: "{colors.brand-pressed}"
    textColor: "{colors.ground}"
  button-secondary:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.medium}"
    typography: "{typography.body-strong}"
    height: "32px"
  button-secondary-hover:
    backgroundColor: "{colors.ground-canvas}"
    textColor: "{colors.ink}"
  button-text:
    backgroundColor: "transparent"
    textColor: "{colors.brand-hover}"
    typography: "{typography.body}"
    height: "28px"
  icon-button:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.medium}"
    size: "32px"
  input-filter:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.medium}"
    height: "34px"
    padding: "0 12px"
  status-badge-ready:
    backgroundColor: "{colors.success-tint}"
    textColor: "{colors.success}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption-strong}"
    height: "24px"
    padding: "0 8px"
  status-badge-building:
    backgroundColor: "{colors.ground-muted}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption-strong}"
    height: "24px"
    padding: "0 8px"
  status-badge-failed:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption-strong}"
    height: "24px"
    padding: "0 8px"
  icon-tile:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.medium}"
    typography: "{typography.caption}"
    size: "112px"
    padding: "12px 8px 10px"
  icon-tile-hover:
    backgroundColor: "{colors.ground-subtle}"
  icon-tile-selected:
    backgroundColor: "{colors.brand-tint}"
    textColor: "{colors.ink}"
  category-heading:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    height: "36px"
    padding: "0 4px"
  selection-bar:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.large}"
    padding: "8px 12px"
  removed-pill:
    backgroundColor: "{colors.ground-subtle}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  removed-chip:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "4px 4px 4px 8px"
  popover-menu:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.large}"
    padding: "8px"
---

# Design System: Demo Creator

## Overview

**Creative North Star: "The Quiet Windows Desk"**

Demo Creator looks like a native Windows 11 app. It uses the Fluent 2 light theme without change: white and near-white grounds, 1px gray hairlines, Segoe UI Variable, and one blue. The content (a story, a cue list, a set of icons) is the loudest thing on the screen. The chrome stays gray and quiet so that the content carries the color.

The app is dense but calm. Panels sit side by side: Projects on the left, the canvas in the center, and Chat on the right. Hairlines divide them, not shadows or colored fills. Surfaces are flat at rest. Only layers that float above the content (menus, popovers, the selection bar) get a shadow.

Blue is a signal, not a decoration. It marks what is selected, what has focus, and the one primary action in a region. Status colors (green, amber, red) appear only inside small tinted badges and messages.

The Pack canvas is one surface in this world. It shows the icons in a Pack as a contact sheet: a slim header, a filter field, sticky category headings, and a grid of square tiles.

**Key Characteristics:**
- Fluent 2 light tokens, used as published. The project adds no custom palette.
- One type family, Segoe UI Variable, at weights 400, 500, and 600.
- 1px hairlines separate regions. Fills and shadows do not.
- Brand blue only for selection, focus, primary actions, and text actions.
- Flat at rest. Shadows only on floating layers.
- 4px corners on controls and tiles, 8px on floating panels, pills for badges and chips.

## Colors

A neutral gray palette with one Fluent brand blue and three status hues that live only in tinted badges.

### Primary
- **Communication Blue** (brand): The fill of the primary button, the selection check on a tile, and the 1px inset ring of a selected tile. Never used as a section fill or a heading color.
- **Deep Communication Blue** (brand-hover): The primary button on hover. Also the foreground for text actions ("Undo", links) and the focus ring color.
- **Night Blue** (brand-pressed): The primary button while pressed.
- **Selection Wash** (brand-tint): The background of a selected tile. It tells the author "this is in your selection" without a heavy fill.

### Neutral
- **Ink** (ink): All primary text and headings.
- **Graphite** (ink-secondary): Secondary text, the remove (×) glyph at rest, and the "Building" badge text.
- **Pewter** (ink-tertiary): Counts beside category names, empty-state text, and thumbnail fallback text.
- **Fog** (ink-disabled): Disabled text.
- **Paper** (ground): The canvas sheet, tiles, inputs, menus, and the selection bar.
- **Near Paper** (ground-subtle): Tile hover, the collapsed Removed pill, and the expanded Removed tray.
- **Desk Gray** (ground-canvas): The app background behind panels and the sidebar. Also neutral hover on chrome buttons.
- **Soft Gray** (ground-muted): The "Building" badge and the remove button hover.
- **Pressed Gray** (ground-pressed): Chrome buttons while pressed.
- **Control Stroke** (stroke): The 1px border of inputs and the selection bar.
- **Hairline** (hairline): The 1px border of tiles, chips, panels, and the divider under headers and category headings.

### Status
- **Success Green** (success) on **Success Tint** (success-tint): The "Ready" badge.
- **Warning Amber** (warning) on **Warning Tint** (warning-tint): Warning messages.
- **Danger Red** (danger) on **Danger Tint** (danger-tint): The "Failed" badge and error messages.
- **Close Red** (danger-solid): The window close button on hover, with white glyph.

### Named Rules
**The Blue Is a Signal Rule.** Brand blue marks selection, focus, the primary action, and text actions. Nothing else is blue. If a region has more than one blue button, one of them is wrong.

**The Status Lives in a Badge Rule.** Green, amber, and red appear only as a tinted pill or a message line. Never color a tile, a heading, or a panel with a status hue.

## Typography

**Display Font:** none. The app has no display face.
**Body Font:** Segoe UI Variable (with Segoe UI, sans-serif)
**Label/Mono Font:** Consolas (with Courier New, monospace), only for literal values such as identifiers and paths.

**Character:** One Windows system family for every role. Hierarchy comes from size and weight steps of the Fluent ramp, not from a second face.

### Hierarchy
- **Title** (600, 28px, 36px): The heading of a full canvas, such as an edition or the Pack editor in its form views.
- **Subtitle** (600, 20px, 28px): The Pack name in the contact-sheet header and section titles inside a canvas.
- **Subtitle 2** (600, 16px, 22px): Subsection headings.
- **Body** (400, 14px, 20px): All running text, field values, chat text, and secondary lines such as "1.0.0 · iconcloud.design · 53 icons".
- **Body Strong** (600, 14px, 20px): Category headings, the Removed tray heading, and button labels.
- **Caption** (400, 12px, 16px): Tile labels and counts. Tile labels are one line and end with an ellipsis.
- **Caption Strong** (600, 12px, 16px): Status badge text.

Weight 500 appears in app chrome for medium-emphasis labels, such as the app name in the title bar.

### Named Rules
**The One Family Rule.** Segoe UI Variable carries every role. Use Consolas only for literal values that the author can copy.

**The Count Is Quiet Rule.** A count next to a label ("Compute · 35") is Caption in Pewter, after a middle dot. The label stays Body Strong in Ink.

## Layout

The app shell is a 40px title bar above a three-column workspace: Projects (180px to 260px), the canvas (flexible), and Chat (280px to 400px, at most 40% of the window). 6px splitters sit between the columns. At 720px and less, Chat moves below the canvas.

Spacing uses the Fluent size ramp (2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48px). Most gaps inside a component are 8px. Gaps between regions are 12px to 24px. The canvas sheet has 24px side padding, and 12px when its container is 520px or narrower.

Canvas content adapts to the available pane, not the outer window. Keep related
actions in a natural inline row when they fit and wrap the group when they do
not. Keep primary actions distinct from supporting actions, labels readable,
and content within the canvas. Use the title, subtitle, body, and caption
roles above to distinguish hierarchy without introducing another type family.
Forms and editors reflow; only intrinsically wide content such as code or
tables scrolls inside its own region.

The Pack contact sheet stacks three sticky layers at the top of its scroll area:
1. The header, 72px tall, with a hairline under it.
2. The filter field, 34px tall, with 12px above and below, pinned at 72px.
3. The current category heading, 36px tall, with a hairline under it, pinned at 126px.

Below the headings, tiles are 112px squares in an auto-fill grid with 8px gaps. Tracks are fixed at 112px and start at the left edge. When the sheet is 520px or narrower, the header, filter, and headings stop being sticky, the header stacks, and tracks become `minmax(96px, 1fr)`.

The sheet keeps 104px of bottom padding so that the floating selection bar never covers the last row.

## Elevation & Depth

The system is flat. Depth comes from tonal layers (Desk Gray behind Paper) and 1px hairlines. Shadows appear only on layers that float above content and can move or close.

### Shadow Vocabulary
- **Floating bar** (`box-shadow: 0 8px 24px rgb(0 0 0 / 16%)`): The Pack selection bar and other floating action bars.
- **Menu** (`box-shadow: 0 8px 24px rgb(0 0 0 / 14%)`): Overflow menus that open from a header.
- **Popover** (`box-shadow: 0 4px 16px rgb(0 0 0 / 12%)`): Popovers and flyouts in chat and the editor.
- **Composer lift** (`box-shadow: 0 1px 2px rgb(0 0 0 / 8%)`): The chat composer only. It is the one resting surface with a shadow, because it is the input that the author types into.

### Named Rules
**The Flat-At-Rest Rule.** Tiles, cards, panels, and headers have no shadow. A shadow means "this floats and will go away". The chat composer's lift is the one exception.

**The Inset Selection Rule.** A selected tile shows selection with a 1px inset ring in brand blue plus the brand-tint fill, not with an outer shadow.

## Shapes

Corners are small and consistent. Controls, inputs, and tiles use a 4px radius. Floating panels (menus, the selection bar, the expanded Removed tray) use 8px. 12px appears on larger cards in other canvases. Badges, the Removed pill, and Removed chips are full pills. The selection check and the remove (×) button are circles. Every container border is a 1px hairline.

## Components

### Buttons
Fluent 2 buttons, used as published.
- **Shape:** gently rounded (4px), 32px tall.
- **Primary:** brand fill, white Body Strong label. One per region, for the action the author came to do ("Remove" in the selection bar).
- **Hover / Pressed:** brand-hover, then brand-pressed. Focus shows a 2px ring in brand-hover with a 2px offset.
- **Secondary:** Paper fill, 1px Control Stroke, Ink label. Used for "Clear" and menu actions.
- **Text action:** no fill, no border, brand-hover text at Body weight ("Undo" in the Removed tray).
- **Icon button:** 32px square, 16px Fluent icon.

### Chips
- **Removed pill:** a pill in Near Paper with a hairline border. It reads "Removed (N) · Undo". "Undo" is a text action.
- **Removed chip:** a pill in Paper with a hairline border, a 20px thumbnail, the icon name (ellipsis at 220px), and an "Undo" text action.

### Status badge
- **Style:** a 24px pill with a 7px dot in the text color, then a Caption Strong label.
- **States:** Ready (green on green tint), Building (Graphite on Soft Gray), Failed (red on red tint).

### Inputs / Fields
- **Style:** Paper fill, 1px Control Stroke, 4px radius. The filter field is 34px tall and spans the sheet.
- **Focus:** a 2px brand-hover ring with a 2px offset.

### Navigation
- **Sidebar:** Desk Gray ground with a hairline on its right edge. Items are full-width rows with a 16px Fluent icon. The active item has a light gray selected fill.
- **Canvas tabs:** text tabs with a brand underline on the active tab.
- **Title bar:** 40px, Paper, app name at weight 500. Window controls are 48px wide. Close turns Close Red on hover.

### Icon tile (signature component)
The unit of the Pack contact sheet.
- **Shape:** a 112px square, 4px radius, 1px hairline border, Paper fill.
- **Content:** the source SVG at 48px, then a one-line Caption label with an ellipsis. The full name is in the tooltip.
- **Hover / Focus:** hover changes the fill to Near Paper (120ms ease). Focus shows the 2px brand-hover ring. Both reveal a 24px circular remove (×) button in the top-left corner.
- **Selected:** brand border, 1px inset brand ring, Selection Wash fill, and a 20px brand check circle in the top-right corner.
- **Keyboard:** the tile is a checkbox. Space or Enter toggles selection. Delete or Backspace removes the selection, or the tile if nothing is selected. Arrow keys move between tiles.
- **Fallback:** if the SVG does not load, the tile shows a 16px "image off" glyph in Pewter.

### Selection bar
A floating bar that appears when one or more tiles are selected. It is centered, sticky 72px above the bottom of the sheet, with an 8px radius, a Control Stroke border, and the Floating bar shadow. It reads "N selected", then a primary "Remove" and a secondary "Clear".

### Removed tray
Sits after the last category. Collapsed, it is the Removed pill. Expanded, it is a Near Paper panel with an 8px radius and a hairline border. It has a Body Strong heading "Removed (N)", a collapse chevron, and a wrapping row of Removed chips.

## Do's and Don'ts

### Do:
- **Do** use the Fluent 2 tokens in `src/renderer/styles.css` by name (`--colorNeutralStroke2`, `--size80`, `--borderRadiusMedium`). Do not write raw hex or px values where a token exists.
- **Do** separate regions with a 1px Hairline (#e0e0e0) and a change from Desk Gray to Paper.
- **Do** keep one primary button per region.
- **Do** show focus on every interactive element with the 2px brand-hover ring and 2px offset.
- **Do** use Fluent icons at 16px in controls and the source artwork at its real proportions in tiles.
- **Do** honor `prefers-reduced-motion`; transitions drop to near zero.

### Don't:
- **Don't** use brand blue for headings, category labels, section fills, or decoration.
- **Don't** put a shadow on a tile, card, panel, or header at rest.
- **Don't** color a tile, heading, or panel with a status hue; status lives in a badge or a message.
- **Don't** add a second typeface. Consolas is only for literal values.
- **Don't** set text smaller than Caption (12px) on a canvas.
