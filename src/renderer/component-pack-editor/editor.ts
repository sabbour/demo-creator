import type { PackWorkspaceSnapshotV1 } from "../../shared/pack-creator.js";
import type { PackDependencyPinV1 } from "../../shared/packs.js";
import type { PackDependencyChoiceV1 } from "../../shared/pack-creator-api.js";
import { packDesignCategories } from "../../shared/pack-component-coverage.js";
import { fluentIcon, type FluentIconName } from "../fluent.js";
import { summarizePackCaptureGroup } from "../pack-capture-group-summary.js";
import {
  componentCategory,
  componentPackEditorModel,
  componentPackCoverageGroups,
  componentPackStateLabels,
  componentResultStatus,
  createComponentPackEditorState,
  fullComponentStates,
  pageTypeLabel,
  patternResultStatus,
  resultLabel,
  type ComponentPackEditorModel,
  type ComponentPackEditorState,
  type ComponentPackEditorView,
} from "./model.js";

export interface ComponentPackEditorOptions {
  state?: ComponentPackEditorState;
  onDraftChat(text: string): void;
  listDependencies?(query: string): Promise<PackDependencyChoiceV1[]>;
  onSetDependencies?(dependencies: PackDependencyPinV1[]): Promise<void>;
  onSetStrictVisual?(strictVisual: boolean): Promise<void>;
  getReferences?(): Array<{ referenceId: string; url: string }>;
  onOpenReference?(referenceId: string): void;
  onOpenReferences?(): void;
  onComponentSelectionChange?(componentName: string | null): void;
  onOpenBrowser(): void;
  onPreview(componentId: string, profileId: string, stateId: string): Promise<void>;
  onRetryPreview(): Promise<void>;
  onClosePreview?(): Promise<void>;
  loadEvidence(evidenceId: string): Promise<{ mimeType: string; bytes: Uint8Array }>;
  onReviewEvidence?(evidenceId: string, decision: "accept" | "reject", groupTextReviewed?: boolean): Promise<void>;
  acceptanceReady?: boolean;
  acceptanceBlocked?: boolean;
  acceptanceComplete?: boolean;
  onReviewAcceptance?(): void;
  onAcceptPack?(): void;
  loadArtifact?(filePath: string): Promise<{ mimeType: string; bytes: Uint8Array }>;
  mountIsolatedPreview?(target: HTMLElement, item: {
    kind: "component" | "pattern";
    componentId?: string;
    patternId?: string;
    stateId: string;
    profileId: string;
  }): void;
}
export interface ComponentPackEditorHandle {
  state: ComponentPackEditorState;
  previewTarget: HTMLElement | null;
  legacyAuthoringDetails?: boolean;
}

const viewLabels: Array<[ComponentPackEditorView, string, string]> = [
  ["overview", "Overview", "folder"],
  ["design", "Design", "edit"],
  ["components", "Components", "settings"],
  ["patterns", "Pages and forms", "document"],
  ["dependencies", "Dependencies", "link"],
  ["coverage", "Coverage", "check"],
  ["sources", "Sources and evidence", "document"],
];

export function dependencyDisplay(
  pin: PackDependencyPinV1,
  choices: PackDependencyChoiceV1[],
): { label: string; detail: string } {
  const exact = choices.find((choice) =>
    choice.packId === pin.packId &&
    choice.version === pin.version &&
    choice.contentHash === pin.contentHash);
  return exact
    ? {
        label: `${exact.name} · ${exact.version}`,
        detail: `Pack ID ${pin.packId} · ${pin.contentHash}`,
      }
    : {
        label: "Pinned Pack version not found",
        detail: `Version ${pin.version} · Pack ID ${pin.packId} · ${pin.contentHash}`,
      };
}

export function componentPackComparisonTarget(model: ComponentPackEditorModel, gap: string): {
  view: "components" | "patterns";
  componentId?: string | undefined;
  patternId?: string | undefined;
  profileId?: string | undefined;
  stateId?: string | undefined;
} {
  const component = model.components.find((item) => gap.startsWith(`${item.name}:`) || gap.startsWith(`${item.componentId}:`));
  const pattern = model.patterns.find((item) => gap.startsWith(`${item.name}:`) || gap.startsWith(`${item.patternId}:`));
  const sameCase = (item: { profileId: string; stateId: string }) =>
    gap.includes(`: (${item.profileId}, ${item.stateId}) `);
  const failed = (item: { status: string }) => item.status === "differences-found" || item.status === "warning";
  if (pattern) {
    const results = model.snapshot.patternFidelity?.filter((item) => item.patternId === pattern.patternId && failed(item));
    const result = results?.find(sameCase) ?? results?.[0];
    return { view: "patterns", patternId: pattern.patternId, profileId: result?.profileId, stateId: result?.stateId };
  }
  const results = model.snapshot.fidelity?.filter((item) => item.componentId === component?.componentId && failed(item));
  const result = results?.find(sameCase) ?? results?.[0];
  return { view: "components", componentId: component?.componentId, profileId: result?.profileId, stateId: result?.stateId };
}

function renderDependencies(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  options: ComponentPackEditorOptions,
): void {
  const dependencies = options.listDependencies
    ? options.listDependencies("").then((choices) => choices)
    : Promise.resolve([]);
  const page = element("section", "component-pack-page");
  const heading = element("div", "component-pack-heading-row");
  const title = element("div");
  title.append(element("h2", "", "Dependencies"),
    element("p", "component-pack-muted",
      "Use exact accepted icon Pack versions. Every icon is bundled into the finished Pack."));
  heading.append(title, button("Add dependency", () => {
    const picker = element("div", "component-pack-queue");
    const loading = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
    loading.append(element("span", "component-pack-muted", "Loading accepted icon Packs…"));
    picker.append(loading);
    page.append(picker);
    void dependencies.then((choices) => {
      picker.replaceChildren();
      if (!choices.length) {
        const empty = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
        empty.append(element("span", "component-pack-muted", "No accepted icon Packs are available."));
        picker.append(empty);
        return;
      }
      for (const choice of choices) {
        const row = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
        const copy = element("div", "component-pack-queue-copy");
        copy.append(element("strong", "", `${choice.name} · ${choice.version}`),
          element("span", "component-pack-muted", `${choice.iconCount} icons`));
        const selected = model.dependencies.some((pin) => pin.packId === choice.packId &&
          pin.version === choice.version && pin.contentHash === choice.contentHash);
        const add = button(selected ? "Pinned" : "Pin", () => {
          if (selected) return;
          void options.onSetDependencies?.([
            ...model.dependencies.filter((pin) => pin.packId !== choice.packId),
            {
              packId: choice.packId,
              version: choice.version,
              contentHash: choice.contentHash,
            },
          ]);
        }, "component-pack-link");
        add.disabled = selected || !options.onSetDependencies;
        row.append(copy, add);
        picker.append(row);
      }
    }).catch((error) => {
      const failure = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
      failure.append(element("span", "component-pack-notice-error",
        error instanceof Error ? error.message : "The accepted icon Packs could not be loaded."));
      picker.replaceChildren(failure);
    });
  }, "component-pack-link"));
  page.append(heading);
  if (!model.dependencies.length) {
    page.append(element("p", "component-pack-muted", "No Pack dependencies."));
  } else {
    for (const pin of model.dependencies) {
      const row = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
      const copy = element("div", "component-pack-queue-copy");
      const initial = dependencyDisplay(pin, []);
      const name = element("strong", "", initial.label);
      const details = element("span", "component-pack-muted", initial.detail);
      copy.append(
        name,
        details,
      );
      void dependencies.then((choices) => {
        const display = dependencyDisplay(pin, choices);
        name.textContent = display.label;
        details.textContent = display.detail;
      }).catch(() => undefined);
      const actions = element("div", "component-pack-queue-actions");
      actions.append(button("Upgrade", () => options.onDraftChat(
          `Upgrade ${pin.packId} from version ${pin.version}. Ask me to choose a replacement version before changing the pin.`
        ), "component-pack-link component-pack-queue-action"),
        button("Remove", () => {
          void options.onSetDependencies?.(
            model.dependencies.filter((item) => item.packId !== pin.packId));
        }, "component-pack-link component-pack-queue-action"));
      row.append(copy, actions);
      page.append(row);
    }
  }
  host.append(page);
}

function openSources(
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): void {
  state.view = "sources";
  state.navigatorOpen = false;
  render();
  options.onOpenReferences?.();
}

