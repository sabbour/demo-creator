# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Demo authors who prepare narrated product demos. They plan an edition, write
narration for each cue, and list the actions that the demo shows.

## Product Purpose

Demo Creator is a Windows authoring workspace for narrated product demos. In
the current M1 and M1b scope, authors create projects, add references, plan
editions, and review ordered cues, narration, and actions. Chat and persistent
canvases let the author and the agent edit the same story.

The wider pipeline is a proposal. It compiles one story source to a hosted
site, a narrated film, and presenter assets.

## Operating Context

- The app is an Electron desktop app. The interface is web technology.
- Chat sits beside the canvas above 720 CSS pixels and below it at 720 CSS
  pixels or less.
- The project file `demo.yaml` is the authority for story content.

## Capabilities and Constraints

- Authors add, edit, reorder, and remove cues and actions. Every cue needs
  narration. Every action needs a summary.
- Editing a cue or action returns the edition to Draft. Marking a plan as
  reviewed is an explicit author action.
- Chat changes are reviewable diffs that the author can apply or undo.
- One author edits a project at a time. There is no multi-author editing or
  cloud sync.

## Brand Commitments

- The central story canvas looks and behaves like Microsoft Loop. This
  applies to that canvas only, not to the whole app.

## Product Principles

- The author reviews and can override every generated item.
- Story content has one source.
- Chat and canvases edit the same data; there is no parallel model.

## Accessibility & Inclusion

Keyboard users can open, select, edit, save, and close every canvas. Controls
have labels and visible focus.
