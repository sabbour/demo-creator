import { z } from "zod";

export const a2uiCatalogId = "demo-creator.chat.v1";

export const welcomeProjectSetupTemplate = {
  version: "1.0",
  createSurface: {
    surfaceId: "setup",
    catalogId: a2uiCatalogId,
    sendDataModel: false,
    components: [
      { id: "root", component: "Column", children: ["name", "description", "submit"] },
      {
        id: "name",
        component: "TextField",
        label: "Project name",
        value: { "@path": "/project/name" },
        variant: "shortText"
      },
      {
        id: "description",
        component: "TextField",
        label: "Project description",
        value: { "@path": "/project/description" },
        variant: "longText"
      },
      {
        id: "submit",
        component: "Button",
        child: "submit-label",
        action: {
          functionCall: {
            "@call": "submitProjectSetup",
            catalogId: a2uiCatalogId,
            args: {}
          }
        }
      },
      { id: "submit-label", component: "Text", text: "Create project" }
    ],
    dataModel: { project: { name: "", description: "" } }
  }
} as const;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const noData = z.object({}).strict();
const emptyArguments = noData;

const textComponent = z.object({
  id,
  component: z.literal("Text"),
  text: z.string().max(4000),
  variant: z.enum(["caption", "body"]).optional(),
}).strict();

const rowComponent = z.object({
  id,
  component: z.literal("Row"),
  children: z.array(id).min(1).max(16),
  justify: z.enum(["center", "end", "spaceAround", "spaceBetween", "spaceEvenly", "start", "stretch"]).optional(),
  align: z.enum(["start", "center", "end", "stretch"]).optional()
}).strict();

const columnComponent = z.object({
  id,
  component: z.literal("Column"),
  children: z.array(id).min(1).max(16),
  justify: z.enum(["start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch"]).optional(),
  align: z.enum(["center", "end", "start", "stretch"]).optional()
}).strict();

const buttonComponent = z.object({
  id,
  component: z.literal("Button"),
  child: id,
  variant: z.enum(["default", "primary", "borderless"]).optional(),
  action: z.object({
    functionCall: z.object({
      "@call": z.enum(["reviewStory", "openCurrentEditor", "answerQuestion"]),
      catalogId: z.literal(a2uiCatalogId).optional(),
      args: emptyArguments
    }).strict()
  }).strict()
}).strict();

const projectNameField = z.object({
  id,
  component: z.literal("TextField"),
  label: z.literal("Project name"),
  value: z.object({ "@path": z.literal("/project/name") }).strict(),
  variant: z.literal("shortText")
}).strict();

const projectDescriptionField = z.object({
  id,
  component: z.literal("TextField"),
  label: z.literal("Project description"),
  value: z.object({ "@path": z.literal("/project/description") }).strict(),
  variant: z.literal("longText")
}).strict();

const welcomeButtonComponent = z.object({
  id,
  component: z.literal("Button"),
  child: id,
  variant: z.enum(["default", "primary", "borderless"]).optional(),
  action: z.object({
    functionCall: z.object({
      "@call": z.literal("submitProjectSetup"),
      catalogId: z.literal(a2uiCatalogId).optional(),
      args: emptyArguments
    }).strict()
  }).strict()
}).strict();

export const a2uiChatComponentSchema = z.discriminatedUnion("component", [
  textComponent,
  rowComponent,
  columnComponent,
  buttonComponent
]);

export const a2uiWelcomeComponentSchema = z.union([
  textComponent,
  rowComponent,
  columnComponent,
  projectNameField,
  projectDescriptionField,
  welcomeButtonComponent
]);

export const a2uiWelcomeFormSchema = z.object({
  components: z.array(a2uiWelcomeComponentSchema).min(1).max(64)
}).strict();

const welcomeProjectDataModel = z.object({
  project: z.object({
    name: z.string().max(120).optional(),
    description: z.string().max(12_000).optional()
  }).strict().optional()
}).strict();