function renderSources(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  options: ComponentPackEditorOptions,
): void {
  const page = element("section", "component-pack-page");
  page.append(
    element("h2", "", "Sources and evidence"),
    element("p", "component-pack-muted",
      "Inspect reference addresses and saved evidence. Change sources in Pack Chat."),
  );

  const references = element("section", "component-pack-section");
  references.append(element("h3", "", "Reference addresses"));
  const savedReferences = options.getReferences?.() ?? [];
  if (!savedReferences.length) {
    references.append(element("p", "component-pack-muted", "No reference addresses are saved."));
  }
  for (const reference of savedReferences) {
    const row = element("div", "component-pack-queue-row component-pack-queue-row-no-badge");
    row.append(element("span", "", reference.url));
    if (options.onOpenReference) {
      row.append(button("Open in browser",
        () => options.onOpenReference?.(reference.referenceId),
        "component-pack-link component-pack-queue-action"));
    }
    references.append(row);
  }
  page.append(references);

  const evidence = element("section", "component-pack-section");
  evidence.append(element("h3", "", "Saved evidence"));
  if (!model.snapshot.selectedEvidence.length) {
    evidence.append(element("p", "component-pack-muted",
      "No evidence is saved. Capture and review a page in Browser."));
  }
  for (const receipt of model.snapshot.selectedEvidence) {
    const card = element("article", "component-pack-evidence-card");
    const title = element("div", "component-pack-heading-row");
    title.append(
      element("strong", "", `${receipt.representation} evidence`),
      badge(receipt.review === "reviewed" ? "Reviewed" : receipt.review === "rejected" ? "Rejected" : "Needs review",
        receipt.review === "reviewed" ? "positive" : receipt.review === "rejected" ? "danger" : "warning"),
    );
    card.append(title,
      element("span", "component-pack-muted",
        `Captured ${new Date(receipt.capturedAt).toLocaleString()}`));
    const preview = element("div", "component-pack-evidence-preview");
    renderEvidencePreview(preview, receipt.evidenceId, options, receipt.sha256,
      `${receipt.representation} evidence`);
    card.append(preview);
    evidence.append(card);
  }
  page.append(evidence);
  host.append(page);
}

export function evidencePreviewKind(mimeType: string): "image" | "text" | "unsupported" {
  if (/^image\/(?:png|jpeg|webp|gif)$/iu.test(mimeType)) return "image";
  if (/^(?:text\/|application\/(?:json|xml|yaml))/u.test(mimeType)) return "text";
  return "unsupported";
}

function renderEvidencePreview(
  host: HTMLElement,
  evidenceId: string,
  options: ComponentPackEditorOptions,
  contentHash: string,
  alt: string,
): void {
  host.replaceChildren(element("span", "component-pack-loading", "Loading evidence…"));
  void imageResource(`evidence:${evidenceId}:${contentHash}`, () => options.loadEvidence(evidenceId))
    .then((result) => {
    if (!host.isConnected) return;
    const kind = evidencePreviewKind(result.mimeType);
    if (kind === "image") {
      const image = element("img", "component-pack-evidence-image");
      image.alt = alt;
      image.loading = "lazy";
      image.src = result.dataUrl;
      host.replaceChildren(image);
      return;
    }
    if (kind === "text") {
      const text = element("pre", "component-pack-evidence-text");
      text.textContent = new TextDecoder().decode(result.bytes);
      host.replaceChildren(text);
      return;
    }
    host.replaceChildren(element("span", "component-pack-muted",
      `Saved evidence is ${result.mimeType || "an unknown format"}.`));
  }).catch(() => {
    if (host.isConnected) {
      host.replaceChildren(element("span", "component-pack-notice-error",
        "This saved evidence could not be loaded."));
    }
  });
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(
  label: string,
  action: () => void,
  className = "component-pack-button",
  iconName?: string,
): HTMLButtonElement {
  const control = element("button", className, label);
  control.type = "button";
  if (iconName) control.prepend(fluentIcon(iconName as FluentIconName, "component-pack-icon"));
  control.addEventListener("click", action);
  return control;
}

function badge(label: string, tone: "positive" | "warning" | "danger" | "neutral" = "neutral"): HTMLElement {
  return element("span", `component-pack-badge ${tone}`, label);
}

function statusBadge(status: ReturnType<typeof componentResultStatus>): HTMLElement {
  return badge(
    resultLabel(status),
    status === "matched" ? "positive" : status === "differences-found" ? "danger" : "warning",
  );
}

function selectControl(
  label: string,
  value: string,
  entries: Array<[string, string]>,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const labelNode = element("label", "component-pack-select");
  labelNode.append(element("span", "visually-hidden", label));
  const select = element("select");
  select.setAttribute("aria-label", label);
  for (const [entryValue, entryLabel] of entries) {
    const option = element("option", "", entryLabel);
    option.value = entryValue;
    option.selected = entryValue === value;
    select.append(option);
  }
  select.addEventListener("change", () => onChange(select.value));
  labelNode.append(select);
  return labelNode;
}

function loadImage(
  frame: HTMLElement,
  key: string,
  load: () => Promise<{ mimeType: string; bytes: Uint8Array }>,
  alt: string,
): void {
  frame.replaceChildren(element("span", "component-pack-loading", "Loading preview…"));
  queueMicrotask(() => {
    void imageResource(key, load).then((result) => {
      const image = element("img", "component-pack-state-image");
      image.alt = alt;
      image.src = result.dataUrl;
      frame.replaceChildren(image);
    }).catch(() => {
      frame.replaceChildren(element("span", "component-pack-state-missing",
        "Not captured · Select to recapture"));
    });
  });
}

const imageResources = new Map<string, Promise<{ mimeType: string; bytes: Uint8Array; dataUrl: string }>>();

function imageResource(
  key: string,
  load: () => Promise<{ mimeType: string; bytes: Uint8Array }>,
): Promise<{ mimeType: string; bytes: Uint8Array; dataUrl: string }> {
  const cached = imageResources.get(key);
  if (cached) return cached;
  const encoded = load().then((result) => {
    let binary = "";
    for (let offset = 0; offset < result.bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...result.bytes.subarray(offset, offset + 0x8000));
    }
    return {
      ...result,
      dataUrl: `data:${result.mimeType};base64,${btoa(binary)}`,
    };
  });
  imageResources.set(key, encoded);
  if (imageResources.size > 64) imageResources.delete(imageResources.keys().next().value!);
  void encoded.catch(() => {
    if (imageResources.get(key) === encoded) imageResources.delete(key);
  });
  return encoded;
}

function evidenceImage(
  evidenceId: string | undefined,
  model: ComponentPackEditorModel,
  options: ComponentPackEditorOptions,
  alt: string,
): HTMLElement {
  const receipt = evidenceId ? model.evidenceById.get(evidenceId) : undefined;
  const frame = element("div", "component-pack-evidence-frame");
  if (!receipt || receipt.representation !== "screenshot") {
    frame.append(
      element("strong", "", "Evidence missing"),
      element("p", "component-pack-muted", "No reviewed capture is saved for this case."),
    );
    return frame;
  }

  const image = element("img", "component-pack-evidence-image");
  image.alt = alt;
  image.loading = "lazy";
  const load = async () => {
    if (image.dataset.loading) return;
    image.dataset.loading = "true";
    try {
      image.src = (await imageResource(
        `evidence:${evidenceId}:${receipt.sha256}`,
        () => options.loadEvidence(evidenceId!),
      )).dataUrl;
      frame.replaceChildren(image);
    } catch {
      frame.replaceChildren(
        element("strong", "", "Evidence unavailable"),
        button("Retry image", () => {
          image.dataset.loading = "";
          void load();
        }, "component-pack-link"),
      );
    }
  };
  frame.append(element("span", "component-pack-loading", "Loading reviewed capture…"));
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(frame);
  } else {
    queueMicrotask(() => { void load(); });
  }
  return frame;
}

function recaptureText(item: string, state: string, profile: string): string {
  return `Recapture ${item} in the ${state} state at the ${profile} profile.`;
}

const plannedCategory = "Planned";

/** Shows a coverage-plan component that the draft does not contain yet, with its planned states. */
function renderPlannedComponent(
  page: HTMLElement,
  planned: ComponentPackEditorModel["plannedComponents"][number],
  model: ComponentPackEditorModel,
  options: ComponentPackEditorOptions,
): void {
  const profileId = model.snapshot.brief.requestedCompatibility.renderProfiles[0]?.profileId ?? "";
  const details = element("div", "component-pack-detail-heading");
  const title = element("div");
  title.append(element("h3", "", planned.componentId),
    element("span", "component-pack-muted", "Planned · Not captured yet"));
  details.append(title);
  page.append(details);
  const states = element("div", "component-pack-states");
  states.setAttribute("aria-label", "Planned component states");
  for (const stateName of fullComponentStates()) {
    const label = componentPackStateLabels[stateName] ?? stateName;
    const status = planned.states.get(stateName);
    const control = button(label, () => {
      options.onDraftChat(recaptureText(planned.componentId, label, profileId));
    }, "component-pack-state");
    control.replaceChildren(element("span", "component-pack-state-label", label),
      element("span", "component-pack-state-missing",
        status === "capture" ? "Not captured · Select to recapture"
          : status === "not-applicable" ? "Not applicable"
            : status === "blocked" ? "Blocked" : "Not planned"));
    control.disabled = status !== "capture";
    states.append(control);
  }
  page.append(states);
}

