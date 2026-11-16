import React, { useEffect, useRef, useState, type ReactElement } from "react";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Text
} from "@fluentui/react-components";
import { ArrowRedoRegular, ArrowUndoRegular, DeleteRegular } from "@fluentui/react-icons";
import type { ImageAnnotationMark, ImageAnnotationSnapshot, StagedImageAnnotations } from "../shared/image-annotations.js";
import type { ImageAnnotationBinding } from "../shared/reference-preview.js";
import { fluentNode } from "./fluent.js";
import { ImageMarkupWorkflow, type ImageMarkupWorkflowState } from "./image-markup-workflow.js";

const h = React.createElement;
type Tool = ImageAnnotationMark["type"] | "select";
const tools: Array<[Tool, string]> = [
  ["select", "Select"], ["rectangle", "Rectangle"], ["arrow", "Arrow"], ["highlight", "Highlight"],
  ["text", "Text note"], ["solid-redact", "Redact"], ["blur", "Blur"]
];
const colors: Array<[string, string]> = [["#d32f2f", "Red"], ["#f9a825", "Yellow"], ["#107c10", "Green"],
  ["#0078d4", "Blue"], ["#000000", "Black"], ["#ffffff", "White"]];
const clamp = (value: number, max = 1): number => Math.max(0, Math.min(max, value));

export interface MarkupProps {
  title: string;
  snapshot: ImageAnnotationSnapshot;
  stage(marks: ImageAnnotationMark[], revision: number): Promise<StagedImageAnnotations>;
  save(staged: StagedImageAnnotations | null, revision: number): Promise<void>;
  draftChanged(revision: number): void;
  close(): void;
}

export function imageMarkupEditor(props: MarkupProps): HTMLElement {
  return fluentNode(h(ImageMarkupEditor, props));
}

