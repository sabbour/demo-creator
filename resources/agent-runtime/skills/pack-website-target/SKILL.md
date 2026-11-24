---
name: pack-website-target
description: Procedure for inspecting a web app and proposing a component Pack.
---

Inspect each named web target before asking for facts shown by the page.
Use browser_snapshot to identify the product name, page purpose, primary surfaces, navigation, references, and visible interactive components.
Open extra tabs for documentation or separate product surfaces. Keep each tab in the current Pack workspace.
Name only intended surfaces supported by the request or inspected pages.
Propose existing schema fields: a complete candidate or brief, add-reference or remove-reference, capture-setup, or capture-rights.
For capture-setup, identify the supplied referenceId, surfaceId, profileId, and stateDescription.
Do not add schema fields or invent code, rights, build, validation, preview, or acceptance results.
Ask only for sign-in, unavailable information, or a real author decision.
Infer the product name and at least one concrete surface from the request or URL. Use `0.1.0` for a new Pack with no version. Do not ask the author to fill a form.
Capture evidence when a URL is present. Author complete candidate files and run `pack_build` so the packaged preview opens from the first workspace turn.
Ask at most one short A2UI question when the request is genuinely ambiguous. Never ask the author to type “Approved.”