function renderNavigator(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  render: () => void,
): void {
  const navigator = element("aside", "component-pack-navigator");
  navigator.setAttribute("aria-label", "Browse Pack");
  const title = element("p", "component-pack-navigator-title", "Browse Pack");
  navigator.append(title);
  const navigation = element("nav");
  navigation.setAttribute("aria-label", "Component Pack views");
  for (const [view, label, iconName] of viewLabels) {
    const item = button(label, () => {
      state.view = view;
      state.navigatorOpen = false;
      state.scrollTop = host.scrollTop;
      render();
    }, `component-pack-nav-item${state.view === view ? " active" : ""}`, iconName);
    item.dataset.componentPackFocus = `view-${view}`;
    if (state.view === view) item.setAttribute("aria-current", "page");
    navigation.append(item);
  }
  navigation.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const controls = Array.from(navigation.querySelectorAll<HTMLButtonElement>("button"));
    const index = controls.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? controls.length - 1
        : event.key === "ArrowUp" ? Math.max(0, index - 1)
          : Math.min(controls.length - 1, index + 1);
    controls[next]?.focus();
  });
  navigator.append(navigation);

  const inventory = element("div", "component-pack-inventory");
  inventory.append(element("p", "component-pack-inventory-heading", "Search inventory"));
  const search = element("label", "component-pack-search");
  search.append(fluentIcon("search", "component-pack-icon"));
  const input = element("input");
  input.dataset.componentPackFocus = "inventory-search";
  input.type = "search";
  input.placeholder = state.view === "patterns" ? "Find pattern" : "Find component";
  input.value = state.query;
  input.setAttribute("aria-label", "Search Pack inventory");
  input.addEventListener("input", () => {
    state.query = input.value;
    state.visibleLimit = 60;
    render();
  });
  search.append(input);
  inventory.append(search);

  if (state.view === "components") {
    const categories = [...new Set(model.components.map(componentCategory))];
    if (model.plannedComponents.length) categories.push(plannedCategory);
    inventory.append(selectControl("Filter category", state.category, [
      ["all", "All categories"],
      ...categories.map((value) => [value, value] as [string, string]),
    ], (value) => { state.category = value; render(); }));
    inventory.append(selectControl("Filter fidelity result", state.result, [
      ["all", "All results"],
      ["matched", "Matched"],
      ["differences-found", "Differences found"],
      ["evidence-missing", "Evidence missing"],
    ], (value) => {
      state.result = value as ComponentPackEditorState["result"];
      render();
    }));
  }

  const rows = element("div", "component-pack-inventory-results");
  rows.setAttribute("aria-label", "Inventory results");
  rows.tabIndex = 0;
  const entries = state.view === "patterns"
    ? model.patterns.map((pattern) => ({
        id: pattern.patternId,
        label: pattern.name,
        status: patternResultStatus(model, pattern.patternId),
        select: () => { state.patternId = pattern.patternId; state.view = "patterns"; },
      }))
    : [
        ...model.components.map((component) => ({
          id: component.componentId,
          label: component.name,
          category: componentCategory(component),
          status: componentResultStatus(model, component.componentId),
          select: () => { state.componentId = component.componentId; state.view = "components"; },
        })),
        ...model.plannedComponents.map((component) => ({
          id: component.componentId,
          label: component.componentId,
          category: plannedCategory,
          status: "evidence-missing" as const,
          select: () => { state.componentId = component.componentId; state.view = "components"; },
        })),
      ];
  const filtered = entries.filter((entry) =>
    entry.label.toLowerCase().includes(state.query.toLowerCase()) &&
    (state.view !== "components" || state.category === "all" ||
      ("category" in entry && entry.category === state.category)) &&
    (state.view !== "components" || state.result === "all" || entry.status === state.result));
  for (const entry of filtered.slice(0, state.visibleLimit)) {
    const selected = state.view === "patterns"
      ? state.patternId === entry.id
      : state.componentId === entry.id;
    const item = button(entry.label, () => {
      entry.select();
      state.navigatorOpen = false;
      render();
    }, `component-pack-inventory-item${selected ? " active" : ""}`);
    item.setAttribute("aria-label", `${entry.label} · ${resultLabel(entry.status)}`);
    const dot = element("span", `component-pack-status-dot ${entry.status}`);
    dot.setAttribute("aria-hidden", "true");
    item.prepend(dot);
    rows.append(item);
  }
  if (!filtered.length) {
    rows.append(element("p", "component-pack-muted", "No matches."));
    rows.append(button("Clear filters", () => {
      state.query = "";
      state.category = "all";
      state.result = "all";
      render();
    }, "component-pack-link"));
  } else if (filtered.length > state.visibleLimit) {
    rows.append(button(`Load ${Math.min(60, filtered.length - state.visibleLimit)} more`, () => {
      state.visibleLimit += 60;
      render();
    }, "component-pack-link"));
  }
  inventory.append(rows);
  navigator.append(inventory);
  host.append(navigator);
}

function captureLabel(model: ComponentPackEditorModel, receipt: PackWorkspaceSnapshotV1["selectedEvidence"][number]): {
  surface: string; title: string; detail: string;
} {
  const context = receipt.provenance?.kind !== "accepted-pack" ? receipt.provenance?.captureContext : undefined;
  const humanize = (id: string) => {
    const prefixes = [`surface-${model.snapshot.workspaceId}-`, `${model.snapshot.workspaceId}-`, "surface-"];
    const prefix = prefixes.find((value) => id.startsWith(value));
    const text = (prefix ? id.slice(prefix.length) : id).replace(/[-_]+/gu, " ").trim();
    return text ? text[0]!.toUpperCase() + text.slice(1) : id;
  };
  const surfaceId = context?.surfaceId;
  const surface = (surfaceId && model.snapshot.brief.surfaces.find((item) => item.surfaceId === surfaceId)?.description) ||
    (surfaceId ? humanize(surfaceId) : "Capture");
  const target = context?.targetId && context.targetId !== surfaceId
    ? model.components.find((item) => item.targets.includes(context.targetId!))?.name ?? humanize(context.targetId)
    : "";
  const state = context?.stateDescription && context.stateDescription !== context.stateId
    ? context.stateDescription : context?.stateId ? componentPackStateLabels[context.stateId] ?? humanize(context.stateId) : "";
  return { surface, title: target ? `${surface} · ${target}` : surface, detail: state };
}

