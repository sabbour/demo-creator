import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import agentToRenderer from "../shared/a2ui/upstream/v1_0/agent_to_renderer.json";
import catalogDefinition from "../shared/a2ui/upstream/v1_0/catalog_definition.json";
import commonTypes from "../shared/a2ui/upstream/v1_0/common_types.json";
import appCatalog from "../shared/a2ui/v1_0/catalog.json";
import {
  a2uiCatalogId,
  a2uiChatMessagesSchema,
  type A2UIChatComponent,
  type A2UIChatSurface
} from "../shared/a2ui.js";

const schemaBase = "https://demo-creator.invalid/a2ui/v1_0/";
const upstreamSchemaBase = "https://a2ui.org/specification/v1_0/";
const maximumMessageBytes = 64 * 1024;
const maximumBatchBytes = 256 * 1024;
const maximumMessages = 32;
const maximumComponents = 64;
const maximumDepth = 8;

const validator = createMessageValidator();

export interface A2UIBatchResult {
  surface?: A2UIChatSurface;
  deleted: boolean;
}

export function validateA2UIBatch(
  value: unknown,
  requestId: string,
  projectVersion: string
): A2UIBatchResult {
  const parsed = a2uiChatMessagesSchema.safeParse(value);
  if (!parsed.success || parsed.data.length > maximumMessages) {
    throw new Error("A2UI batch validation failed.");
  }
  const messages = parsed.data;
  const encoded = JSON.stringify(messages);
  if (new TextEncoder().encode(encoded).byteLength > maximumBatchBytes) {
    throw new Error("A2UI batch validation failed.");
  }
  for (const message of messages) {
    if (new TextEncoder().encode(JSON.stringify(message)).byteLength > maximumMessageBytes ||
        !validator(message)) {
      throw new Error("A2UI message validation failed.");
    }
  }
  if (messages.length === 0) {
    return { deleted: false };
  }

  const components = new Map<string, A2UIChatComponent>();
  let modelSurfaceId: string | undefined;
  let created = false;
  let deleted = false;

  for (const message of messages) {
    if (deleted) {
      throw new Error("A2UI lifecycle validation failed.");
    }
    if ("createSurface" in message) {
      if (created) {
        throw new Error("A2UI lifecycle validation failed.");
      }
      created = true;
      modelSurfaceId = message.createSurface.surfaceId;
      if (message.createSurface.components) {
        addComponents(components, message.createSurface.components, false);
      }
    } else if ("updateComponents" in message) {
      if (!created || message.updateComponents.surfaceId !== modelSurfaceId) {
        throw new Error("A2UI lifecycle validation failed.");
      }
      addComponents(components, message.updateComponents.components, true);
    } else if ("updateDataModel" in message) {
      if (!created || message.updateDataModel.surfaceId !== modelSurfaceId) {
        throw new Error("A2UI lifecycle validation failed.");
      }
    } else if ("deleteSurface" in message) {
      if (!created || message.deleteSurface.surfaceId !== modelSurfaceId) {
        throw new Error("A2UI lifecycle validation failed.");
      }
      deleted = true;
    } else {
      throw new Error("A2UI message type is not enabled.");
    }
  }

  if (deleted) {
    return { deleted: true };
  }
  if (!created || !modelSurfaceId) {
    throw new Error("A2UI lifecycle validation failed.");
  }
  validateComponentTree(components);
  return {
    deleted: false,
    surface: {
      requestId,
      projectVersion,
      sequence: messages.length,
      surfaceId: `dc_${requestId.replaceAll("-", "")}`,
      root: "root",
      components: Array.from(components.values(), (component) => structuredClone(component))
    }
  };
}

function addComponents(
  target: Map<string, A2UIChatComponent>,
  additions: A2UIChatComponent[],
  allowUpdates: boolean
): void {
  const updatedIds = new Set<string>();
  for (const component of additions) {
    if (updatedIds.has(component.id) || (!allowUpdates && target.has(component.id))) {
      throw new Error("A2UI component IDs are invalid.");
    }
    updatedIds.add(component.id);
    target.set(component.id, component);
  }
  if (target.size > maximumComponents) {
    throw new Error("A2UI component limit exceeded.");
  }
}

function validateComponentTree(components: Map<string, A2UIChatComponent>): void {
  if (!components.has("root") || components.size === 0) {
    throw new Error("A2UI root component is missing.");
  }
  const visited = new Set<string>();
  const active = new Set<string>();

  const visit = (id: string, depth: number, parent?: A2UIChatComponent): void => {
    if (depth > maximumDepth || active.has(id) || visited.has(id)) {
      throw new Error("A2UI component tree is invalid.");
    }
    const component = components.get(id);
    if (!component) {
      throw new Error("A2UI component reference is missing.");
    }
    if (parent?.component === "Button" && component.component !== "Text") {
      throw new Error("A2UI button labels must use Text.");
    }
    active.add(id);
    visited.add(id);
    const childIds = component.component === "Row" || component.component === "Column"
      ? component.children
      : component.component === "Button"
        ? [component.child]
        : [];
    for (const childId of childIds) {
      visit(childId, depth + 1, component);
    }
    if (component.component === "Button") {
      const label = components.get(component.child);
      const actionName = component.action.functionCall["@call"];
      const expectedLabel = actionName === "reviewStory"
        ? "Review in editor"
        : "Open edition editor";
      if (label?.component !== "Text" || label.text !== expectedLabel) {
        throw new Error("A2UI action label is invalid.");
      }
    }
    active.delete(id);
  };

  visit("root", 1);
  if (visited.size !== components.size) {
    throw new Error("A2UI component tree contains unreachable nodes.");
  }
}

function createMessageValidator(): (message: unknown) => boolean {
  const ajv = new Ajv2020({
    allErrors: false,
    strict: false,
    validateFormats: true
  });
  addFormats(ajv);
  const common = { ...commonTypes, $id: `${schemaBase}common_types.json` };
  const catalog = { ...appCatalog, $id: `${schemaBase}catalog.json` };
  const root = { ...agentToRenderer, $id: `${schemaBase}agent_to_renderer.json` };
  ajv.addSchema({ ...commonTypes, $id: `${upstreamSchemaBase}common_types.json` });
  ajv.addSchema(common);
  ajv.addSchema(catalog);
  const validateCatalog = ajv.compile({
    ...catalogDefinition,
    $id: `${upstreamSchemaBase}catalog_definition.json`
  });
  if (!validateCatalog(appCatalog)) {
    throw new Error("The A2UI catalog does not match the pinned 1.0 catalog schema.");
  }
  return ajv.compile(root);
}
