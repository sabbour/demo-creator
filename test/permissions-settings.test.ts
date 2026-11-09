import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

class Element {
  children: Element[] = [];
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  textContent = "";
  className = "";
  id = "";
  disabled = false;
  onClick?: () => void;
  append(...children: Element[]): void { this.children.push(...children); }
  replaceChildren(...children: Element[]): void { this.children = children; }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  all(): Element[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}

test("Permissions Settings shows loading, grants, revocation, empty, and storage errors", async () => {
  const source = await readFile("src\\renderer\\permissions-settings.ts", "utf8");
  const parsed = ts.createSourceFile("permissions-settings.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((statement) => ts.isFunctionDeclaration(statement));
  assert.ok(declaration);
  const javascript = ts.transpileModule(declaration.getText().replace(/^export\s+/u, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const create = runInNewContext(`${javascript}; permissionsSettings;`, {
    Error,
    document: { createElement: () => new Element() },
    fluentText: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
    fluentButton: (text: string, options: object) => Object.assign(new Element(), { textContent: text }, options)
  }) as (api: object) => { host: Element; refresh(): Promise<void> };
  let grants = [{ id: "grant", capability: "external.open", target: "https://example.test", scope: "always" }];
  let fail = false;
  let release!: () => void;
  let barrier = Promise.resolve();
  const revoked: string[] = [];
  const pane = create({
    getPermissionGrants: async () => { await barrier; if (fail) throw new Error("Store is invalid."); return grants; },
    revokePermissionGrant: async (id: string) => { revoked.push(id); grants = []; }
  });
  const text = () => pane.host.all().map((node) => node.textContent).join(" ");
  assert.match(text(), /No permissions are saved/);
  barrier = new Promise<void>((resolve) => { release = resolve; });
  const loading = pane.refresh();
  assert.equal(pane.host.attributes.get("aria-busy"), "true");
  assert.match(text(), /Loading permissions/);
  release(); await loading;
  assert.match(text(), /https:\/\/example.test - Always allow/);
  pane.host.all().find((node) => node.textContent === "Revoke")!.onClick!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(revoked, ["grant"]);
  assert.match(text(), /No permissions are saved/);
  fail = true;
  await pane.refresh();
  assert.match(text(), /Store is invalid/);
  assert.ok(pane.host.all().some((node) => node.attributes.get("role") === "alert"));
});
