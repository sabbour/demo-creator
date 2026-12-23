import assert from "node:assert/strict";
import test from "node:test";
import { renderChatMarkdown } from "../src/renderer/chat-markdown.js";

class TestNode {
  tagName: string;
  className = "";
  textContent = "";
  href = "";
  style: Record<string, string> = {};
  children: TestNode[] = [];
  listeners = new Map<string, (event: { preventDefault(): void }) => void>();

  constructor(tagName: string, text = "") {
    this.tagName = tagName;
    this.textContent = text;
  }

  append(...children: TestNode[]): void {
    this.children.push(...children);
  }

  addEventListener(name: string, listener: (event: { preventDefault(): void }) => void): void {
    this.listeners.set(name, listener);
  }

  get lastElementChild(): TestNode | undefined {
    return this.children.at(-1);
  }

  descendants(tagName: string): TestNode[] {
    return this.children.flatMap((child) =>
      child.tagName === tagName
        ? [child, ...child.descendants(tagName)]
        : child.descendants(tagName));
  }

  text(): string {
    return this.textContent + this.children.map((child) => child.text()).join("");
  }
}

function withTestDocument(run: () => void): void {
  const previous = globalThis.document;
  const document = {
    createElement(tagName: string) {
      return new TestNode(tagName.toUpperCase());
    },
    createTextNode(text: string) {
      return new TestNode("#text", text);
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  try {
    run();
  } finally {
    if (previous === undefined) delete (globalThis as { document?: Document }).document;
    else Object.defineProperty(globalThis, "document", { configurable: true, value: previous });
  }
}

test("renders paragraphs, quotes, rules, strike, and language fences", () => {
  withTestDocument(() => {
    const root = renderChatMarkdown([
      "first line",
      "second line",
      "",
      "> quoted ~~text~~",
      "",
      "---",
      "",
      "```ts",
      "const value = 1;",
      "```",
    ].join("\n"), () => {}) as unknown as TestNode;

    const paragraph = root.children.find((child) => child.tagName === "P")!;
    assert.equal(root.children.filter((child) => child.tagName === "P").length, 1);
    assert.equal(paragraph.text(), "first line\nsecond line");
    assert.equal(root.descendants("BLOCKQUOTE")[0]!.descendants("DEL")[0]!.text(), "text");
    assert.equal(root.descendants("HR").length, 1);
    const code = root.descendants("PRE")[0]!.descendants("CODE")[0]!;
    assert.equal(code.className, "language-ts");
    assert.equal(code.textContent, "const value = 1;");
  });
});

test("renders GitHub tables and nested ordered and unordered lists", () => {
  withTestDocument(() => {
    const root = renderChatMarkdown([
      "| Left | Center | Right |",
      "| :--- | :---: | ---: |",
      "| one | **two** | three |",
      "",
      "- parent",
      "  1. child",
      "    - grandchild",
      "- sibling",
    ].join("\n"), () => {}) as unknown as TestNode;

    assert.equal(root.descendants("TABLE").length, 1);
    const headers = root.descendants("TH");
    assert.deepEqual(headers.map((cell) => cell.style.textAlign), ["left", "center", "right"]);
    assert.equal(root.descendants("TBODY")[0]!.descendants("STRONG")[0]!.text(), "two");
    assert.equal(root.descendants("UL").length, 2);
    assert.equal(root.descendants("OL").length, 1);
    assert.equal(root.descendants("LI").length, 4);
  });
});

test("keeps unsafe links as text and sends safe links to openLink", () => {
  withTestDocument(() => {
    const opened: string[] = [];
    const root = renderChatMarkdown(
      "[safe](https://example.com/path) [credentials](https://user:pass@example.com) " +
      "[script](javascript:alert(1))",
      (url) => opened.push(url),
    ) as unknown as TestNode;

    const links = root.descendants("A");
    assert.equal(links.length, 1);
    links[0]!.listeners.get("click")?.({ preventDefault() {} });
    assert.deepEqual(opened, ["https://example.com/path"]);
    assert.match(root.text(), /credentials.*script/u);
  });
});
