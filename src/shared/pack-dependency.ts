import { z } from "zod";
import {
  packDependencyPinSchemaV1,
  packHashSchema,
  packIconReferenceSchemaV1,
  packIdSchema,
  packLimitsDependencyV1,
  packPathSchema,
  packVersionSchema,
} from "./packs.js";

export const packDependencySearchModeSchemaV1 = z.enum(["search", "visual-match"]);
export const packDependencyIconResultSchemaV1 = z.strictObject({
  packId: packIdSchema,
  iconId: packIdSchema,
  displayName: z.string().max(4096).optional(),
  category: z.string().max(4096).optional(),
  keywords: z.array(z.string().max(4096)).max(64).optional(),
  score: z.number().min(0).max(1).optional(),
});
export const packDependencyConsumerManifestBaseSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  packId: packIdSchema,
  packVersion: packVersionSchema,
  dependencies: z.array(packDependencyPinSchemaV1).max(packLimitsDependencyV1.dependencies),
  dependencyComponents: z.array(z.strictObject({
    packId: packIdSchema,
    componentId: packIdSchema,
    sourcePath: packPathSchema,
    exportName: z.string().min(1).max(256),
  })).max(8192).optional().default([]),
  dependencyTokens: z.array(z.strictObject({
    packId: packIdSchema,
    tokenId: packIdSchema,
    cssProperty: z.string().min(1).max(256),
    values: z.record(packIdSchema, z.string().min(1).max(512)),
  })).max(8192).optional().default([]),
  dependencyIcons: z.array(z.strictObject({
    packId: packIdSchema,
    iconId: packIdSchema,
    assetId: packIdSchema,
    filePath: packPathSchema,
  })).max(packLimitsDependencyV1.icons),
  componentIconUsage: z.array(z.strictObject({
    componentId: packIdSchema,
    packId: packIdSchema,
    iconId: packIdSchema,
  })).max(8192),
  templateIconUsage: z.array(z.strictObject({
    templateId: packIdSchema,
    packId: packIdSchema,
    iconId: packIdSchema,
  })).max(8192),
});
export const packDependencyConsumerManifestSchemaV2 = packDependencyConsumerManifestBaseSchemaV2.superRefine((value, context) => {
  const inventory = new Set(value.dependencyIcons.map((icon) =>
    `${icon.packId}\0${icon.iconId}`));
  for (const [index, usage] of [
    ...value.componentIconUsage,
    ...value.templateIconUsage,
  ].entries()) {
    if (inventory.size > 0 && !inventory.has(`${usage.packId}\0${usage.iconId}`)) {
      context.addIssue({
        code: "custom",
        message: "The icon usage record is outside the bundled inventory.",
        path: [index],
      });
    }
  }
});
export type PackDependencyConsumerManifestV2 =
  z.infer<typeof packDependencyConsumerManifestSchemaV2>;

export const packDependencySearchRequestSchemaV1 = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("search"),
    query: z.string().trim().min(1).max(256),
    category: z.string().trim().min(1).max(256).optional(),
    limit: z.number().int().positive().max(packLimitsDependencyV1.searchResults).optional(),
  }),
  z.strictObject({
    mode: z.literal("visual-match"),
    query: z.string().trim().min(1).max(256).optional(),
    category: z.string().trim().min(1).max(256).optional(),
    evidenceId: packIdSchema,
    region: z.strictObject({
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    }),
    limit: z.number().int().positive().max(packLimitsDependencyV1.searchResults).optional(),
  }),
]).superRefine((value, context) => {
  if (value.mode === "visual-match" && !value.query && !value.category) {
    context.addIssue({
      code: "custom",
      path: ["query"],
      message: "Visual match needs a query or category to select bounded candidates.",
    });
  }
});
export type PackDependencySearchRequestV1 =
  z.infer<typeof packDependencySearchRequestSchemaV1>;

export function packDependencyIconKey(value: z.infer<typeof packIconReferenceSchemaV1> | {
  packId: string;
  iconId: string;
}): string {
  return `${value.packId}\0${value.iconId}`;
}

export function packDependencyIconIsBundled(
  manifest: Pick<PackDependencyConsumerManifestV2, "dependencyIcons">,
  value: z.infer<typeof packIconReferenceSchemaV1>,
): boolean {
  const key = packDependencyIconKey(value);
  return manifest.dependencyIcons.some((icon) => packDependencyIconKey(icon) === key);
}

export const packDependencyIntegritySchemaV1 = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  expectedContentHash: packHashSchema,
  actualContentHash: packHashSchema,
});
