import { z } from "zod";

const coordinate = z.number().int().min(-32768).max(32768);
const size = z.number().int().min(0).max(32768);

export const packPreviewLayoutSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  visible: z.boolean(),
  bounds: z.strictObject({
    x: coordinate,
    y: coordinate,
    width: size,
    height: size,
  }),
}).superRefine((layout, context) => {
  if (layout.visible && (layout.bounds.width === 0 || layout.bounds.height === 0)) {
    context.addIssue({ code: "custom", message: "A visible Pack preview needs non-zero bounds." });
  }
});

export type PackPreviewLayoutV1 = z.infer<typeof packPreviewLayoutSchemaV1>;

export const packPreviewLayoutChannel = "pack-preview:layout";
