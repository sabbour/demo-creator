import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

class Element {
  id = "";
  className = "";
  textContent = "";
  parentElement: Element | null = null;
  children: Element[] = [];
  classList = { add: (...names: string[]) => { this.className += ` ${names.join(" ")}`; } };
  constructor(readonly tag: string) {}
  get childElementCount() { return this.children.length; }
  append(...children: Element[]) {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }
  prepend(...children: Element[]) {
    for (const child of children) child.parentElement = this;
    this.children.unshift(...children);
  }
  insertBefore(child: Element, reference: Element) {
    const index = this.children.indexOf(reference);
    if (index < 0) throw new Error("NotFoundError: reference is not a child");
    child.parentElement = this;
    this.children.splice(index, 0, child);
  }
  replaceChildren(...children: Element[]) {
    this.children.forEach((child) => { child.parentElement = null; });
    this.children = [];
    this.append(...children);
  }
  setAttribute() {}
}

const source = readFileSync("src/renderer/index.ts", "utf8");
const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
const declaration = file.statements.find((statement) =>
  ts.isFunctionDeclaration(statement) && statement.name?.text === "renderEditionChanges"
);
assert.ok(declaration);
const script = ts.transpileModule(`${declaration.getText(file)}\nglobalThis.renderEditionChanges = renderEditionChanges;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText;

for (const kind of ["single", "batch"] as const) {
  test(`Changes renders navigation and filters a ${kind} proposal`, () => {
    const changes = [
      { id: "one", kind: "added", cueId: "cue", label: "First", before: "", after: "Alpha" },
      { id: "two", kind: "changed", cueId: "cue", label: "Second", before: "Old", after: "Beta" }
    ];
    const candidate = { candidateId: "candidate", projectId: "project", editionId: "edition",
      projectVersion: "v1", diff: changes, editions: [{ editionId: "edition", diff: changes }] };
    const edition = { id: "edition", name: "Edition", story: { cues: [{ id: "cue", narration: "Cue" }] } };
    const content = new Element("main");
    let updateFilter: (value: string) => void = () => {};
    const context: Record<string, unknown> = {
      document: { createElement: (tag: string) => new Element(tag) },
      content, project: { id: "project" }, version: "v1", projectConflict: false,
      chatCandidate: kind === "single" ? candidate : null,
      chatBatchCandidate: kind === "batch" ? candidate : null,
      chatAppliedChange: null, chatBatchAppliedChange: null, chatUndoId: null, chatBatchUndoId: null,
      actionFormDraft: null,
      editionReviewExpanded: new Set<string>(),
      changesFilter: "", isDirty: () => false, isWorkspaceBusy: () => false,
      getMentionDisplayLabel: () => null,
      makeSection: () => new Element("section"),
      textElement: (tag: string, text: string, className = "") => {
        const element = new Element(tag); element.textContent = text; element.className = className; return element;
      },
      inputField: (_value: string, callback: (value: string) => void) => {
        updateFilter = callback; return new Element("input-host");
      },
      labelFor: (_label: string, control: Element) => {
        const field = new Element("field-host");
        const fluentField = new Element("fluent-field");
        const slot = new Element("slot");
        slot.append(control); fluentField.append(slot); field.append(fluentField);
        return field;
      },
      button: (text: string) => { const element = new Element("button"); element.textContent = text; return element; },
      fluentIcon: () => new Element("icon"),
      renderDiffEntry: (change: { id: string }) => { const element = new Element("diff"); element.id = change.id; return element; },
      moveEditionChatDiff: () => {}, discardChatCandidate: () => {}, applyChatProposal: () => {}
    };
    runInNewContext(script, context);
    const panel = (context.renderEditionChanges as (edition: unknown) => Element | null)(edition)!;
    const details = panel.children.find((child) => child.className === "edition-review-details")!;
    const section = details.children.find((child) => child.className.includes("changes-review"))!;
    const navigation = section.children.find((child) => child.className === "edition-chat-diff-navigation")!;
    const field = section.children.find((child) => child.tag === "field-host")!;
    const groups = section.children.find((child) => child.className === "changes-groups")!;
    const count = section.children.find((child) => child.className === "changes-visible-count")!;
    assert.ok(section.children.indexOf(navigation) < section.children.indexOf(field));
    assert.equal(navigation.children[1]?.textContent, "Change 1 of 2");
    assert.equal(count.textContent, "Showing 2 of 2 changes.");
    assert.deepEqual(groups.children[0]?.children.slice(1).map((child) => child.id), ["one", "two"]);
    updateFilter("beta");
    assert.equal(count.textContent, "Showing 1 of 2 changes.");
    assert.deepEqual(groups.children[0]?.children.slice(1).map((child) => child.id), ["two"]);
  });
}