function renderOverview(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): void {
  const page = element("section", "component-pack-page");
  const headingRow = element("div", "component-pack-heading-row");
  const heading = element("div");
  heading.append(
    element("h2", "", "Overview"),
    element("p", "component-pack-muted", "See what the Pack can render and what needs attention."),
  );
  headingRow.append(heading);
  page.append(headingRow);

  const measured = model.coverage.design.filter((item) => item.count > 0).length;
  const pageExamples = model.patterns.reduce((total, pattern) => total + pattern.evidence.length, 0);
  const summary = element("div", "component-pack-summary");
  summary.append(
    element("span", "", `${model.components.length} components`),
    element("span", "", `${pageExamples} page and form examples`),
    element("span", "", `${measured} / ${model.coverage.design.length} design categories measured`),
    badge(model.coverage.blockers.length
      ? `${model.coverage.blockers.length} completion gaps`
      : "Minimum coverage complete", model.coverage.blockers.length ? "warning" : "positive"),
  );
  page.append(summary);

  const queue = element("div", "component-pack-queue");
  const reviewGap = model.coverage.gaps.find((gap) => gap.itemId === "capture-review");
  const captures = model.snapshot.selectedEvidence.filter((receipt) =>
    receipt.representation === "screenshot");
  const groupReceipts = (receipt: typeof captures[number]) => {
    const key = receipt.groupId ?? receipt.evidenceId;
    return model.snapshot.selectedEvidence.filter((item) => item.groupId === key);
  };
  const pendingCapture = (receipt: typeof captures[number]) => {
    const group = groupReceipts(receipt);
    return receipt.review !== "rejected" && (receipt.review === "pending" || group.some((item) =>
      item.representation !== "screenshot" && item.review === "pending"));
  };
  const pending = captures.filter(pendingCapture);
  const history = captures.filter((receipt) => !pendingCapture(receipt));
  const blockers = model.coverage.blockers.filter((gap) => gap !== reviewGap?.missing);
  const progress = element("section", "component-pack-next");
  progress.tabIndex = -1;
  progress.dataset.componentPackFocus = "capture-next";
  const openComparison = (gap: string) => {
    const target = componentPackComparisonTarget(model, gap);
    if (target.patternId) {
      state.patternId = target.patternId;
      if (target.profileId && target.stateId) {
        state.profileId = target.profileId;
        state.patternStateId = target.stateId;
      }
      state.view = "patterns";
    } else {
      if (target.componentId) state.componentId = target.componentId;
      if (target.profileId && target.stateId) {
        state.profileId = target.profileId;
        state.stateId = target.stateId;
      }
      state.view = "components";
    }
    render();
  };
  const next = pending.length
    ? "Review pending captures"
    : blockers.length
      ? "Resolve completion gaps"
      : model.coverage.residualGaps.length
        ? "Review remaining differences"
        : model.coverage.fidelityMissing.length
          ? "Resolve missing comparisons"
          : model.snapshot.creationTask?.status === "running"
            ? "Building the Pack"
            : model.snapshot.build?.status === "failed" || model.snapshot.build?.status === "timed-out"
              ? "Fix the build errors"
              : model.snapshot.build?.status === "blocked"
                ? "Resolve the build blocker"
                : model.snapshot.candidate
                  ? options.acceptanceComplete ? "Pack accepted"
                    : options.acceptanceReady ? "Accept the reviewed Pack version"
                      : options.acceptanceBlocked ? "Resolve acceptance blockers" : "Review Pack acceptance"
                  : "Continue in Pack Chat";
  progress.append(element("h3", "", "Next"), element("strong", "", next));
  if (pending.length) {
    progress.append(element("p", "", `${pending.length} ${pending.length === 1 ? "capture needs" : "captures need"} a decision.`));
  } else if (blockers.length) {
    progress.append(element("p", "", blockers[0]!));
    progress.append(button("Open coverage", () => { state.view = "coverage"; render(); }, "component-pack-button primary"));
  } else if (model.coverage.residualGaps.length) {
    progress.append(element("p", "", model.coverage.residualGaps[0]!));
    progress.append(button("View comparison", () => openComparison(model.coverage.residualGaps[0]!),
      "component-pack-button primary"));
  } else if (model.coverage.fidelityMissing.length) {
    progress.append(element("p", "", model.coverage.fidelityMissing[0]!));
    progress.append(button("Open coverage", () => { state.view = "coverage"; render(); }, "component-pack-button primary"));
  } else if (model.snapshot.creationTask?.status === "running") {
    progress.append(element("p", "", model.snapshot.creationTask.message || "The Pack is building."));
  } else if (model.snapshot.build?.status === "failed" || model.snapshot.build?.status === "timed-out" ||
      model.snapshot.build?.status === "blocked") {
    progress.append(element("p", "", model.snapshot.build.reason || "Review the build diagnostics below."));
  } else if (model.snapshot.candidate) {
    if (options.acceptanceComplete) progress.append(element("p", "", "The exact version is in the library."));
    else if (options.acceptanceReady) {
      progress.append(element("p", "", "This exact version is ready for the library."));
      if (options.onAcceptPack) progress.append(button("Accept this exact Pack version",
        options.onAcceptPack, "component-pack-button primary"));
    } else if (options.onReviewAcceptance) {
      progress.append(button("Review Pack acceptance", options.onReviewAcceptance, "component-pack-button primary"));
    }
  } else if (!model.snapshot.candidate) {
    progress.append(button("Continue in Pack Chat", () => options.onDraftChat("Continue building this Pack."),
      "component-pack-button primary"));
  }
  page.append(progress);

  const items: Array<{
    kind: string;
    tone: "positive" | "warning" | "danger";
    title: string;
    detail: string;
    action: string;
    run(): void;
  }> = [
    ...blockers.slice(1, 3).map((gap) => ({
      kind: "Blocks completion",
      tone: "warning" as const,
      title: gap,
      detail: "Add the missing evidence",
      action: "Recapture",
      run: () => options.onDraftChat(gap.startsWith("Recapture") ? gap : `Recapture evidence for: ${gap}`),
    })),
    ...model.coverage.residualGaps.slice(1, 2).map((gap) => ({
      kind: "Difference",
      tone: "danger" as const,
      title: gap,
      detail: "Review the affected comparison",
      action: "View comparison",
      run: () => openComparison(gap),
    })),
  ];
  const reviewedAbsence = model.coverage.pages.find((item) => item.note?.startsWith("Not present"));
  if (reviewedAbsence && !pending.length && !blockers.length && items.length < 4) {
    items.push({
      kind: "Not present",
      tone: "positive",
      title: reviewedAbsence.label,
      detail: reviewedAbsence.note!,
      action: "View evidence",
      run: () => openSources(state, options, render),
    });
  }
  for (const item of items) {
    const row = element("div", "component-pack-queue-row");
    const copy = element("div", "component-pack-queue-copy");
    copy.append(element("strong", "", item.title), element("span", "component-pack-muted", item.detail));
    row.append(badge(item.kind, item.tone), copy,
      button(item.action, item.run, "component-pack-link component-pack-queue-action"));
    queue.append(row);
  }
  if (captures.length) {
    const capturesHeading = element("div", "component-pack-section-heading");
    if (pending.length) {
      const heading = element("h3", "", `Pending captures (${pending.length})`);
      heading.dataset.componentPackFocus = "capture-pending";
      heading.tabIndex = -1;
      capturesHeading.append(heading);
      page.append(capturesHeading);
    }
    const list = element("div", "component-pack-queue");
    const renderCapture = (receipt: typeof captures[number], historyItem = false): HTMLElement => {
      const row = element("div", "component-pack-queue-row component-pack-agent-capture-row");
      const groupKey = receipt.groupId ?? receipt.evidenceId;
      const domReceipt = model.snapshot.selectedEvidence.find((item) =>
        item.groupId === groupKey && item.representation === "dom");
      const stylesReceipt = model.snapshot.selectedEvidence.find((item) =>
        item.groupId === groupKey && item.representation === "styles");
      const groupPending = pendingCapture(receipt);
      const masks = receipt.autoMask?.status === "masked" ? receipt.autoMask.masks.length : 0;
      const [label, tone, detail] = receipt.review === "auto-masked" && !groupPending
        ? [`Auto-masked`, "positive" as const,
            `${masks} ${masks === 1 ? "region" : "regions"} masked. Counts as reviewed for coverage and fidelity.`]
        : receipt.review === "reviewed" && !groupPending
          ? ["Accepted", "positive" as const, "You accepted this capture."]
          : receipt.review === "rejected"
            ? ["Rejected", "danger" as const, "This capture does not count for coverage or fidelity."]
            : ["Needs review", "warning" as const,
                groupPending && receipt.review === "auto-masked"
                  ? "Review the captured page structure and styles to accept this capture group. The screenshot passed automatic masking."
                  : receipt.autoMask?.reason ?? "Automatic masking did not run for this capture."];
      const copy = element("div", "component-pack-queue-copy");
      const identity = captureLabel(model, receipt);
      const surface = identity.surface;
      const matches = history.filter((item) => captureLabel(model, item).title === identity.title &&
        captureLabel(model, item).detail === identity.detail);
      const ordinal = matches.indexOf(receipt) + 1;
      const captureDetail = [
        matches.length > 1 ? `Capture ${ordinal}` : "",
        identity.detail,
        receipt.review === "auto-masked" && !groupPending ? `${masks} ${masks === 1 ? "region" : "regions"} masked` : "",
      ].filter(Boolean).join(" · ");
      copy.append(element("strong", "", identity.title),
        element("span", "component-pack-muted", historyItem ? captureDetail : detail));
      let textPayloadsLoaded = false;
      const acceptButton = options.onReviewEvidence && groupPending
        ? button("Accept", () => {
            void options.onReviewEvidence!(
              receipt.evidenceId,
              "accept",
              Boolean(domReceipt && stylesReceipt && textPayloadsLoaded),
            );
          }, `component-pack-button${pending[0] === receipt ? " primary" : ""}`)
        : null;
      if (acceptButton) acceptButton.dataset.componentPackFocus = `capture-accept-${receipt.evidenceId}`;
      const textSummary = domReceipt && stylesReceipt ? element("div") : null;
      const loadText = () => {
        if (!domReceipt || !stylesReceipt || !textSummary || textSummary.dataset.loaded) return;
        textSummary.dataset.loaded = "true";
        if (acceptButton) acceptButton.disabled = true;
        textSummary.append(
          element("h4", "", "Capture details"),
          element("p", "", "Loading capture details…"),
        );
        void Promise.all([
          options.loadEvidence(domReceipt.evidenceId),
          options.loadEvidence(stylesReceipt.evidenceId),
        ]).then(([domLoaded, stylesLoaded]) => {
          const decoder = new TextDecoder("utf-8", { fatal: false });
          const summary = summarizePackCaptureGroup(
            decoder.decode(domLoaded.bytes),
            decoder.decode(stylesLoaded.bytes),
          );
          const regions = summary.ok ? summary.summary.viewportRegions : undefined;
          textSummary.replaceChildren(element("h4", "", regions ? "Captured page layout and styles" : "Captured page text and styles"));
          if (!summary.ok) {
            textSummary.append(element("p", "", "Demo Creator could not read the capture details."));
            return;
          }
          const list = element("ul");
          for (const text of regions ?? summary.summary.texts) list.append(element("li", "", text));
          if (summary.summary.additionalTextCount > 0) {
            list.append(element(
              "li",
              "",
              `and ${summary.summary.additionalTextCount} more`,
            ));
          }
          textSummary.append(list);
          const counts = [
            `${summary.summary.elementCount} ${regions ? "layout boxes" : "elements"}`,
            `${summary.summary.styleSetCount} style sets`,
          ];
          if (summary.summary.replacedValueCount > 0) {
            counts.push(
              `${summary.summary.replacedValueCount} values replaced with placeholders`,
            );
          }
          textSummary.append(element("p", "", counts.join(" · ")));
          textPayloadsLoaded = true;
          if (acceptButton) acceptButton.disabled = false;
        }).catch(() => {
          textSummary.replaceChildren(
            element("h4", "", "Capture details"),
            element("p", "", "Demo Creator could not read the capture details."),
          );
        });
      };
      if (historyItem) {
        copy.prepend(badge(label, tone));
        row.append(copy);
        const expanded = element("details", "component-pack-capture-details");
        const summary = element("summary", "", "Inspect capture");
        summary.dataset.componentPackFocus = `capture-inspect-${receipt.evidenceId}`;
        expanded.open = state.expandedCaptures?.includes(receipt.evidenceId) ?? false;
        expanded.append(summary);
        let mounted = false;
        const mount = () => {
          if (!expanded.open) return;
          if (!mounted) {
            const content = element("div", "component-pack-capture-content");
            content.append(element("p", "component-pack-muted", detail));
            content.append(element("code", "component-pack-muted", receipt.evidenceId));
            content.append(evidenceImage(receipt.evidenceId, model, options, `${surface} capture`));
            if (textSummary) content.append(textSummary);
            if (options.onReviewEvidence && receipt.review !== "rejected") {
              const reject = button("Reject", () => {
                void options.onReviewEvidence!(receipt.evidenceId, "reject");
              }, "component-pack-link");
              reject.dataset.componentPackFocus = `capture-reject-${receipt.evidenceId}`;
              content.append(reject);
            }
            expanded.append(content);
            mounted = true;
            loadText();
          }
        };
        expanded.addEventListener("toggle", () => {
          const ids = new Set(state.expandedCaptures ?? []);
          if (expanded.open) ids.add(receipt.evidenceId);
          else ids.delete(receipt.evidenceId);
          state.expandedCaptures = [...ids];
          mount();
        });
        mount();
        row.append(expanded);
        return row;
      }
      if (textSummary) { copy.append(textSummary); loadText(); }
      const thumbnail = element("div", "component-pack-thumbnail");
      thumbnail.append(evidenceImage(receipt.evidenceId, model, options, `${surface} capture`));
      const actions = element("div", "component-pack-queue-actions");
      if (options.onReviewEvidence) {
        if (groupPending && acceptButton) actions.append(acceptButton);
        if (receipt.review !== "rejected") {
          const reject = button("Reject", () => { void options.onReviewEvidence!(receipt.evidenceId, "reject"); },
            "component-pack-link");
          reject.dataset.componentPackFocus = `capture-reject-${receipt.evidenceId}`;
          actions.append(reject);
        }
      }
      row.append(badge(label, tone), copy, thumbnail, actions);
      return row;
    };
    for (const receipt of pending) list.append(renderCapture(receipt));
    if (pending.length) page.append(list);
    if (history.length) {
      const historyDetails = element("details", "component-pack-capture-history");
      const summary = element("summary", "", `Reviewed captures (${history.length})`);
      summary.dataset.componentPackFocus = "capture-history";
      historyDetails.open = state.captureHistoryOpen ?? false;
      historyDetails.addEventListener("toggle", () => { state.captureHistoryOpen = historyDetails.open; });
      historyDetails.append(summary);
      const statuses = [
        ["auto-masked", "Auto-masked"],
        ["reviewed", "Accepted"],
        ["rejected", "Rejected"],
      ] as const;
      const counts = statuses.map(([status, label]) => {
        const count = history.filter((receipt) => receipt.review === status).length;
        return count ? `${count} ${label.toLowerCase()}` : "";
      }).filter(Boolean);
      if (counts.length) historyDetails.append(element("p", "component-pack-muted", counts.join(" · ")));
      const historyList = element("div", "component-pack-queue");
      historyDetails.append(historyList);
      let mounted = false;
      const mount = () => {
        if (mounted || !historyDetails.open) return;
        for (const receipt of history) historyList.append(renderCapture(receipt, true));
        mounted = true;
      };
      historyDetails.addEventListener("toggle", mount);
      mount();
      page.append(historyDetails);
    }
  }

  if (items.length) page.append(element("h3", "", "More to resolve"), queue);

  if (options.onSetStrictVisual) {
    const settings = element("details", "component-pack-optional");
    settings.append(element("summary", "", "Visual check settings"));
    const row = element("div", "component-pack-heading-row");
    row.append(element("p", "component-pack-muted", "5% pixels; 4 CSS pixels for position or size."));
    const toggle = button(
      (model.snapshot.strictVisual ?? true) ? "On" : "Off",
      () => { void options.onSetStrictVisual?.(!(model.snapshot.strictVisual ?? true)); },
      "component-pack-link component-pack-queue-action",
    );
    toggle.setAttribute("aria-label", "Strict visual checks");
    toggle.setAttribute("aria-pressed", String(model.snapshot.strictVisual ?? true));
    row.append(toggle);
    settings.append(row);
    page.append(settings);
  }

  const pagesHeading = element("div", "component-pack-section-heading");
  pagesHeading.append(
    element("h3", "", "Pages and forms"),
    button("Browse all patterns", () => { state.view = "patterns"; render(); }, "component-pack-link"),
  );
  page.append(pagesHeading);
  const thumbnails = element("div", "component-pack-thumbnails");
  for (const pattern of model.patterns.slice(0, 3)) {
    const evidence = pattern.evidence[0];
    const card = element("article", "component-pack-thumbnail");
    const bar = element("div", "component-pack-thumbnail-bar");
    bar.append(element("strong", "", pattern.name), button("View", () => {
      state.patternId = pattern.patternId;
      state.view = "patterns";
      render();
    }, "component-pack-link"));
    card.append(bar, evidenceImage(evidence?.evidenceId, model, options, `${pattern.name} capture`));
    thumbnails.append(card);
  }
  page.append(thumbnails);

  const designHeading = element("div", "component-pack-section-heading");
  designHeading.append(
    element("h3", "", "Design values"),
    button("Open design", () => { state.view = "design"; render(); }, "component-pack-link"),
  );
  page.append(designHeading);
  const swatches = element("div", "component-pack-swatch-row");
  for (const value of Object.values(model.values).flat().filter((item) =>
    /^#[\da-f]{3,8}$/iu.test(item.value)).slice(0, 5)) {
    const swatch = element("span", "component-pack-value-row");
    const color = element("span", "component-pack-swatch");
    color.style.backgroundColor = value.value;
    swatch.append(color, element("span", "", value.role), element("code", "", value.value));
    swatches.append(swatch);
  }
  page.append(swatches);
  host.append(page);
}

function renderDesign(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): void {
  const page = element("section", "component-pack-page");
  const heading = element("div", "component-pack-heading-row");
  const title = element("div");
  title.append(element("h2", "", "Design values"),
    element("p", "component-pack-muted", "Measured values from the captured interface."));
  heading.append(title, button("View evidence",
    () => openSources(state, options, render), "component-pack-link"));
  page.append(heading);
  const grid = element("div", "component-pack-design-grid");
  for (const [categoryId, label] of Object.entries(packDesignCategories)) {
    const section = element("section", "component-pack-design-group");
    section.append(element("h3", "", label));
    const values = model.values[categoryId] ?? [];
    if (!values.length) {
      section.append(element("p", "component-pack-muted", "Evidence missing"));
    } else {
      for (const value of values) {
        const row = element("div", "component-pack-value-row");
        if (/^#[\da-f]{3,8}$/iu.test(value.value)) {
          const color = element("span", "component-pack-swatch");
          color.style.backgroundColor = value.value;
          row.append(color);
        } else if (categoryId === "spacing") {
          const bar = element("span", "component-pack-spacing-sample");
          const width = Number.parseFloat(value.value);
          bar.style.width = Number.isFinite(width) ? `${Math.max(2, Math.min(80, width))}px` : "16px";
          row.append(bar);
        }
        row.append(element("span", "", value.role), element("code", "", value.value));
        if (value.evidenceId) {
          row.append(button("Evidence", () => openSources(state, options, render), "component-pack-link"));
        }
        section.append(row);
      }
    }
    grid.append(section);
  }
  const motion = element("section", "component-pack-design-group");
  motion.append(element("h3", "", "Motion sample"));
  const sample = element("span", "component-pack-motion-sample");
  sample.setAttribute("aria-hidden", "true");
  const play = button("Play sample", () => sample.classList.toggle("playing"));
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    play.textContent = "Show end state";
    play.addEventListener("click", () => sample.classList.toggle("end-state"));
  }
  motion.append(play, sample);
  grid.append(motion);
  page.append(grid);
  host.append(page);
}

