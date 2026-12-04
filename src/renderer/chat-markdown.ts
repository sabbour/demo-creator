export function renderChatMarkdown(source: string, openLink: (url: string) => void): HTMLElement {
  const root = document.createElement("div");
  root.className = "chat-markdown";
  const inline = (parent: HTMLElement, value: string): void => {
    const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^) \n]+\))/g;
    let offset = 0;
    for (const match of value.matchAll(pattern)) {
      parent.append(document.createTextNode(value.slice(offset, match.index)));
      const token = match[0];
      if (token.startsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.append(code);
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
        try { url = new URL(address); } catch { /* Invalid links remain plain text. */ }
        if (url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
          const link = document.createElement("a");
          link.href = url.href;
          link.textContent = label;
          link.addEventListener("click", event => { event.preventDefault(); openLink(url!.href); });
          parent.append(link);
        } else parent.append(document.createTextNode(token));
      }
      offset = match.index + token.length;
    }
    parent.append(document.createTextNode(value.slice(offset)));
  };
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  let list: HTMLOListElement | HTMLUListElement | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.startsWith("```")) {
      const codeLines: string[] = [];
      while (++index < lines.length && !lines[index]!.startsWith("```")) codeLines.push(lines[index]!);
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = codeLines.join("\n");
      pre.append(code);
      root.append(pre);
      list = undefined;
      continue;
    }
    if (!line.trim()) { list = undefined; continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const element = document.createElement(`h${heading[1]!.length}`);
      inline(element, heading[2]!);
      root.append(element);
      list = undefined;
      continue;
    }
    const item = /^\s*(?:([-+*])|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      const tag = item[1] ? "ul" : "ol";
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = document.createElement(tag);
        root.append(list);
      }
      const li = document.createElement("li");
      inline(li, item[2]!);
      list.append(li);
    } else {
      const paragraph = document.createElement("p");
      inline(paragraph, line);
      root.append(paragraph);
      list = undefined;
    }
  }
  return root;
}
