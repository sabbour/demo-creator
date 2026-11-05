import React, { useRef, useState, type ReactElement } from "react";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Text
} from "@fluentui/react-components";
import { ArrowRedoRegular, ArrowUndoRegular, DeleteRegular } from "@fluentui/react-icons";
import type { ImageAnnotationMark, ImageAnnotationSnapshot, StagedImageAnnotations } from "../shared/image-annotations.js";
import { imageAnnotationMarksSchema } from "../shared/image-annotations.js";
import type { ImageAnnotationBinding } from "../shared/reference-preview.js";
import { fluentNode } from "./fluent.js";

const h = React.createElement;
type Tool = ImageAnnotationMark["type"] | "select";
const tools: Array<[Tool, string]> = [
  ["select", "Select"], ["rectangle", "Rectangle"], ["arrow", "Arrow"], ["highlight", "Highlight"],
  ["text", "Text note"], ["solid-redact", "Redact"], ["blur", "Blur"]
];
const colors: Array<[string, string]> = [["#d32f2f", "Red"], ["#f9a825", "Yellow"], ["#107c10", "Green"],
  ["#0078d4", "Blue"], ["#000000", "Black"], ["#ffffff", "White"]];
const clamp = (value: number, max = 1): number => Math.max(0, Math.min(max, value));

interface MarkupProps {
  snapshot: ImageAnnotationSnapshot;
  stage(marks: ImageAnnotationMark[]): Promise<StagedImageAnnotations>;
  save(staged: StagedImageAnnotations): Promise<ImageAnnotationBinding>;
  close(): void;
}

export function imageMarkupEditor(props: MarkupProps): HTMLElement {
  return fluentNode(h(ImageMarkupEditor, props));
}

