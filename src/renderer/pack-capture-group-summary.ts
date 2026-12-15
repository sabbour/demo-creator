export interface PackCaptureGroupSummary {
  texts: string[];
  additionalTextCount: number;
  elementCount: number;
  styleSetCount: number;
  replacedValueCount: number;
}

export type PackCaptureGroupSummaryResult =
  | { ok: true; summary: PackCaptureGroupSummary }
  | { ok: false };

const textLimit = 20;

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
    let replacedValueCount = 0;
    for (const node of dom.nodes) {
      if (!isRecord(node) || typeof node.text !== "string") return { ok: false };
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
      },
    };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