export function ImageMarkupEditor({ title, snapshot, stage, save, draftChanged, close }: MarkupProps): ReactElement {
  const [marks, setMarks] = useState(snapshot.marks);
  const [past, setPast] = useState<ImageAnnotationMark[][]>([]);
  const [future, setFuture] = useState<ImageAnnotationMark[][]>([]);
  const [selected, setSelected] = useState(snapshot.marks.length ? 0 : -1);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState("#d32f2f");
  const [toolsVisible, setToolsVisible] = useState(true);
  const pendingToolsFocus = useRef<"show" | "hide" | null>(null);
  const [workflowState, setWorkflowState] = useState<ImageMarkupWorkflowState>({
    revision: 0, pending: false, saving: false, staged: null, stagedRevision: null,
    previewLoaded: false, error: ""
  });
  const [editing, setEditing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const drag = useRef<{
    before: ImageAnnotationMark[];
    selectedBefore: number;
    index: number;
    x: number;
    y: number;
  } | null>(null);
  const workflowRef = useRef<ImageMarkupWorkflow | null>(null);
  if (!workflowRef.current) {
    workflowRef.current = new ImageMarkupWorkflow(snapshot, stage, save, close, setWorkflowState);
  }
  const workflow = workflowRef.current;
  useEffect(() => () => workflow.destroy(), [workflow]);
  useEffect(() => {
    const targetId = pendingToolsFocus.current === "show" ? "markup-toolbar-toggle"
      : pendingToolsFocus.current === "hide" ? "markup-tools-hide" : null;
    if (targetId) document.getElementById(targetId)?.focus();
    pendingToolsFocus.current = null;
  }, [toolsVisible]);
  useEffect(() => {
    if (workflowState.previewLoaded && workflowState.stagedRevision === workflowState.revision) {
      setEditing(false);
    }
  }, [workflowState.previewLoaded, workflowState.revision, workflowState.stagedRevision]);

  const width = snapshot.width, height = snapshot.height;
  const current = marks[selected];
  const label = (mark: ImageAnnotationMark): string => tools.find(([type]) => type === mark.type)![1];
  const dirty = JSON.stringify(marks) !== JSON.stringify(snapshot.marks);
  const exactStaged = workflowState.staged && workflowState.stagedRevision === workflowState.revision &&
    workflowState.previewLoaded ? workflowState.staged.preview.dataUrl : null;
  const exactSaved = !dirty && snapshot.preview.mode === "image" ? snapshot.preview.dataUrl ?? null : null;
  const exactDataUrl = !editing ? exactStaged ?? exactSaved : null;
  const showExact = Boolean(exactDataUrl);
  const strokeWidth = Math.max(2, width * 0.003);

  const commit = (next: ImageAnnotationMark[], deferStage = false): void => {
    setPast(previous => [...previous.slice(-49), marks]);
    setFuture([]);
    setMarks(next);
    setEditing(true);
    setConfirmClose(false);
    const revision = workflow.edit(next, deferStage);
    draftChanged(revision);
  };
  const undo = (): void => {
    const previous = past.at(-1);
    if (!previous || workflowState.saving) return;
    setFuture(next => [marks, ...next]);
    setMarks(previous);
    setPast(past.slice(0, -1));
    setSelected(previous.length ? Math.max(0, Math.min(selected, previous.length - 1)) : -1);
    setEditing(true);
    const revision = workflow.edit(previous);
    draftChanged(revision);
  };
  const redo = (): void => {
    const next = future[0];
    if (!next || workflowState.saving) return;
    setPast(previous => [...previous.slice(-49), marks]);
    setMarks(next);
    setFuture(future.slice(1));
    setSelected(next.length ? Math.max(0, Math.min(selected, next.length - 1)) : -1);
    setEditing(true);
    const revision = workflow.edit(next);
    draftChanged(revision);
  };
  const createMark = (x: number, y: number): ImageAnnotationMark | undefined => {
    if (marks.length >= 64 || tool === "select") return;
    if (tool === "blur" && marks.filter(mark => mark.type === "blur").length >= 8) return;
    if (tool === "text") return { type: tool, x, y, text: "Note", fontSize: 0.04, color };
    if (tool === "arrow") return { type: tool, x, y, toX: clamp(x + 0.2), toY: clamp(y + 0.15), color };
    const area = { x, y, width: Math.min(0.2, 1 - x), height: Math.min(0.15, 1 - y) };
    return tool === "solid-redact" || tool === "blur" ? { type: tool, ...area } : { type: tool, ...area, color };
  };
  const replace = (next: ImageAnnotationMark): void =>
    commit(marks.map((mark, index) => index === selected ? next : mark), true);
  const remove = (): void => {
    if (!current) return;
    commit(marks.filter((_mark, index) => index !== selected));
    setSelected(Math.min(selected, marks.length - 2));
  };
  const isSvgGraphicsElement = (element: SVGElement): element is SVGGraphicsElement =>
    "getScreenCTM" in element && typeof element.getScreenCTM === "function";
  const point = (event: React.PointerEvent<SVGElement>): { x: number; y: number } => {
    if (!isSvgGraphicsElement(event.currentTarget)) return { x: 0, y: 0 };
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: clamp(position.x / width, 0.999), y: clamp(position.y / height, 0.999) };
  };
  const properties: ReactElement[] = [];
  const numberField = (name: string, value: number, update: (value: number) => void): ReactElement =>
    h(Field, { key: name, label: name }, h(Input, {
      type: "number", min: 0, max: 100, step: 0.5,
      value: String(Math.round(value * 1000) / 10),
      "aria-label": name, disabled: workflowState.saving,
      onChange: (_event, data) => {
        const next = Number(data.value);
        if (data.value !== "" && Number.isFinite(next)) update(clamp(next / 100));
      }
    }));
  if (current) {
    properties.push(numberField("Left (%)", current.x,
      x => replace({ ...current, x: clamp(x, "width" in current ? 1 - current.width : 1) })),
    numberField("Top (%)", current.y,
      y => replace({ ...current, y: clamp(y, "height" in current ? 1 - current.height : 1) })));
    if ("width" in current) properties.push(
      numberField("Width (%)", current.width, value =>
        replace({ ...current, width: Math.max(0.001, Math.min(value, 1 - current.x)) })),
      numberField("Height (%)", current.height, value =>
        replace({ ...current, height: Math.max(0.001, Math.min(value, 1 - current.y)) })));
    if (current.type === "arrow") properties.push(
      numberField("Arrow end left (%)", current.toX, toX => replace({ ...current, toX })),
      numberField("Arrow end top (%)", current.toY, toY => replace({ ...current, toY })));
    if (current.type === "text") properties.push(
      h(Field, { key: "text", label: "Note" }, h(Input, {
        value: current.text, maxLength: 240, disabled: workflowState.saving, "aria-label": "Note",
        onChange: (_event, data) => replace({ ...current, text: data.value })
      })),
      numberField("Text size (% of image height)", current.fontSize,
        value => replace({ ...current, fontSize: Math.max(0.01, Math.min(0.2, value)) })));
  }

  const renderedMarks = marks.map((mark, index) => {
    let shape: ReactElement;
    const x = mark.x * width, y = mark.y * height;
    if (mark.type === "arrow") {
      const endX = mark.toX * width, endY = mark.toY * height;
      const angle = Math.atan2(endY - y, endX - x), size = strokeWidth * 5;
      shape = h("g", null,
        h("line", { x1: x, y1: y, x2: endX, y2: endY, stroke: mark.color, strokeWidth }),
        h("polygon", { fill: mark.color, points: `${endX},${endY} ${endX - size * Math.cos(angle - 0.5)},${endY - size * Math.sin(angle - 0.5)} ${endX - size * Math.cos(angle + 0.5)},${endY - size * Math.sin(angle + 0.5)}` }));
    } else if (mark.type === "text") {
      shape = h("text", { x, y, fill: mark.color, fontSize: mark.fontSize * height,
        fontFamily: "Segoe UI, sans-serif", dominantBaseline: "hanging" }, mark.text);
    } else if (mark.type === "blur") {
      shape = h("g", null,
        h("defs", null, h("clipPath", { id: `markup-clip-${index}` },
          h("rect", { x, y, width: mark.width * width, height: mark.height * height }))),
        h("g", { clipPath: `url(#markup-clip-${index})` }, h("image", {
          href: snapshot.sourceDataUrl, width, height, filter: "url(#markup-blur)"
        })));
    } else {
      shape = h("rect", {
        x, y, width: mark.width * width, height: mark.height * height,
        fill: mark.type === "solid-redact" ? "#000000" : mark.type === "highlight" ? mark.color : "none",
        fillOpacity: mark.type === "highlight" ? 0.35 : 1,
        stroke: mark.type === "rectangle" ? mark.color : "none", strokeWidth
      });
    }
    const box = "width" in mark ? { x, y, width: mark.width * width, height: mark.height * height }
      : mark.type === "arrow" ? { x: Math.min(x, mark.toX * width), y: Math.min(y, mark.toY * height),
        width: Math.max(8, Math.abs(mark.toX * width - x)), height: Math.max(8, Math.abs(mark.toY * height - y)) }
      : { x, y, width: Math.max(8, Math.min(width - x, mark.text.length * mark.fontSize * height * 0.6)), height: mark.fontSize * height };
    return h("g", { key: index, "data-mark-index": index },
      h("g", { opacity: showExact ? 0 : 1 }, shape),
      showExact ? h("rect", { ...box, fill: "transparent", stroke: "transparent", pointerEvents: "all" }) : null,
      index === selected ? h("rect", { ...box, className: "markup-selection", fill: "none",
        stroke: "var(--colorStrokeFocus2)", strokeWidth: 2, strokeDasharray: "6 4",
        vectorEffect: "non-scaling-stroke", pointerEvents: "none" }) : null);
  });
  const closeNow = (): void => {
    setConfirmClose(false);
    workflow.destroy();
    close();
  };

  return h(Dialog, { open: true, onOpenChange: (_event, data) => {
    if (data.open || workflowState.saving) return;
    if (dirty) setConfirmClose(true);
    else closeNow();
  },
  children: h(DialogSurface, { className: "image-markup-dialog", onKeyDown: event => {
    if (event.ctrlKey || event.metaKey) {
      if (!(event.target instanceof Element) || !event.target.closest("input, textarea")) {
        if (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y") {
          event.preventDefault();
          event.stopPropagation();
          if (event.key.toLowerCase() === "y" || event.shiftKey) redo(); else undo();
        }
      }
    }
  } }, h(DialogBody, null,
    h(DialogTitle, null, title),
    h(DialogContent, { className: "image-markup-content" },
      workflowState.error ? h(MessageBar, { intent: "error", role: "alert" },
        h(MessageBarBody, null, workflowState.error)) : null,
      h(Text, { as: "p", className: "markup-status", role: "status", "aria-live": "polite" },
        workflowState.pending ? "Preparing image preview"
          : !dirty || (workflowState.previewLoaded && workflowState.stagedRevision === workflowState.revision)
            ? "Preview ready" : ""),
      snapshot.preview.notice ? h(Text, { as: "p", className: "markup-notice" }, snapshot.preview.notice) : null,
      h("div", { className: "markup-scene" },
        h("svg", {
          className: "markup-image", viewBox: `0 0 ${width} ${height}`, tabIndex: 0, role: "img",
          "aria-label": "Image. Use Select to choose a mark. Arrow keys move the selected mark; Delete removes it.",
          onPointerDown: event => {
            if (workflowState.saving) return;
            if (tool === "select") {
              const index = event.target instanceof Element
                ? event.target.closest("[data-mark-index]")?.getAttribute("data-mark-index") : null;
              if (index !== null && index !== undefined) setSelected(Number(index));
              return;
            }
            const origin = point(event), next = createMark(origin.x, origin.y);
            if (!next) return;
            setEditing(true);
            setSelected(marks.length);
            if (next.type === "text") {
              commit([...marks, next]);
              return;
            }
            drag.current = { before: marks, selectedBefore: selected, index: marks.length, ...origin };
            setMarks([...marks, next]);
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
          },
          onPointerMove: event => {
            const active = drag.current;
            if (!active) return;
            const end = point(event);
            setMarks(previous => previous.map((mark, index) => {
              if (index !== active.index) return mark;
              if (mark.type === "arrow") return { ...mark, toX: end.x, toY: end.y };
              if ("width" in mark) return {
                ...mark, x: Math.min(active.x, end.x), y: Math.min(active.y, end.y),
                width: Math.max(0.001, Math.abs(end.x - active.x)),
                height: Math.max(0.001, Math.abs(end.y - active.y))
              };
              return mark;
            }));
          },
          onPointerUp: () => {
            if (!drag.current) return;
            const before = drag.current.before;
            drag.current = null;
            setPast(previous => [...previous.slice(-49), before]);
            setFuture([]);
            setEditing(true);
            const revision = workflow.edit(marks);
            draftChanged(revision);
          },
          onPointerCancel: () => {
            if (!drag.current) return;
            setMarks(drag.current.before);
            setSelected(drag.current.selectedBefore);
            drag.current = null;
            setEditing(false);
          },
          onKeyDown: event => {
            if (workflowState.saving || !current) return;
            if (event.key === "Delete" || event.key === "Backspace") {
              event.preventDefault();
              remove();
              return;
            }
            const delta = event.shiftKey ? 0.001 : 0.01;
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
              event.preventDefault();
              const x = clamp(current.x + (event.key === "ArrowLeft" ? -delta : event.key === "ArrowRight" ? delta : 0),
                "width" in current ? 1 - current.width : 1);
              const y = clamp(current.y + (event.key === "ArrowUp" ? -delta : event.key === "ArrowDown" ? delta : 0),
                "height" in current ? 1 - current.height : 1);
              setEditing(true);
              replace(current.type === "arrow"
                ? { ...current, x, y, toX: clamp(current.toX + x - current.x), toY: clamp(current.toY + y - current.y) }
                : { ...current, x, y });
            }
          }
        },
        h("defs", null, h("filter", { id: "markup-blur" },
          h("feGaussianBlur", { stdDeviation: Math.max(3, width * 0.01) }))),
        h("image", { href: exactDataUrl ?? snapshot.sourceDataUrl, width, height }),
        ...renderedMarks),
        toolsVisible ? h("div", { id: "markup-tools", className: "markup-toolbar", role: "toolbar", "aria-label": "Image tools" },
          ...(["select", "arrow", "rectangle", "text"] as Tool[]).map(type => {
            const name = tools.find(([toolName]) => toolName === type)![1];
            return h(Button, { key: type, size: "small", appearance: tool === type ? "primary" : "subtle",
              disabled: workflowState.saving, "aria-label": name, "aria-pressed": tool === type,
              onClick: () => setTool(type) }, name);
          }),
          h(Field, { className: "markup-color-field", label: "Color" }, h(Dropdown, {
            value: colors.find(([value]) => value === color)?.[1] ?? color,
            selectedOptions: [color], disabled: workflowState.saving, "aria-label": "Mark color",
            onOptionSelect: (_event, data) => {
              if (!data.optionValue) return;
              setColor(data.optionValue);
              if (current && "color" in current) replace({ ...current, color: data.optionValue });
            }
          }, ...colors.map(([value, name]) => h(Option, { key: value, value, text: name }, name)))),
          h(Button, { size: "small", disabled: workflowState.saving || !current,
            icon: h(DeleteRegular), "aria-label": "Delete selected mark", onClick: remove }),
          h("details", { className: "markup-secondary-tools" },
            h("summary", null, "More tools"),
            h("div", { className: "markup-secondary-list", role: "toolbar", "aria-label": "More image tools" },
              ...(["highlight", "solid-redact", "blur"] as Tool[]).map(type => {
                const name = tools.find(([toolName]) => toolName === type)![1];
                return h(Button, { key: type, size: "small", appearance: tool === type ? "primary" : "subtle",
                  disabled: workflowState.saving, "aria-pressed": tool === type, onClick: () => setTool(type) }, name);
              }),
              h(Button, { size: "small", disabled: workflowState.saving || !past.length,
                icon: h(ArrowUndoRegular), "aria-label": "Undo image mark", onClick: undo }),
              h(Button, { size: "small", disabled: workflowState.saving || !future.length,
                icon: h(ArrowRedoRegular), "aria-label": "Redo image mark", onClick: redo }))),
          h(Button, { id: "markup-tools-hide", size: "small", appearance: "subtle",
            "aria-label": "Hide image tools", "aria-controls": "markup-tools", "aria-expanded": true,
            onClick: () => { pendingToolsFocus.current = "show"; setToolsVisible(false); } }, "Hide tools"))
          : null),
      !toolsVisible ? h(Button, { className: "markup-toolbar-toggle", size: "small", appearance: "subtle",
        id: "markup-toolbar-toggle", "aria-label": "Show image tools", "aria-expanded": false,
        onClick: () => { pendingToolsFocus.current = "hide"; setToolsVisible(true); } }, "Show tools") : null,
      marks.some(mark => mark.type === "blur") || tool === "blur"
        ? h(Text, { as: "p", className: "markup-notice" }, "Blur is not secure redaction. Use Redact to hide sensitive text.")
        : null,
      h("details", { className: "markup-details" },
        h("summary", null, "Mark details"),
        h("div", { className: "markup-details-grid", role: "group", "aria-label": "Mark details" },
          h(Field, { label: "Selected mark" }, h(Dropdown, {
            value: current ? `${selected + 1}. ${label(current)}` : "No mark selected",
            selectedOptions: current ? [String(selected)] : [],
            disabled: workflowState.saving || !marks.length, "aria-label": "Selected mark",
            onOptionSelect: (_event, data) => { if (data.optionValue) setSelected(Number(data.optionValue)); }
          }, ...marks.map((mark, index) => h(Option, { key: index, value: String(index),
            text: `${index + 1}. ${label(mark)}` }, `${index + 1}. ${label(mark)}`)))),
          h(Button, { disabled: workflowState.saving || tool === "select" || marks.length >= 64,
            onClick: () => {
              const next = createMark(0.2, 0.2);
              if (next) { commit([...marks, next]); setSelected(marks.length); }
            } }, "Add mark"),
          ...properties)),
      confirmClose ? h("div", { className: "markup-close-confirm", role: "group", "aria-label": "Unsaved image edits" },
        h(Text, { as: "p" }, "You have unsaved image edits."),
        h(Button, { onClick: () => setConfirmClose(false) }, "Continue editing")) : null),
    h(DialogActions, null,
      h(Button, { disabled: workflowState.saving, onClick: closeNow }, "Discard"),
      workflowState.error && !workflowState.saving &&
        (!workflowState.staged || !workflowState.previewLoaded)
        ? h(Button, { disabled: workflowState.pending, onClick: () => workflow.retry(marks) }, "Retry preview") : null,
      h(Button, { appearance: "primary", disabled: !workflow.canSave(marks, dirty) || drag.current !== null,
        onClick: () => void workflow.saveDraft(marks, dirty) },
      workflowState.saving ? "Saving…" : "Save")))) });
}
