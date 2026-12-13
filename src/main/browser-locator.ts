import type { Frame, Locator, Page } from "playwright-core";

type BrowserLocatorScope = Pick<Page | Frame, "getByRole" | "locator">;

const legacyRole = /^(alert|banner|button|checkbox|dialog|form|heading|link|main|menu|menuitem|navigation|option|radio|region|search|tab|table|textbox)\[name=(?:"([^"]*)"|'([^']*)'|([^\]]+))\]$/u;

export function browserLocator(scope: BrowserLocatorScope, input: string): Locator {
  let selector = input.trim();
  let visible = false;
  if (/:visible$/u.test(selector)) {
    selector = selector.slice(0, -":visible".length).trim();
    visible = true;
  }
  const roleMatch = legacyRole.exec(selector);
  let locator: Locator;
  if (roleMatch) {
    const role = roleMatch[1] as Parameters<BrowserLocatorScope["getByRole"]>[0];
    locator = scope.getByRole(role, {
      name: roleMatch[2] ?? roleMatch[3] ?? roleMatch[4]!.trim(),
      exact: true,
    });
  } else {
    locator = scope.locator(selector);
  }
  return visible ? locator.filter({ visible: true }) : locator;
}