function previewPanes(
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  kind: "component" | "pattern",
  onOpenSources: () => void,
): { host: HTMLElement; previewTarget: HTMLElement } {
  const wrapper = element("div", "component-pack-comparison-wrap");
  wrapper.classList.add(`component-pack-${kind}-comparison`);
  const switcher = element("div", "component-pack-preview-switch");
  switcher.setAttribute("aria-label", "Visible preview");
  for (const side of ["rebuild", "original"] as const) {
    const control = button(
      side === "original" ? "Original capture" : "Pack rebuild",
      () => {
        state.previewSide = side;
        const active = wrapper.querySelectorAll<HTMLElement>(".component-pack-comparison-pane");
        active.forEach((pane) => pane.classList.toggle("visible", pane.dataset.side === side));
        switcher.querySelectorAll("button").forEach((item) =>
          item.setAttribute("aria-pressed", String(item.dataset.side === side)));
      },
      side === state.previewSide ? "component-pack-button primary" : "component-pack-button",
    );
    control.dataset.side = side;
    control.setAttribute("aria-pressed", String(side === state.previewSide));
    switcher.append(control);
  }
  wrapper.append(switcher);

  const comparison = element("div", "component-pack-comparison");
  const original = element("section", `component-pack-comparison-pane${state.previewSide === "original" ? " visible" : ""}`);
  original.dataset.side = "original";
  const originalBar = element("header", "component-pack-pane-bar");
  originalBar.append(element("strong", "", "Original capture"),
    button("View evidence", onOpenSources, "component-pack-link"));
  const evidenceId = kind === "component"
    ? [...model.componentResults.values()].find((item) =>
        item.componentId === state.componentId && item.profileId === state.profileId &&
        item.stateId === state.stateId)?.evidenceId
    : model.patterns.find((pattern) => pattern.patternId === state.patternId)?.evidence.find((item) =>
        item.profileId === state.profileId && item.stateId === state.patternStateId)?.evidenceId;
  original.append(originalBar, evidenceImage(evidenceId, model, options, "Reviewed source capture"));

  const rebuild = element("section", `component-pack-comparison-pane rebuild${state.previewSide === "rebuild" ? " visible" : ""}`);
  rebuild.dataset.side = "rebuild";
  const rebuildBar = element("header", "component-pack-pane-bar");
  rebuildBar.append(element("strong", "", "Pack rebuild"), element("span", "component-pack-muted", "Isolated preview"));
  const target = element("div", "component-pack-rebuild-viewport");
  target.setAttribute("role", "region");
  target.setAttribute("aria-label", "Sandboxed Pack rebuild");
  target.tabIndex = 0;
  const previewItem = kind === "component" ? {
    kind,
    componentId: state.componentId,
    stateId: state.stateId,
    profileId: state.profileId,
  } : {
    kind,
    patternId: state.patternId,
    stateId: state.patternStateId,
    profileId: state.profileId,
  };
  if (options.mountIsolatedPreview) {
    options.mountIsolatedPreview(target, previewItem);
  } else if (model.snapshot.preview.status === "failed" || model.snapshot.preview.status === "blocked") {
    const failed = element("div", "component-pack-preview-failure");
    failed.append(element("strong", "", "Preview failed"),
      element("p", "component-pack-muted", model.snapshot.preview.findings[0]?.message ?? "The Pack rebuild could not render."),
      button("Retry preview", () => { void options.onRetryPreview(); }));
    target.append(failed);
  } else if (model.snapshot.preview.status === "initializing") {
    target.append(element("span", "component-pack-loading", `Rendering the ${kind}…`));
  } else if (model.snapshot.preview.status === "not-run" || model.snapshot.preview.status === "closed") {
    target.append(element("span", "component-pack-loading", "The isolated preview will open here."));
  }
  rebuild.append(rebuildBar, target);
  if (model.snapshot.preview.status === "initializing" || model.snapshot.preview.status === "ready") {
    rebuild.append(button("Close preview", () => {
      void options.onClosePreview?.();
    }));
  }
  comparison.append(original, rebuild);
  wrapper.append(comparison);
  return { host: wrapper, previewTarget: target };
}

