import { z } from "zod";
import { resourcePreviewChannels, type AuthenticatedReferenceReadResult } from "../shared/reference-preview.js";
import type { ImageAnnotationService } from "./image-annotations.js";
import type { ResourcePreviewService } from "./resource-preview.js";
import type { ResourceService } from "./resource-service.js";
import type { ProjectStore } from "./project-store.js";

const id = z.string().uuid(), version = z.string().regex(/^[a-f0-9]{64}$/);
export function registerResourcePreviewIpc(
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void,
  trusted: (event: unknown) => void,
  store: Pick<ProjectStore, "getOpenProjectContext">,
  resources: Pick<ResourceService, "refreshLink">,
  previews: Pick<ResourcePreviewService, "get">,
  annotations: Pick<ImageAnnotationService, "get" | "stage" | "review">
): void {
  handle(resourcePreviewChannels.preview, (event, referenceId, expectedVersion) => {
    trusted(event);
    return previews.get(id.parse(referenceId), version.parse(expectedVersion));
  });
  handle(resourcePreviewChannels.refreshLink, (event, referenceId, expectedVersion, allowHttp = false) => {
    trusted(event);
    return resources.refreshLink(id.parse(referenceId), version.parse(expectedVersion), z.boolean().parse(allowHttp));
  });
  handle(resourcePreviewChannels.annotationsGet, (event, referenceId, expectedVersion) => {
    trusted(event);
    return annotations.get(id.parse(referenceId), version.parse(expectedVersion));
  });
  handle(resourcePreviewChannels.annotationsStage, (event, referenceId, expectedVersion, sourceSha256, marks) => {
    trusted(event);
    return annotations.stage(id.parse(referenceId), version.parse(expectedVersion), version.parse(sourceSha256), marks);
  });
  handle(resourcePreviewChannels.annotationsReview, (event, referenceId, expectedVersion, revisionId, renderedSha256) => {
    trusted(event);
    return annotations.review(id.parse(referenceId), version.parse(expectedVersion), id.parse(revisionId), version.parse(renderedSha256));
  });
  handle(resourcePreviewChannels.authenticatedRead, (event, referenceId): AuthenticatedReferenceReadResult => {
    trusted(event);
    const checkedId = id.parse(referenceId);
    const reference = store.getOpenProjectContext().project.references.find((item) => item.id === checkedId);
    if (!reference || !(reference.preview?.sourceUrl || ["webPage", "figma"].includes(reference.kind))) {
      throw new Error("Choose a saved link reference to read.");
    }
    return { referenceId: checkedId, status: "unsupported",
      message: "Authenticated reference reading is not available yet. No sign-in page was opened and no private content was read." };
  });
}
