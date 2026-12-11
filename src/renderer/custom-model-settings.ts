import { fluentButton, fluentInput } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";

export interface RendererCustomModel {
  id: string;
  displayName: string;
  wireModel: string;
  modelId?: string;
  testStatus?: string;
}

export interface RendererCustomEndpoint {
  id: string;
  name: string;
  providerType: "openai" | "azure" | "anthropic";
  baseUrl: string;
  keySaved: boolean;
  models: RendererCustomModel[];
}

export interface CustomModelSettingsApi {
  list(): Promise<RendererCustomEndpoint[]>;
  save(endpoint: RendererCustomEndpoint, draftKey?: string): Promise<void>;
  remove(endpointId: string): Promise<void>;
  test(endpointId: string, modelId: string, draftKey?: string): Promise<string>;
  saveBrowserDriver?(driver: "standard" | "decision-1"): Promise<void>;
  testDecision?(draftKey?: string): Promise<string>;
}

export function customModelSettings(api: CustomModelSettingsApi): {
  host: HTMLElement;
  refresh(): Promise<void>;
} {
  const host = document.createElement("section");
  host.id = "custom-model-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Custom models");
  let endpoints: RendererCustomEndpoint[] = [];
  let busy = false;
  let status = "";
  let driver: "standard" | "decision-1" = "standard";

  const button = (label: string, action: () => Promise<void>) =>
    fluentButton(label, { disabled: busy, onClick: () => void run(action) });
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    render();
    try { await action(); }
    catch (error) {
      status = error instanceof Error ? error.message : "The custom model action failed.";
    } finally {
      busy = false;
      render();
    }
  };
  const render = () => {
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    const custom = settingsSection(
      "Custom models",
      "Requests send chat and shared page content to the selected endpoint. Screenshots are sent when the request includes images."
    );
    for (const endpoint of endpoints) {
      const row = settingsRow(endpoint.name, `${endpoint.providerType} · ${endpoint.baseUrl}`);
      const keyStatus = document.createElement("p");
      keyStatus.className = "settings-status";
      keyStatus.textContent = endpoint.keySaved ? "Key saved." : "No key saved.";
      row.copy.append(keyStatus);
      const editKey = fluentInput({
        id: `custom-model-key-${endpoint.id}`,
        type: "password",
        placeholder: endpoint.keySaved ? "Replace saved key" : "API key",
        autocomplete: "new-password",
        disabled: busy,
      });
      const controls = document.createElement("div");
      controls.className = "section-actions";
      controls.append(
        editKey,
        button("Add or edit", async () => {
          const input = editKey.querySelector<HTMLInputElement>("input");
          await api.save(structuredClone(endpoint), input?.value || undefined);
          await refresh();
        }),
        button("Remove", async () => { await api.remove(endpoint.id); await refresh(); }),
      );
      row.controls.append(controls);
      custom.append(row.element);
      for (const model of endpoint.models) {
        const modelRow = settingsRow(model.displayName || model.wireModel,
          `${model.wireModel}${model.modelId ? ` · base ${model.modelId}` : ""}`);
        const result = document.createElement("p");
        result.className = "settings-status";
        result.textContent = model.testStatus ?? "";
        modelRow.copy.append(result);
        modelRow.controls.append(button("Test", async () => {
          const input = editKey.querySelector<HTMLInputElement>("input");
          result.textContent = await api.test(endpoint.id, model.id, input?.value || undefined);
          model.testStatus = result.textContent;
        }));
        custom.append(modelRow.element);
      }
    }
    custom.append(button("Add endpoint", async () => {
      const id = crypto.randomUUID();
      await api.save({
        id,
        name: "New endpoint",
        providerType: "openai",
        baseUrl: "https://",
        keySaved: false,
        models: [],
      });
      await refresh();
    }));
    const decision = settingsSection(
      "Foundry Decision-1",
      "The Browser driver sends redacted page text to Foundry. It is separate from the chat model."
    );
    const standard = button(driver === "standard" ? "Standard (selected)" : "Standard", async () => {
      driver = "standard"; await api.saveBrowserDriver?.(driver);
    });
    const decisionChoice = button(driver === "decision-1" ? "Browser driver (selected)" : "Browser driver: Decision-1", async () => {
      driver = "decision-1"; await api.saveBrowserDriver?.(driver);
    });
    const test = button("Test Decision-1", async () => {
      status = await api.testDecision?.() ?? "Decision-1 is not connected yet.";
    });
    const driverRow = settingsRow("Browser driver", "Choose Standard or Foundry Decision-1 for Pack Browser work.");
    driverRow.controls.append(standard, decisionChoice, test);
    decision.append(driverRow.element);
    if (status) {
      const message = document.createElement("p");
      message.className = "settings-status";
      message.setAttribute("role", "status");
      message.textContent = status;
      decision.append(message);
    }
    host.append(custom, decision);
  };
  const refresh = async () => {
    endpoints = await api.list();
    render();
  };
  render();
  return { host, refresh };
}