function renderComponents(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): { previewTarget: HTMLElement } {
  const page = element("section", "component-pack-page");
  const planned = model.plannedComponents.find((item) => item.componentId === state.componentId);
  const component = planned ? undefined
    : model.components.find((item) => item.componentId === state.componentId) ?? model.components[0];
  if (!component) {
    const shown = planned ?? model.plannedComponents[0];
    options.onComponentSelectionChange?.(shown?.componentId ?? null);
    const heading = element("div", "component-pack-heading-row");
    heading.append(element("h2", "", "Components"), element("span", "component-pack-muted",
      `${model.components.length} in Pack · ${model.plannedComponents.length} planned`));
    page.append(heading);
    if (shown) {
      state.componentId = shown.componentId;
      renderPlannedComponent(page, shown, model, options);
    } else {
      page.append(element("p", "component-pack-muted",
        "No components yet. The agent adds each component after it captures the source."));
    }
    host.append(page);
    return { previewTarget: element("div") };
  }
  if (state.componentId !== component.componentId) state.componentId = component.componentId;
  options.onComponentSelectionChange?.(component.name);
  const profile = model.snapshot.candidate?.output.compatibility.renderProfiles.find(
    (item) => item.profileId === state.profileId,
  ) ?? model.snapshot.candidate?.output.compatibility.renderProfiles[0];
  if (profile && state.profileId !== profile.profileId) state.profileId = profile.profileId;
  const selectedState = component.supportedStates.some((item) => item.stateId === state.stateId)
    ? state.stateId : component.supportedStates[0]?.stateId ?? "default";
  state.stateId = selectedState;
  const result = model.componentResults.get(`${component.componentId}\0${state.profileId}\0${state.stateId}`);

  const heading = element("div", "component-pack-heading-row");
  heading.append(element("h2", "", "Components"),
    element("span", "component-pack-muted", `${model.components.length} in Pack`));
  page.append(heading);

  const details = element("div", "component-pack-detail-heading");
  const componentTitle = element("div");
  componentTitle.append(element("h3", "", component.name),
    element("span", "component-pack-muted", `${componentCategory(component)} · Variant and state samples`));
  details.append(componentTitle);
  details.append(selectControl("Render profile", state.profileId,
    (model.snapshot.candidate?.output.compatibility.renderProfiles ?? []).map((item) => [
      item.profileId,
      `${item.width} × ${item.height} · ${item.theme} · ${item.uiScale}%`,
    ]),
    (value) => { state.profileId = value; render(); }));
  page.append(details);

  const states = element("div", "component-pack-states");
  states.setAttribute("aria-label", "Component states");
  for (const stateName of fullComponentStates()) {
    const supported = component.supportedStates.find((item) => item.stateId === stateName);
    const caseResult = model.componentResults.get(
      `${component.componentId}\0${state.profileId}\0${stateName}`,
    );
    const rebuildPath = caseResult?.evidencePaths.find((path) => /preview.*\.png$/iu.test(path));
    const control = button(componentPackStateLabels[stateName] ?? stateName, () => {
      if (!supported) return;
      if (!rebuildPath && !caseResult?.evidenceId) {
        options.onDraftChat(recaptureText(
          component.name, componentPackStateLabels[stateName] ?? stateName, state.profileId,
        ));
        return;
      }
      state.stateId = stateName;
      render();
      void options.onPreview(component.componentId, state.profileId, stateName);
    }, `component-pack-state${state.stateId === stateName ? " active" : ""}`);
    control.disabled = !supported;
    control.setAttribute("aria-pressed", String(state.stateId === stateName));
    const label = element("span", "component-pack-state-label",
      componentPackStateLabels[stateName] ?? stateName);
    control.replaceChildren(label);
    if (!supported) {
      control.append(element("span", "component-pack-state-missing", "Not applicable"));
    } else {
      const sample = element("span", "component-pack-state-preview");
      if (rebuildPath && options.loadArtifact) {
        loadImage(sample, `artifact:${model.snapshot.candidate?.contentHash ?? ""}:${rebuildPath}`,
          () => options.loadArtifact!(rebuildPath),
          `${component.name}, ${stateName} Pack rebuild`);
      } else if (caseResult?.evidenceId) {
        const receipt = model.evidenceById.get(caseResult.evidenceId);
        loadImage(sample, `evidence:${caseResult.evidenceId}:${receipt?.sha256 ?? ""}`,
          () => options.loadEvidence(caseResult.evidenceId),
          `${component.name}, ${stateName} original capture`);
      } else {
        sample.append(element("span", "component-pack-state-missing",
          "Not captured · Select to recapture"));
      }
      control.append(sample);
    }
    states.append(control);
  }
  states.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const controls = Array.from(states.querySelectorAll<HTMLButtonElement>("button"))
      .filter((item) => !item.disabled);
    const currentIndex = controls.indexOf(document.activeElement as HTMLButtonElement);
    const offset = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    controls[(currentIndex + offset + controls.length) % controls.length]?.focus();
  });
  page.append(states);

  const comparisonHeading = element("div", "component-pack-heading-row");
  const comparisonTitle = element("div", "component-pack-comparison-title");
  comparisonTitle.append(
    element("h3", "", `${componentPackStateLabels[state.stateId] ?? state.stateId} comparison`),
    statusBadge(result?.status ?? "evidence-missing"),
    ...(result?.differingPixelRatio === null || result?.differingPixelRatio === undefined
      ? []
      : [element("code", "", `${(result.differingPixelRatio * 100).toFixed(2)}% / ${(result.threshold * 100).toFixed(0)}% limit`)]),
  );
  comparisonHeading.append(comparisonTitle);
  const pixels = button("Pixel overlay", () => {
    state.showPixels = !state.showPixels;
    render();
  }, "component-pack-button");
  pixels.setAttribute("aria-pressed", String(state.showPixels));
  comparisonHeading.append(pixels);
  page.append(comparisonHeading);
  const panes = previewPanes(model, state, options, "component",
    () => openSources(state, options, render));
  if (state.showPixels) panes.host.classList.add("show-pixels");
  page.append(panes.host);

  const parts = element("div", "component-pack-detail-footer");
  parts.append(element("strong", "", "Parts"),
    ...component.controls.flatMap((control) => [control.controlId, control.targetId])
      .filter((part, index, all) => all.indexOf(part) === index)
      .slice(0, 6).map((part) => element("span", "component-pack-pill", part)));
  if (model.sampleValue) parts.append(element("span", "component-pack-sample-tag", "Sample value"));
  parts.append(button("Ask to recapture", () =>
    options.onDraftChat(recaptureText(component.name, componentPackStateLabels[state.stateId] ?? state.stateId, state.profileId)),
  "component-pack-link"));
  page.append(parts);
  host.append(page);
  return { previewTarget: panes.previewTarget };
}