const componentList = z.array(a2uiChatComponentSchema).min(1).max(64);
const welcomeComponentList = z.array(a2uiWelcomeComponentSchema).min(1).max(64);
const surfaceId = id;

const createSurface = z.object({
  version: z.literal("1.0"),
  createSurface: z.object({
    surfaceId,
    catalogId: z.literal(a2uiCatalogId),
    sendDataModel: z.literal(false).optional(),
    components: componentList.optional(),
    dataModel: noData.optional()
  }).strict()
}).strict();

const updateComponents = z.object({
  version: z.literal("1.0"),
  updateComponents: z.object({
    surfaceId,
    components: componentList
  }).strict()
}).strict();

const updateDataModel = z.object({
  version: z.literal("1.0"),
  updateDataModel: z.object({
    surfaceId,
    path: z.enum(["", "/"]).optional(),
    value: noData.or(z.null())
  }).strict()
}).strict();

const deleteSurface = z.object({
  version: z.literal("1.0"),
  deleteSurface: z.object({ surfaceId }).strict()
}).strict();

const welcomeCreateSurface = z.object({
  version: z.literal("1.0"),
  createSurface: z.object({
    surfaceId,
    catalogId: z.literal(a2uiCatalogId),
    sendDataModel: z.literal(false),
    components: welcomeComponentList.optional(),
    dataModel: welcomeProjectDataModel.optional()
  }).strict()
}).strict();

const welcomeUpdateComponents = z.object({
  version: z.literal("1.0"),
  updateComponents: z.object({
    surfaceId,
    components: welcomeComponentList
  }).strict()
}).strict();

const welcomeUpdateName = z.object({
  version: z.literal("1.0"),
  updateDataModel: z.object({
    surfaceId,
    path: z.literal("/project/name"),
    value: z.string().max(120)
  }).strict()
}).strict();

const welcomeUpdateDescription = z.object({
  version: z.literal("1.0"),
  updateDataModel: z.object({
    surfaceId,
    path: z.literal("/project/description"),
    value: z.string().max(12_000)
  }).strict()
}).strict();

const welcomeDeleteSurface = z.object({
  version: z.literal("1.0"),
  deleteSurface: z.object({ surfaceId }).strict()
}).strict();

export const a2uiChatMessageSchema = z.union([
  createSurface,
  updateComponents,
  updateDataModel,
  deleteSurface
]);

export const a2uiWelcomeMessageSchema = z.union([
  welcomeCreateSurface,
  welcomeUpdateComponents,
  welcomeUpdateName,
  welcomeUpdateDescription,
  welcomeDeleteSurface
]);

export const a2uiChatMessagesSchema = z.array(a2uiChatMessageSchema).max(32);
export const a2uiWelcomeMessagesSchema = z.array(a2uiWelcomeMessageSchema).max(32);

export type A2UIChatComponent = z.infer<typeof a2uiChatComponentSchema>;
export type A2UIChatMessage = z.infer<typeof a2uiChatMessageSchema>;
export type A2UIChatMessages = z.infer<typeof a2uiChatMessagesSchema>;
export type A2UIChatAction = "reviewStory" | "openCurrentEditor" | "answerQuestion";
export type A2UIWelcomeComponent = z.infer<typeof a2uiWelcomeComponentSchema>;
export type A2UIWelcomeMessage = z.infer<typeof a2uiWelcomeMessageSchema>;
export type A2UIWelcomeForm = {
  components: A2UIWelcomeComponent[];
};

export interface A2UIChatSurface {
  requestId: string;
  projectVersion: string;
  sequence: number;
  surfaceId: string;
  root: "root";
  components: A2UIChatComponent[];
}

export interface A2UIWelcomeSurface {
  requestId: string;
  contextId: string;
  sequence: number;
  surfaceId: string;
  root: "root";
  components: A2UIWelcomeComponent[];
  dataModel: {
    project: {
      name: string;
      description: string;
    };
  };
}
