import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import agentToRenderer from "../shared/a2ui/upstream/v1_0/agent_to_renderer.json";
import catalogDefinition from "../shared/a2ui/upstream/v1_0/catalog_definition.json";
import commonTypes from "../shared/a2ui/upstream/v1_0/common_types.json";
import appCatalog from "../shared/a2ui/v1_0/catalog.json";
import {
  a2uiCatalogId,
  a2uiChatMessagesSchema,
  a2uiWelcomeFormSchema,
  a2uiWelcomeMessagesSchema,
  type A2UIChatComponent,
  type A2UIChatSurface,
  type A2UIWelcomeComponent,
  type A2UIWelcomeForm,
  type A2UIWelcomeMessage,
  type A2UIWelcomeSurface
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

export interface WelcomeA2UIBatchResult {
  form?: A2UIWelcomeForm;
  surface?: A2UIWelcomeSurface;
  name: string;
  description: string;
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

/**
 * Decodes model-supplied A2UI message strings and returns the first valid chat surface.
 * Strings that do not parse are dropped. A string that holds an array is flattened.
 * When the full batch fails, each createSurface with its own updateComponents is tried alone.
 * Returns null when the strings hold no valid batch.
 */
export function validateA2UIMessageStrings(
  value: readonly string[],
  requestId: string,
  projectVersion: string
): A2UIBatchResult | null {
  const decoded: unknown[] = [];
  for (const text of value) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (Array.isArray(parsed)) decoded.push(...parsed);
    else decoded.push(parsed);
  }
  if (!decoded.length) return null;
  const attempt = (batch: unknown[]): A2UIBatchResult | null => {
    try {
      return validateA2UIBatch(batch, requestId, projectVersion);
    } catch {
      return null;
    }
  };
  const whole = attempt(decoded);
  if (whole) return whole;
  return salvageSurface(decoded, attempt);
}

function salvageSurface(
  decoded: unknown[],
  attempt: (batch: unknown[]) => A2UIBatchResult | null
): A2UIBatchResult | null {
  const surfaceIdOf = (message: unknown, key: "createSurface" | "updateComponents"): string | null => {
    if (!message || typeof message !== "object" || !(key in message)) return null;
    const body = (message as Record<string, unknown>)[key];
    if (!body || typeof body !== "object") return null;
    const surfaceId = (body as Record<string, unknown>).surfaceId;
    return typeof surfaceId === "string" ? surfaceId : null;
  };
  for (const message of decoded) {
    const surfaceId = surfaceIdOf(message, "createSurface");
    if (!surfaceId) continue;
    const result = attempt([
      message,
      ...decoded.filter((item) => surfaceIdOf(item, "updateComponents") === surfaceId)
    ]);
    if (result?.surface) return result;
  }
  return null;
}

export function validateWelcomeA2UIBatch(
  value: unknown,
  requestId: string,
  contextId: string
): WelcomeA2UIBatchResult {
  if (!Array.isArray(value) || value.length > maximumMessages ||
      value.some((message) => typeof message !== "string")) {
    throw new Error("Welcome A2UI batch validation failed.");
  }
  const messagesText = value as string[];
  const encoded = JSON.stringify(messagesText);
  if (new TextEncoder().encode(encoded).byteLength > maximumBatchBytes) {
    throw new Error("Welcome A2UI batch validation failed.");
  }
  const messages: A2UIWelcomeMessage[] = messagesText.map((text) => {
    if (new TextEncoder().encode(text).byteLength > maximumMessageBytes) {
      throw new Error("Welcome A2UI message validation failed.");
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      throw new Error("Welcome A2UI message validation failed.");
    }
    const parsed = a2uiWelcomeMessagesSchema.element.safeParse(decoded);
    if (!parsed.success || !validator(parsed.data)) {
      throw new Error("Welcome A2UI message validation failed.");
    }
    return parsed.data;
  });
  if (!messages.length) {
    return { name: "", description: "" };
  }

  const components = new Map<string, A2UIWelcomeComponent>();
  let modelSurfaceId: string | undefined;
  let created = false;
  let deleted = false;
  let name = "";
  let description = "";
  for (const message of messages) {
    if (deleted) throw new Error("Welcome A2UI lifecycle validation failed.");
    if ("createSurface" in message) {
      if (created) throw new Error("Welcome A2UI lifecycle validation failed.");
      created = true;
      modelSurfaceId = message.createSurface.surfaceId;
      if (message.createSurface.components) {
        addWelcomeComponents(components, message.createSurface.components, false);
      }
      name = message.createSurface.dataModel?.project?.name ?? "";
      description = message.createSurface.dataModel?.project?.description ?? "";
    } else if ("updateComponents" in message) {
      if (!created || message.updateComponents.surfaceId !== modelSurfaceId) {
        throw new Error("Welcome A2UI lifecycle validation failed.");
      }
      addWelcomeComponents(components, message.updateComponents.components, true);
    } else if ("updateDataModel" in message) {
      if (!created || message.updateDataModel.surfaceId !== modelSurfaceId) {
        throw new Error("Welcome A2UI lifecycle validation failed.");
      }
      if (message.updateDataModel.path === "/project/name") {
        name = message.updateDataModel.value;
      } else {
        description = message.updateDataModel.value;
      }
    } else if ("deleteSurface" in message) {
      if (!created || message.deleteSurface.surfaceId !== modelSurfaceId) {
        throw new Error("Welcome A2UI lifecycle validation failed.");
      }
      deleted = true;
    }
  }
  if (!created || deleted || !modelSurfaceId) {
    throw new Error("Welcome A2UI form must end with one live surface.");
  }

  validateWelcomeComponentTree(components);
  const form = validateWelcomeA2UIForm({ components: Array.from(components.values()) });
  return {
    form,
    name,
    description,
    surface: bindWelcomeA2UIForm(form, requestId, contextId, name, description, messages.length)
  };
}

export function validateWelcomeA2UIForm(value: unknown): A2UIWelcomeForm {
  const parsed = a2uiWelcomeFormSchema.parse(value);
  const components = new Map<string, A2UIWelcomeComponent>();
  addWelcomeComponents(components, parsed.components, false);
  validateWelcomeComponentTree(components);
  return { components: Array.from(components.values(), (component) => structuredClone(component)) };
}

export function bindWelcomeA2UIForm(
  value: unknown,
  requestId: string,
  contextId: string,
  name: string,
  description: string,
  sequence = 1
): A2UIWelcomeSurface {
  const form = validateWelcomeA2UIForm(value);
  return {
    requestId,
    contextId,
    sequence,
    surfaceId: `dc_${requestId.replaceAll("-", "")}`,
    root: "root",
    components: form.components,
    dataModel: { project: { name, description } }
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

function addWelcomeComponents(
  target: Map<string, A2UIWelcomeComponent>,
  additions: A2UIWelcomeComponent[],
  allowUpdates: boolean
): void {
  const updatedIds = new Set<string>();
  for (const component of additions) {
    if (updatedIds.has(component.id) || (!allowUpdates && target.has(component.id))) {
      throw new Error("Welcome A2UI component IDs are invalid.");
    }
    updatedIds.add(component.id);
    target.set(component.id, component);
  }
  if (target.size > maximumComponents) {
    throw new Error("Welcome A2UI component limit exceeded.");
  }
}

function validateWelcomeComponentTree(components: Map<string, A2UIWelcomeComponent>): void {
  const counts = { name: 0, description: 0, submit: 0 };
  for (const component of components.values()) {
    if (component.component === "TextField") {
      if (component.label === "Project name") counts.name += 1;
      else counts.description += 1;
    } else if (component.component === "Button") {
      counts.submit += 1;
    }
  }
  if (counts.name !== 1 || counts.description !== 1 || counts.submit !== 1) {
    throw new Error("Welcome A2UI form fields or action are incomplete.");
  }
  validateComponentTree(components);
}

function validateComponentTree(
  components: Map<string, A2UIChatComponent | A2UIWelcomeComponent>
): void {
  if (!components.has("root") || components.size === 0) {
    throw new Error("A2UI root component is missing.");
  }
  const visited = new Set<string>();
  const active = new Set<string>();

  const visit = (
    id: string,
    depth: number,
    parent?: A2UIChatComponent | A2UIWelcomeComponent
  ): void => {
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
        : actionName === "answerQuestion"
          ? null
        : actionName === "submitProjectSetup"
          ? "Create project"
          : "Open edition editor";
      if (label?.component !== "Text" || !label.text.trim() ||
          (expectedLabel !== null && label.text !== expectedLabel)) {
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
