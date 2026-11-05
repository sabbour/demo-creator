import { z } from "zod";
import type { ImageAnnotationBinding, ResourcePreview } from "./reference-preview.js";

const coordinate = z.number().min(0).max(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/i).default("#d32f2f");
const area = { x: coordinate, y: coordinate, width: z.number().positive().max(1), height: z.number().positive().max(1) };
export const imageAnnotationMarkSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("rectangle"), ...area, color }).strict(),
  z.object({ type: z.literal("highlight"), ...area, color }).strict(),
  z.object({ type: z.literal("solid-redact"), ...area }).strict(),
  z.object({ type: z.literal("blur"), ...area }).strict(),
  z.object({ type: z.literal("arrow"), x: coordinate, y: coordinate, toX: coordinate, toY: coordinate, color }).strict(),
  z.object({ type: z.literal("text"), x: coordinate, y: coordinate,
    text: z.string().min(1).max(240).regex(/^[^\u0000-\u001f\u007f]*$/),
    fontSize: z.number().min(0.01).max(0.2).default(0.04), color }).strict()
]).refine((mark) => !("width" in mark) || (mark.x + mark.width <= 1.000001 && mark.y + mark.height <= 1.000001),
  "Keep image marks within the image.");
export const imageAnnotationMarksSchema = z.array(imageAnnotationMarkSchema).max(64)
  .refine((marks) => marks.filter((mark) => mark.type === "blur").length <= 8, "Use at most eight blur marks.");
export type ImageAnnotationMark = z.infer<typeof imageAnnotationMarkSchema>;

export interface ImageAnnotationSnapshot {
  referenceId: string;
  projectVersion: string;
  sourceSha256: string;
  sourceByteLength: number;
  width: number;
  height: number;
  sourceDataUrl: string;
  stale?: boolean;
  marks: ImageAnnotationMark[];
  binding?: ImageAnnotationBinding;
  preview: ResourcePreview;
}
export interface StagedImageAnnotations {
  referenceId: string;
  projectVersion: string;
  binding: ImageAnnotationBinding;
  preview: ResourcePreview;
}
