export interface PackCaptureGroupSummary {
  texts: string[];
  additionalTextCount: number;
  elementCount: number;
  styleSetCount: number;
  replacedValueCount: number;
  viewportRegions?: string[];
}

export type PackCaptureGroupSummaryResult =
  | { ok: true; summary: PackCaptureGroupSummary }
  | { ok: false };

const textLimit = 20;
const viewportRegionLabels = new Map(Object.entries({
  body: "Page", header: "Header", banner: "Header", nav: "Navigation", navigation: "Navigation",
  main: "Main content", aside: "Side panel", complementary: "Side panel", footer: "Footer", contentinfo: "Footer",
  form: "Form", dialog: "Dialog", alertdialog: "Alert dialog", iframe: "Embedded frame", search: "Search",
  toolbar: "Toolbar", heading: "Heading",
}));

export function summarizePackCaptureGroup(
  domJson: string,
  stylesJson: string,
): PackCaptureGroupSummaryResult {
  try {
    const dom = JSON.parse(domJson) as unknown;
    const styles = JSON.parse(stylesJson) as unknown;
    if (!isRecord(dom) || !Array.isArray(dom.nodes) ||
        !isRecord(styles) || !Array.isArray(styles.styles)) {
      return { ok: false };
    }

    const uniqueTexts = new Set<string>();
    const viewportLayout = dom.projection === "viewport-layout";
    if (viewportLayout !== (styles.projection === "viewport-layout")) return { ok: false };
    const viewportRegions = new Set<string>();
    let replacedValueCount = 0;
    for (const node of dom.nodes) {
      if (!isRecord(node) || typeof node.text !== "string") return { ok: false };
      if (viewportLayout) {
        if (typeof node.tag !== "string") return { ok: false };
        const role = isRecord(node.attributes) ? node.attributes.role : undefined;
        const roleLabel = typeof role === "string" ? viewportRegionLabels.get(role) : undefined;
        viewportRegions.add(roleLabel ?? viewportRegionLabels.get(node.tag) ??
          (/^h[1-6]$/.test(node.tag) ? "Heading" : "Layout region"));
        continue;
      }
      const text = node.text.trim();
      if (text) uniqueTexts.add(text);
      if (node.valueReplaced === true) replacedValueCount += 1;
    }
    const texts = [...uniqueTexts];
    return {
      ok: true,
      summary: {
        texts: texts.slice(0, textLimit),
        additionalTextCount: Math.max(0, texts.length - textLimit),
        elementCount: dom.nodes.length,
        styleSetCount: styles.styles.length,
        replacedValueCount,
        ...(viewportLayout ? { viewportRegions: [...viewportRegions] } : {}),
      },
    };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