function ImageMarkupEditor({ snapshot, stage, save, close }: MarkupProps): ReactElement {
  const [marks, setMarks] = useState(snapshot.marks);
  const [past, setPast] = useState<ImageAnnotationMark[][]>([]);
  const [future, setFuture] = useState<ImageAnnotationMark[][]>([]);
  const [selected, setSelected] = useState(snapshot.marks.length ? 0 : -1);
  const [tool, setTool] = useState<Tool>("rectangle");
  const [color, setColor] = useState("#d32f2f");
  const [staged, setStaged] = useState<StagedImageAnnotations | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const drag = useRef<{ before: ImageAnnotationMark[]; index: number; x: number; y: number } | null>(null);
  const width = snapshot.width, height = snapshot.height;
  const current = marks[selected];
  const label = (mark: ImageAnnotationMark): string => tools.find(([type]) => type === mark.type)![1];
  const commit = (next: ImageAnnotationMark[]): void => {
    setPast(previous => [...previous.slice(-49), marks]);
    setFuture([]);
    setMarks(next);
    setStaged(null);
    setError("");
  };
  const undo = (): void => {
    const previous = past.at(-1);
    if (!previous || busy) return;
    setFuture(next => [marks, ...next]);
    setMarks(previous);
    setPast(past.slice(0, -1));
    setSelected(previous.length ? Math.max(0, Math.min(selected, previous.length - 1)) : -1);
    setStaged(null);
  };
  const redo = (): void => {
    const next = future[0];
    if (!next || busy) return;
    setPast(previous => [...previous.slice(-49), marks]);
    setMarks(next);
    setFuture(future.slice(1));
    setSelected(next.length ? Math.max(0, Math.min(selected, next.length - 1)) : -1);
    setStaged(null);
  };
  const createMark = (x: number, y: number): ImageAnnotationMark | undefined => {
    if (marks.length >= 64 || tool === "select") return;
    if (tool === "blur" && marks.filter(mark => mark.type === "blur").length >= 8) {
      setError("Use at most eight blur marks.");
      return;
    }
    if (tool === "text") return { type: tool, x, y, text: "Note", fontSize: 0.04, color };
    if (tool === "arrow") return { type: tool, x, y, toX: clamp(x + 0.2), toY: clamp(y + 0.15), color };
    const area = { x, y, width: Math.min(0.2, 1 - x), height: Math.min(0.15, 1 - y) };
    return tool === "solid-redact" || tool === "blur" ? { type: tool, ...area } : { type: tool, ...area, color };
  };
  const replace = (next: ImageAnnotationMark): void => commit(marks.map((mark, index) => index === selected ? next : mark));
  const remove = (): void => {
    if (!current) return;
    commit(marks.filter((_mark, index) => index !== selected));
    setSelected(Math.min(selected, marks.length - 2));
  };
  const point = (event: React.PointerEvent<SVGElement>): { x: number; y: number } => {
    const matrix = (event.currentTarget as SVGSVGElement).getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: clamp(position.x / width, 0.999), y: clamp(position.y / height, 0.999) };
  };
  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true); setError("");
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const numberField = (name: string, value: number, update: (value: number) => void): ReactElement =>
    h(Field, { key: name, label: name }, h(Input, {
      type: "number", min: 0, max: 100, step: 0.5, value: String(Math.round(value * 1000) / 10),
      "aria-label": name, disabled: busy,
      onChange: (_event, data) => {
        const next = Number(data.value);
        if (data.value !== "" && Number.isFinite(next)) update(clamp(next / 100));
      }
    }));
  const properties: ReactElement[] = [];
  if (current) {
    properties.push(numberField("Left (%)", current.x, x => replace({ ...current, x: clamp(x, "width" in current ? 1 - current.width : 1) })),
      numberField("Top (%)", current.y, y => replace({ ...current, y: clamp(y, "height" in current ? 1 - current.height : 1) })));
    if ("width" in current) properties.push(
      numberField("Width (%)", current.width, value => replace({ ...current, width: Math.max(0.001, Math.min(value, 1 - current.x)) })),
      numberField("Height (%)", current.height, value => replace({ ...current, height: Math.max(0.001, Math.min(value, 1 - current.y)) })));
    if (current.type === "arrow") properties.push(
      numberField("Arrow end left (%)", current.toX, toX => replace({ ...current, toX })),
      numberField("Arrow end top (%)", current.toY, toY => replace({ ...current, toY })));
    if (current.type === "text") properties.push(
      h(Field, { key: "text", label: "Note" }, h(Input, {
        value: current.text, maxLength: 240, disabled: busy, "aria-label": "Note",
        onChange: (_event, data) => replace({ ...current, text: data.value })
      })),
      numberField("Text size (% of image height)", current.fontSize, value => replace({ ...current, fontSize: Math.max(0.01, Math.min(0.2, value)) })));
  }
  const strokeWidth = Math.max(2, width * 0.003);
  const renderedMarks = marks.map((mark, index) => {
    let shape: ReactElement;
    const x = mark.x * width, y = mark.y * height;
    if (mark.type === "arrow") {
      const endX = mark.toX * width, endY = mark.toY * height;
      const angle = Math.atan2(endY - y, endX - x), size = strokeWidth * 5;
      shape = h("g", null, h("line", { x1: x, y1: y, x2: endX, y2: endY, stroke: mark.color, strokeWidth }),
        h("polygon", { fill: mark.color, points: `${endX},${endY} ${endX - size * Math.cos(angle - 0.5)},${endY - size * Math.sin(angle - 0.5)} ${endX - size * Math.cos(angle + 0.5)},${endY - size * Math.sin(angle + 0.5)}` }));
    } else if (mark.type === "text") {
      shape = h("text", { x, y, fill: mark.color, fontSize: mark.fontSize * height, fontFamily: "Segoe UI, sans-serif", dominantBaseline: "hanging" }, mark.text);
    } else if (mark.type === "blur") {
      shape = h("g", null,
        h("defs", null, h("clipPath", { id: `markup-clip-${index}` }, h("rect", { x, y, width: mark.width * width, height: mark.height * height }))),
        h("g", { clipPath: `url(#markup-clip-${index})` }, h("image", {
          href: snapshot.sourceDataUrl, width, height, filter: "url(#markup-blur)"
        })));
    } else {
      shape = h("rect", { x, y, width: mark.width * width, height: mark.height * height,
        fill: mark.type === "solid-redact" ? "#000000" : mark.type === "highlight" ? mark.color : "none",
        fillOpacity: mark.type === "highlight" ? 0.35 : 1,
        stroke: mark.type === "rectangle" ? mark.color : "none", strokeWidth });
    }
    const box = "width" in mark ? { x, y, width: mark.width * width, height: mark.height * height }
      : mark.type === "arrow" ? { x: Math.min(x, mark.toX * width), y: Math.min(y, mark.toY * height),
        width: Math.max(8, Math.abs(mark.toX * width - x)), height: Math.max(8, Math.abs(mark.toY * height - y)) }
      : { x, y, width: Math.max(8, Math.min(width - x, mark.text.length * mark.fontSize * height * 0.6)), height: mark.fontSize * height };
    return h("g", { key: index, "data-mark-index": index }, shape,
      index === selected ? h("rect", { ...box, className: "markup-selection", fill: "none", stroke: "var(--colorStrokeFocus2)",
        strokeWidth: 2, strokeDasharray: "6 4", vectorEffect: "non-scaling-stroke", pointerEvents: "none" }) : null);
  });
  return h(Dialog, { open: true, onOpenChange: (_event, data) => { if (!data.open && !busy) close(); },
    children: h(DialogSurface, { className: "image-markup-dialog", onKeyDown: event => {
      if (event.ctrlKey || event.metaKey) {
        if (!(event.target instanceof Element) || !event.target.closest("input, textarea")) {
          if (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y") {
            event.preventDefault(); event.stopPropagation();
            if (event.key.toLowerCase() === "y" || event.shiftKey) redo(); else undo();
          }
        }
      }
    } }, h(DialogBody, null,
      h(DialogTitle, null, staged ? "Review the outgoing image" : "Mark up image"),
      h(DialogContent, { className: "image-markup-content" },
        error ? h(MessageBar, { intent: "error" }, h(MessageBarBody, null, error)) : null,
        snapshot.preview.notice ? h(Text, { as: "p", className: "markup-notice" }, snapshot.preview.notice) : null,
        h(Text, { as: "p" }, staged
          ? "This is the exact image that will be sent to the model. The original stays unchanged."
          : "Drag on the image to draw. With the keyboard, choose a tool, select Add mark, then use the position fields."),
        !staged ? h("div", { className: "markup-toolbar", role: "toolbar", "aria-label": "Image markup tools" },
          ...tools.map(([type, name]) => h(Button, { key: type, size: "small", appearance: tool === type ? "primary" : "subtle",
            disabled: busy, "aria-pressed": tool === type, onClick: () => setTool(type) }, name)),
          h(Button, { size: "small", disabled: busy || !past.length, icon: h(ArrowUndoRegular), "aria-label": "Undo image mark", onClick: undo }),
          h(Button, { size: "small", disabled: busy || !future.length, icon: h(ArrowRedoRegular), "aria-label": "Redo image mark", onClick: redo })) : null,
        h("div", { className: staged ? "markup-review" : "markup-workspace" },
          staged ? h("img", { src: staged.preview.dataUrl, alt: "Exact outgoing marked-up image" })
            : h("svg", {
              className: "markup-image", viewBox: `0 0 ${width} ${height}`, tabIndex: 0, role: "img",
              "aria-label": "Image markup canvas. Arrow keys move the selected mark. Delete removes it.",
              onPointerDown: event => {
                if (busy) return;
                if (tool === "select") {
                  const index = event.target instanceof Element ? event.target.closest("[data-mark-index]")?.getAttribute("data-mark-index") : null;
                  if (index !== null && index !== undefined) setSelected(Number(index));
                  return;
                }
                const origin = point(event), next = createMark(origin.x, origin.y);
                if (!next) return;
                event.currentTarget.focus();
                setSelected(marks.length);
                if (next.type === "text") { commit([...marks, next]); return; }
                drag.current = { before: marks, index: marks.length, ...origin };
                setMarks([...marks, next]); setStaged(null);
                event.currentTarget.setPointerCapture(event.pointerId);
              },
              onPointerMove: event => {
                const active = drag.current;
                if (!active) return;
                const end = point(event);
                setMarks(previous => previous.map((mark, index) => {
                  if (index !== active.index) return mark;
                  if (mark.type === "arrow") return { ...mark, toX: end.x, toY: end.y };
                  if ("width" in mark) return { ...mark, x: Math.min(active.x, end.x), y: Math.min(active.y, end.y),
                    width: Math.max(0.001, Math.abs(end.x - active.x)), height: Math.max(0.001, Math.abs(end.y - active.y)) };
                  return mark;
                }));
              },
              onPointerUp: () => {
                if (!drag.current) return;
                const before = drag.current.before;
                setPast(previous => [...previous.slice(-49), before]); setFuture([]); drag.current = null;
              },
              onPointerCancel: () => { if (drag.current) { setMarks(drag.current.before); drag.current = null; } },
              onKeyDown: event => {
                if (busy || !current) return;
                if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(); return; }
                const delta = event.shiftKey ? 0.001 : 0.01;
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                  event.preventDefault();
                  const x = clamp(current.x + (event.key === "ArrowLeft" ? -delta : event.key === "ArrowRight" ? delta : 0), "width" in current ? 1 - current.width : 1);
                  const y = clamp(current.y + (event.key === "ArrowUp" ? -delta : event.key === "ArrowDown" ? delta : 0), "height" in current ? 1 - current.height : 1);
                  replace(current.type === "arrow" ? { ...current, x, y, toX: clamp(current.toX + x - current.x), toY: clamp(current.toY + y - current.y) } : { ...current, x, y });
                }
              }
            },
            h("defs", null, h("filter", { id: "markup-blur" }, h("feGaussianBlur", { stdDeviation: Math.max(3, width * 0.01) }))),
            h("image", { href: snapshot.sourceDataUrl, width, height }), ...renderedMarks),
          !staged ? h("div", { className: "markup-inspector" },
            h(Field, { label: "Color" }, h(Dropdown, {
              value: colors.find(([value]) => value === color)?.[1] ?? color, selectedOptions: [color], disabled: busy, "aria-label": "Mark color",
              onOptionSelect: (_event, data) => {
                if (!data.optionValue) return;
                setColor(data.optionValue);
                if (current && "color" in current) replace({ ...current, color: data.optionValue });
              }
            }, ...colors.map(([value, name]) => h(Option, { key: value, value, text: name }, name)))),
            h(Button, { disabled: busy || tool === "select" || marks.length >= 64, onClick: () => {
              const next = createMark(0.2, 0.2);
              if (next) { commit([...marks, next]); setSelected(marks.length); }
            } }, "Add mark"),
            h(Field, { label: "Selected mark" }, h(Dropdown, {
              value: current ? `${selected + 1}. ${label(current)}` : "No mark selected", selectedOptions: current ? [String(selected)] : [],
              disabled: busy || !marks.length, "aria-label": "Selected mark",
              onOptionSelect: (_event, data) => { if (data.optionValue) setSelected(Number(data.optionValue)); }
            }, ...marks.map((mark, index) => h(Option, { key: index, value: String(index), text: `${index + 1}. ${label(mark)}` }, `${index + 1}. ${label(mark)}`)))),
            ...properties, h(Button, { disabled: busy || !current, icon: h(DeleteRegular), onClick: remove }, "Remove mark")) : null),
        h(Text, { as: "p", className: "markup-notice" }, "Blur is not secure redaction. Use Redact to hide sensitive text.")),
      h(DialogActions, null,
        h(Button, { disabled: busy, onClick: close }, "Cancel"),
        staged ? h(Button, { disabled: busy, onClick: () => setStaged(null) }, "Keep editing") : null,
        h(Button, { appearance: "primary", disabled: busy || drag.current !== null, onClick: () => void run(async () => {
          if (staged) { await save(staged); close(); }
          else {
            const validated = imageAnnotationMarksSchema.safeParse(marks);
            if (!validated.success) throw new Error("Keep marks within the image, add text to each note, and use at most 64 marks with eight blurs.");
            const result = await stage(validated.data);
            if (!result.preview.dataUrl) throw new Error("The outgoing image preview is unavailable. Nothing was saved.");
            setStaged(result);
          }
        }) }, busy ? "Saving…" : staged ? marks.length ? "Use marked-up image" : "Use original image" : "Review outgoing image")))) });
}