function renderPatterns(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): { previewTarget: HTMLElement } {
  const page = element("section", "component-pack-page");
  const pattern = model.patterns.find((item) => item.patternId === state.patternId) ?? model.patterns[0];
  if (!pattern) {
    page.append(element("h2", "", "Pages and forms"), element("p", "component-pack-muted", "No page patterns are saved."));
    host.append(page);
    return { previewTarget: element("div") };
  }
  if (state.patternId !== pattern.patternId) state.patternId = pattern.patternId;
  const example = pattern.evidence.find((item) => item.profileId === state.profileId &&
    item.stateId === state.patternStateId) ?? pattern.evidence[0];
  if (example) {
    state.profileId = example.profileId;
    state.patternStateId = example.stateId;
  }
  const result = model.patternResults.get(
    `${pattern.patternId}\0${state.profileId}\0${state.patternStateId}\0${example?.evidenceId ?? ""}`,
  );
  const layouts = pattern.layouts.filter((layout) => layout.profileId === state.profileId);
  const layout = layouts.find((item) => item.stateId === state.patternStateId) ?? layouts[0];

  page.append(element("p", "component-pack-breadcrumb",
    `Pages and forms · ${pageTypeLabel(pattern.type)}`));
  const heading = element("div", "component-pack-heading-row");
  heading.append(element("h2", "", pattern.name), statusBadge(result?.status ?? "evidence-missing"));
  page.append(heading);
  const toolbar = element("div", "component-pack-pattern-toolbar");
  toolbar.append(selectControl("Render profile", state.profileId,
    [...new Set(pattern.evidence.map((item) => item.profileId))].map((id) => {
      const profile = model.snapshot.candidate?.output.compatibility.renderProfiles.find((item) => item.profileId === id);
      return [id, profile ? `${profile.width} px` : id];
    }), (value) => { state.profileId = value; render(); }));
  toolbar.append(selectControl("Pattern state", state.patternStateId,
    [...new Set(pattern.evidence.map((item) => item.stateId))].map((id) => [id, id]),
    (value) => { state.patternStateId = value; render(); }));
  if (layout?.form?.steps.length) {
    toolbar.append(selectControl("Wizard step", state.patternStepId,
      layout.form.steps.map((step) => [step.stepId, step.name]),
      (value) => { state.patternStepId = value; render(); }));
  }
  const regions = button("Regions", () => { state.showRegions = !state.showRegions; render(); });
  regions.setAttribute("aria-pressed", String(state.showRegions));
  const pixels = button("Pixel overlay", () => { state.showPixels = !state.showPixels; render(); });
  pixels.setAttribute("aria-pressed", String(state.showPixels));
  toolbar.append(regions, pixels);
  page.append(toolbar);

  const panes = previewPanes(model, state, options, "pattern",
    () => openSources(state, options, render));
  if (state.showRegions) panes.host.classList.add("show-regions");
  if (state.showPixels) panes.host.classList.add("show-pixels");
  page.append(panes.host);

  const inspection = element("div", "component-pack-inspection");
  const structure = element("section");
  structure.append(element("h3", "", "Structure"));
  if (result?.structureDifferences.length) {
    for (const difference of result.structureDifferences) {
      const row = element("p", "component-pack-structure-difference");
      row.append(element("span", "component-pack-status-dot differences-found"),
        element("strong", "", difference.field.replaceAll("-", " ")),
        element("span", "component-pack-muted", `Expected ${difference.expected}; rebuild shows ${difference.actual}.`));
      structure.append(row);
    }
  } else {
    structure.append(element("p", "component-pack-muted", result
      ? "Region and field order match."
      : "No current structure result."));
  }
  const pixelsSection = element("section");
  pixelsSection.append(element("h3", "", "Pixel comparison"));
  pixelsSection.append(result?.differingPixelRatio === null || result?.differingPixelRatio === undefined
    ? element("p", "", "No current score")
    : element("p", "", `${(result.differingPixelRatio * 100).toFixed(2)}% of pixels differ · ${(
      result.threshold * 100).toFixed(0)}% limit`));
  inspection.append(structure, pixelsSection);
  page.append(inspection);
  if (layout?.form) {
    const details = element("div", "component-pack-form-details");
    details.append(element("strong", "", "Form details"));
    details.append(element("span", "", `${layout.form.groups.length} sections · ${
      layout.form.fields.map((field) => field.labelPlacement).join(", ") || "No label data"}`));
    details.append(element("span", "component-pack-sample-tag", "Sample value"));
    page.append(details);
  }
  host.append(page);
  return { previewTarget: panes.previewTarget };
}

