export interface SettingsRowLayout {
  element: HTMLDivElement;
  copy: HTMLDivElement;
  controls: HTMLDivElement;
}

export function settingsSection(title: string, description?: string): HTMLElement {
  const section = document.createElement("section");
  section.className = "panel-section settings-subsection";
  section.setAttribute("aria-label", title);
  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading);
  if (description) {
    const text = document.createElement("p");
    text.className = "section-description";
    text.textContent = description;
    section.append(text);
  }
  return section;
}

export function settingsRow(label: string | HTMLElement, description?: string): SettingsRowLayout {
  const element = document.createElement("div");
  element.className = "settings-connection-row";
  const copy = document.createElement("div");
  copy.className = "settings-connection-copy";
  if (typeof label === "string") {
    const heading = document.createElement("h4");
    heading.className = "settings-row-label";
    heading.textContent = label;
    copy.append(heading);
  } else {
    copy.append(label);
  }
  if (description) {
    const text = document.createElement("p");
    text.className = "settings-row-description";
    text.textContent = description;
    copy.append(text);
  }
  const controls = document.createElement("div");
  controls.className = "settings-row-control";
  element.append(copy, controls);
  return { element, copy, controls };
}
