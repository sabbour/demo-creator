type ListKind = "ul" | "ol";

type TableAlignment = "left" | "right" | "center";

type ListState = {
  indent: number;
  kind: ListKind;
  node: HTMLOListElement | HTMLUListElement;
  item: HTMLLIElement;
};

function tableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;
  const withoutEdges = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return withoutEdges.split("|").map((cell) => cell.trim());
}

function tableSeparator(line: string): TableAlignment[] | null {
  const cells = tableCells(line);
  if (!cells?.length) return null;
  return cells.map((cell) => {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    return cell.startsWith(":")
      ? cell.endsWith(":") ? "center" : "left"
      : cell.endsWith(":") ? "right" : "left";
  }).filter((alignment): alignment is TableAlignment => alignment !== null);
}

export function renderChatMarkdown(source: string, openLink: (url: string) => void): HTMLElement {
  const root = document.createElement("div");
  root.className = "chat-markdown";

  const inline = (parent: HTMLElement, value: string): void => {
    const pattern = /(`[^`\n]+`|~~[^~\n]+~~|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^) \n]+\))/g;
    let offset = 0;
    for (const match of value.matchAll(pattern)) {
      parent.append(document.createTextNode(value.slice(offset, match.index)));
      const token = match[0];
      if (token.startsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.append(code);
      } else if (token.startsWith("~~")) {
        const strike = document.createElement("del");
        inline(strike, token.slice(2, -2));
        parent.append(strike);
      } else if (token.startsWith("**")) {
        const strong = document.createElement("strong");
        inline(strong, token.slice(2, -2));
        parent.append(strong);
      } else if (token.startsWith("*")) {
        const emphasis = document.createElement("em");
        inline(emphasis, token.slice(1, -1));
        parent.append(emphasis);
      } else {
        const split = token.indexOf("](");
        const label = token.slice(1, split);
        const address = token.slice(split + 2, -1);
        let url: URL | undefined;
        try {
          url = new URL(address);
        } catch {
          // Invalid links remain plain text.
        }
        if (url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
          const link = document.createElement("a");
          link.href = url.href;
          inline(link, label);
          link.addEventListener("click", (event) => {
            event.preventDefault();
            openLink(url!.href);
          });
          parent.append(link);
        } else {
          parent.append(document.createTextNode(token));
        }
      }
      offset = match.index + token.length;
    }
    parent.append(document.createTextNode(value.slice(offset)));
  };

  const normalized = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const listPattern = /^(\s*)([-+*]|\d+[.)])\s+(.+)$/;
  const hrPattern = /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,})$/;

  const parseBlocks = (blockLines: readonly string[], target: HTMLElement): void => {
    for (let index = 0; index < blockLines.length; index++) {
      const line = blockLines[index]!;
      if (!line.trim()) continue;

      const fence = /^\s*```([A-Za-z0-9_+-]*)\s*$/.exec(line);
      if (fence) {
        const codeLines: string[] = [];
        while (++index < blockLines.length &&
            !/^\s*```\s*$/.test(blockLines[index]!)) {
          codeLines.push(blockLines[index]!);
        }
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        if (fence[1]) code.className = `language-${fence[1]}`;
        code.textContent = codeLines.join("\n");
        pre.append(code);
        target.append(pre);
        continue;
      }

      const headerCells = tableCells(line);
      const separators = index + 1 < blockLines.length
        ? tableSeparator(blockLines[index + 1]!)
        : null;
      if (headerCells && separators?.length === headerCells.length) {
        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");
        for (let column = 0; column < headerCells.length; column++) {
          const cell = document.createElement("th");
          cell.style.textAlign = separators[column]!;
          inline(cell, headerCells[column]!);
          headerRow.append(cell);
        }
        thead.append(headerRow);
        table.append(thead);
        const tbody = document.createElement("tbody");
        index += 2;
        while (index < blockLines.length) {
          const rowCells = tableCells(blockLines[index]!);
          if (!rowCells || rowCells.length !== headerCells.length) break;
          const row = document.createElement("tr");
          for (let column = 0; column < rowCells.length; column++) {
            const cell = document.createElement("td");
            cell.style.textAlign = separators[column]!;
            inline(cell, rowCells[column]!);
            row.append(cell);
          }
          tbody.append(row);
          index += 1;
        }
        if (tbody.children.length) table.append(tbody);
        target.append(table);
        index -= 1;
        continue;
      }

      const quote = /^\s{0,3}>\s?(.*)$/.exec(line);
      if (quote) {
        const quotedLines = [quote[1]!];
        while (index + 1 < blockLines.length) {
          const next = /^\s{0,3}>\s?(.*)$/.exec(blockLines[index + 1]!);
          if (!next) break;
          quotedLines.push(next[1]!);
          index += 1;
        }
        const blockquote = document.createElement("blockquote");
        parseBlocks(quotedLines, blockquote);
        target.append(blockquote);
        continue;
      }

      if (hrPattern.test(line)) {
        target.append(document.createElement("hr"));
        continue;
      }

      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const element = document.createElement(`h${heading[1]!.length}`);
        inline(element, heading[2]!);
        target.append(element);
        continue;
      }

      const firstItem = listPattern.exec(line);
      if (firstItem) {
        const states: ListState[] = [];
        const appendItem = (match: RegExpExecArray, indent: number): void => {
          const kind: ListKind = /^\d/.test(match[2]!) ? "ol" : "ul";
          while (states.length && states.at(-1)!.indent >= indent &&
              (states.at(-1)!.indent > indent || states.at(-1)!.kind !== kind)) {
            states.pop();
          }
          let state = states.at(-1);
          if (!state || state.indent !== indent) {
            const list = document.createElement(kind);
            (state?.item ?? target).append(list);
            state = { indent, kind, node: list, item: document.createElement("li") };
            inline(state.item, match[3]!);
            list.append(state.item);
            states.push(state);
          } else {
            const item = document.createElement("li");
            inline(item, match[3]!);
            state.node.append(item);
            states[states.length - 1] = { ...state, item };
          }
        };

        appendItem(firstItem, firstItem[1]!.length);
        while (index + 1 < blockLines.length) {
          const next = listPattern.exec(blockLines[index + 1]!);
          if (!next) break;
          appendItem(next, next[1]!.length);
          index += 1;
        }
        continue;
      }

      const paragraphLines = [line.trim()];
      while (index + 1 < blockLines.length) {
        const next = blockLines[index + 1]!;
        const startsBlock = !next.trim() || /^#{1,6}\s/.test(next) ||
          /^\s*```/.test(next) || /^\s{0,3}>\s?/.test(next) ||
          hrPattern.test(next) || listPattern.test(next) ||
          Boolean(tableCells(next) && index + 2 < blockLines.length &&
            tableSeparator(blockLines[index + 2]!));
        if (startsBlock) break;
        paragraphLines.push(next.trim());
        index += 1;
      }
      const paragraph = document.createElement("p");
      inline(paragraph, paragraphLines.join("\n"));
      target.append(paragraph);
    }
  };

  parseBlocks(lines, root);
  return root;
}