function renderCoverage(
  host: HTMLElement,
  model: ComponentPackEditorModel,
  state: ComponentPackEditorState,
  options: ComponentPackEditorOptions,
  render: () => void,
): void {
  const page = element("section", "component-pack-page");
  const completed = coverageCompletion(model.coverage);
  page.append(element("h2", "", "Coverage"),
    element("p", "component-pack-muted",
      `${completed.covered} of ${completed.total} required checks are covered. ${
        coverageNextAction(model.coverage, model.snapshot.build?.status === "succeeded")}`));
  const coverage = model.coverage;
  const summary = element("div", "component-pack-summary");
  summary.append(
    element("span", "", `${coverage.buildingBlocks.filter((item) => item.status !== "missing" && !item.gap).length} / ${coverage.buildingBlocks.filter((item) => item.status !== "missing").length} selected building blocks resolved`),
    element("span", "", `${coverage.pages.filter((item) => item.target > 0 && item.count >= item.target).length} / ${coverage.pages.filter((item) => item.target > 0).length} selected page types complete`),
    element("span", "", `${coverage.design.filter((item) => item.count > 0).length} / ${coverage.design.length} design value groups available`),
    element("span", "", `${coverage.componentStates.filter((item) => item.count >= item.total).length} / ${coverage.componentStates.length} components complete`),
  );
  page.append(summary);
  page.append(element("h3", "component-pack-section-heading", "Building blocks"));
  const blockTable = element("table", "component-pack-coverage-table");
  const blockHead = element("thead");
  const blockHeadRow = element("tr");
  blockHeadRow.append(
    element("th", "", "Building block"),
    element("th", "", "Status"),
    element("th", "", "Evidence or mapping"),
  );
  blockHead.append(blockHeadRow);
  const blockBody = element("tbody");
  for (const item of coverage.buildingBlocks) {
    const row = element("tr");
    const status = item.status === "supported" ? "Supported"
      : item.status === "absent" ? "Not present"
        : item.status === "blocked" ? "Blocked" : "Needs a decision";
    row.append(
      element("td", "", item.label),
      element("td", "", status),
      element("td", "", item.note ?? "No coverage entry"),
    );
    blockBody.append(row);
  }
  blockTable.append(blockHead, blockBody);
  const blockScroll = element("div", "component-pack-table-scroll");
  blockScroll.append(blockTable);
  page.append(blockScroll);
  for (const group of componentPackCoverageGroups(coverage)) {
    const section = element("section", "component-pack-coverage-group");
    const heading = element("div", "component-pack-coverage-group-heading");
    const title = element("div");
    title.append(element("h3", "", group.title), element("p", "component-pack-muted", group.summary));
    heading.append(title);
    if (group.missing.length) {
      heading.append(button("Ask to capture missing evidence", () =>
        options.onDraftChat(group.prompt), "component-pack-link"));
    }

    section.append(heading);
    for (const gap of group.missing) {
      const row = element("div", "component-pack-coverage-gap missing");
      row.append(element("span", "", gap));
      section.append(row);
    }
    if (group.complete.length) {
      const complete = element("details", "component-pack-coverage-complete");
      complete.append(element("summary", "", `Show ${group.complete.length} complete ${group.complete.length === 1 ? "item" : "items"}`));
      const list = element("ul");
      for (const item of group.complete) list.append(element("li", "", item));
      complete.append(list);
      section.append(complete);
    }
    page.append(section);
  }
  if (coverage.residualGaps.length) {
    const section = element("section", "component-pack-coverage-group");
    section.append(element("h3", "", "Differences after comparison"),
      element("p", "component-pack-muted", `${coverage.residualGaps.length} saved items differ from the reviewed evidence.`));
    for (const gap of coverage.residualGaps) {
      section.append(element("div", "component-pack-coverage-gap missing", gap));
    }
    page.append(section);
  }
  if (coverage.fidelityWarnings.length) {
    const section = element("section", "component-pack-coverage-group");
    section.append(
      element("h3", "", "Visual warnings"),
      element("p", "component-pack-muted", "These results do not block completion."),
    );
    for (const result of coverage.fidelityWarnings) {
      const label = "componentId" in result ? result.componentId : result.patternId;
      const score = result.differingPixelRatio === null ? "No pixel score"
        : `${(result.differingPixelRatio * 100).toFixed(2)}% pixels differ`;
      section.append(element("div", "component-pack-coverage-gap", `${label}: ${score}.`));
    }
    page.append(section);
  }
  if (coverage.optionalGaps.length) {
    const section = element("details", "component-pack-coverage-group");
    section.append(element("summary", "", `Show ${coverage.optionalGaps.length} optional breadth items`));
    for (const gap of coverage.optionalGaps) {
      section.append(element("div", "component-pack-coverage-gap", gap));
    }
    page.append(section);
  }
  page.append(element("h3", "component-pack-section-heading", "Page types"));
  const table = element("table", "component-pack-coverage-table");
  const head = element("thead");
  const headRow = element("tr");
  headRow.append(element("th", "", "Page type"), element("th", "", "Reviewed examples"), element("th", "", "Action"));
  head.append(headRow);
  const body = element("tbody");
  for (const item of coverage.pages) {
    const row = element("tr");
    row.append(element("td", "", item.label),
      element("td", "", item.note ?? `${item.count} / ${item.target}`),
      element("td"));
    const action = item.note?.startsWith("Not present")
      ? button("View evidence", () => openSources(state, options, render), "component-pack-link")
      : button("Open patterns", () => { state.view = "patterns"; render(); }, "component-pack-link");
    row.lastElementChild?.append(action);
    body.append(row);
  }
  table.append(head, body);
  const scroll = element("div", "component-pack-table-scroll");
  scroll.append(table);
  page.append(scroll);
  host.append(page);
}

export function coverageCompletion(
  coverage: ComponentPackEditorModel["coverage"],
): { covered: number; total: number } {
  const covered = coverage.buildingBlocks.filter((item) =>
    item.status !== "missing" && !item.gap).length
    + coverage.pages.filter((item) => item.target > 0 && item.count >= item.target).length
    + (coverage.design.some((item) => item.count > 0) ? 1 : 0)
    + coverage.componentStates.filter((item) => item.count >= item.total).length
    + coverage.components.count
    + coverage.patterns.count;
  const total = coverage.buildingBlocks.filter((item) => item.status !== "missing").length
    + coverage.pages.filter((item) => item.target > 0).length
    + 1
    + coverage.componentStates.length
    + coverage.components.total
    + coverage.patterns.total;
  return { covered, total };
}

export function coverageNextAction(
  coverage: ComponentPackEditorModel["coverage"],
  buildSucceeded = false,
): string {
  if (coverage.blockers.length || coverage.fidelityMissing.length) {
    return "Open an incomplete group and resolve the remaining evidence gaps.";
  }

  if (coverage.residualGaps.length) {
    return "Review the remaining differences after comparison.";
  }
  if (coverage.fidelityWarnings.length) return "Review the visual warnings before accepting the Pack.";
  return buildSucceeded
    ? "Review the completed Pack."
    : "Build the Pack preview.";
}

export function coverageReadyStatus(
  coverage: ComponentPackEditorModel["coverage"],
  buildSucceeded: boolean,
): string | null {
  if (coverage.blockers.length || coverage.fidelityMissing.length ||
      coverage.residualGaps.length) return null;
  return buildSucceeded ? "The Pack preview is ready." : "No coverage gaps remain.";
}

export function renderComponentPackEditor(
  host: HTMLElement,
  snapshot: PackWorkspaceSnapshotV1,
  options: ComponentPackEditorOptions,
): ComponentPackEditorHandle {
  const model = componentPackEditorModel(snapshot);
  const state = options.state ?? createComponentPackEditorState(snapshot);
  let lastSelectedComponent: string | null | undefined;
  let lastPreview: string | undefined;
  const editorOptions: ComponentPackEditorOptions = {
    ...options,
    onComponentSelectionChange: (componentName) => {
      if (componentName === lastSelectedComponent) return;
      lastSelectedComponent = componentName;
      options.onComponentSelectionChange?.(componentName);
    },
    onPreview: async (componentId, profileId, stateId) => {
      const key = `${componentId}\0${profileId}\0${stateId}`;
      if (key === lastPreview) return;
      lastPreview = key;
      await options.onPreview(componentId, profileId, stateId);
    },
  };
  host.className = "component-pack-editor-host component-pack-editor";
  let previewTarget: HTMLElement | null = null;
  const render = () => {
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active?.dataset.componentPackFocus;
    const selection = active instanceof HTMLInputElement && active.type === "search"
      ? [active.selectionStart, active.selectionEnd] : null;
    host.replaceChildren();
    const browse = button("Browse Pack", () => {
      state.navigatorOpen = !state.navigatorOpen;
      render();
    }, "component-pack-browse");
    browse.setAttribute("aria-expanded", String(state.navigatorOpen));
    host.append(browse);
    const layout = element("div", `component-pack-layout${state.navigatorOpen ? " nav-open" : ""}`);
    renderNavigator(layout, model, state, render);
    const content = element("div", "component-pack-content");
    if (state.view !== "components") editorOptions.onComponentSelectionChange?.(null);
    if (state.view === "overview") renderOverview(content, model, state, editorOptions, render);
    else if (state.view === "design") renderDesign(content, model, state, editorOptions, render);
    else if (state.view === "components") {
      const result = renderComponents(content, model, state, editorOptions, render);
      previewTarget = result.previewTarget;
      if (state.componentId && state.profileId && state.stateId &&
          snapshot.preview.status === "not-run") {
        void editorOptions.onPreview(state.componentId, state.profileId, state.stateId);
      }
    } else if (state.view === "patterns") {
      const result = renderPatterns(content, model, state, editorOptions, render);
      previewTarget = result.previewTarget;
      const pattern = model.patterns.find((item) => item.patternId === state.patternId);
      const layout = pattern?.layouts.find((item) =>
        item.profileId === state.profileId && item.stateId === state.patternStateId);
      const component = layout?.placements[0];
      if (component && state.profileId &&
          snapshot.preview.status === "not-run") {
        void editorOptions.onPreview(component.componentId, state.profileId,
          component.stateId ?? state.patternStateId);
      }
    } else if (state.view === "dependencies") renderDependencies(content, model, editorOptions);
    else if (state.view === "sources") renderSources(content, model, editorOptions);
    else renderCoverage(content, model, state, editorOptions, render);
    layout.append(content);
    host.append(layout);
    if (focusKey) {
      const target = host.querySelector<HTMLElement>(`[data-component-pack-focus="${focusKey}"]`);
      target?.focus();
      if (target instanceof HTMLInputElement && selection) target.setSelectionRange(selection[0] ?? 0, selection[1] ?? 0);
    }
  };
  render();
  return { state, previewTarget };
}
