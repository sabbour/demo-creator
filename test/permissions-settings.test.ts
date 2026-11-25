import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";

class Element {
  children: Element[] = [];
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  textContent = "";
  className = "";
  id = "";
  disabled = false;
  onClick?: () => void;
  parentElement: Element | null = null;
  querySelector(selector: string): Element | null {
    return this.all().find((node) =>
      selector.startsWith(".")
        ? node.className.split(/\s+/u).includes(selector.slice(1))
        : node.id === selector.replace(/^#/u, "")
    ) ?? null;
  }
  replaceWith(element: Element): void {
    if (!this.parentElement) return;
    const index = this.parentElement.children.indexOf(this);
    if (index < 0) return;
    this.parentElement.children[index] = element;
    element.parentElement = this.parentElement;
    this.parentElement = null;
  }
  append(...children: Element[]): void {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children: Element[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  all(): Element[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  contains(element: unknown): boolean { return element === this || this.all().includes(element as Element); }
  focus(): void { activeElement = this; }
}

let activeElement: Element | null = null;

test("Permissions Settings shows loading, grants, revocation, empty, and storage errors", async () => {
  const source = await readFile("src\\renderer\\permissions-settings.ts", "utf8");
  const parsed = ts.createSourceFile("permissions-settings.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((statement) => ts.isFunctionDeclaration(statement));
  assert.ok(declaration);
  const layoutSource = await readFile("src\\renderer\\settings-layout.ts", "utf8");
  const layoutFile = ts.createSourceFile("settings-layout.ts", layoutSource, ts.ScriptTarget.Latest, true);
  const layoutDeclarations = layoutFile.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement)
  );
  const javascript = ts.transpileModule([
    ...layoutDeclarations.map((statement) => statement.getText().replace(/^export\s+/u, "")),
    declaration.getText().replace(/^export\s+/u, "")
  ].join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let host: Element | null = null;
  const document = {
    createElement: () => new Element(),
    get activeElement() { return activeElement; },
    getElementById: (id: string) => host?.all().find((node) => node.id === id) ?? null
  };
  const create = runInNewContext(`${javascript}; permissionsSettings;`, {
    Error,
    rendererErrorText,
    document,
    HTMLElement: Element,
    fluentText: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
    fluentButton: (text: string, options: object) => Object.assign(new Element(), { textContent: text }, options)
  }) as (api: object) => { host: Element; refresh(): Promise<void> };
  let grants = [
    { id: "grant", capability: "external.open", target: "https://example.test", scope: "always", workspace: "workspace-1" },
    { id: "grant-next", capability: "network.fetch", target: "https://example.org", scope: "session" }
  ];
  let fail = false;
  let release!: () => void;
  let barrier = Promise.resolve();
  const revoked: string[] = [];
  const pane = create({
    getPermissionGrants: async () => { await barrier; if (fail) throw new Error("Store is invalid."); return grants; },
    revokePermissionGrant: async (id: string) => {
      revoked.push(id);
      grants = grants.filter((grant) => grant.id !== id);
    }
  });
  host = pane.host;
  const text = () => pane.host.all().map((node) => node.textContent).join(" ");
  assert.match(text(), /No permissions are saved/);
  barrier = new Promise<void>((resolve) => { release = resolve; });
  const loading = pane.refresh();
  assert.equal(pane.host.attributes.get("aria-busy"), "true");
  assert.match(text(), /Loading permissions/);
  release(); await loading;
  assert.match(text(), /Target: https:\/\/example\.test\. Scope: Always allow\./);
  assert.match(text(), /2 active permissions\./);
  const grantRow = pane.host.all().find((node) => node.className === "settings-connection-row");
  assert.ok(grantRow, "Each grant uses the shared Settings row.");
  assert.equal(grantRow.children[0]?.className, "settings-connection-copy");
  assert.equal(grantRow.children[1]?.className, "settings-row-control");
  assert.ok(grantRow.children[1]?.children.some((node) => node.id === "permissions-revoke-grant"),
    "Revoke stays inline in the grant row.");
  assert.match(text(), /Workspace ID: workspace-1/);
  pane.host.all().find((node) => node.id === "permissions-refresh")!.focus();
  await pane.refresh();
  assert.equal(activeElement?.id, "permissions-refresh");
  pane.host.all().find((node) => node.id === "permissions-revoke-grant")!.focus();
  pane.host.all().find((node) => node.id === "permissions-revoke-grant")!.onClick!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(revoked, ["grant"]);
  assert.match(text(), /1 active permission\./);
  assert.equal(activeElement?.id, "permissions-revoke-grant-next", "Revoking a grant moves focus to the next grant.");
  pane.host.all().find((node) => node.id === "permissions-revoke-grant-next")!.onClick!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(revoked, ["grant", "grant-next"]);
  assert.equal(activeElement?.id, "permissions-refresh", "Revoking the last grant moves focus to Refresh.");
  assert.match(text(), /No permissions are saved/);
  fail = true;
  await pane.refresh();
  assert.match(text(), /Store is invalid/);
  assert.ok(pane.host.all().some((node) => node.attributes.get("role") === "alert"));
});
