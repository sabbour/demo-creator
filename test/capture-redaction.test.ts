import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  BrowserAgentControl,
  type BrowserOwnerToken,
} from "../src/main/browser-agent-control.js";
import {
  captureComponentBreakpoints,
  captureComponentFonts,
  captureComponentSnapshot,
  captureComponentState,
  captureComponentStyles,
} from "../src/main/component-capture-tools.js";
import {
  redactAccessibilitySnapshot,
  redactDesignFileContent,
  redactErrorText,
  scrubSnapshotText,
} from "../src/main/capture-redaction.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackStore } from "../src/main/pack-store.js";
import { makeTestDirectory } from "./helpers.js";
import {
  evidenceBytes,
  makeBinding,
  makeCandidate,
  makeReceipt,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";

const ORIGIN = "https://portal.example.test";

const ACCOUNT_FIXTURE_HTML = `<!doctype html>
<html>
<head>
  <title>Overview - Jane Q. Example (jane@corp.example) — Corp Tenant</title>
  <style>
    body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; }
    header[role="banner"] { display: flex; justify-content: space-between; align-items: center; padding: 8px 16px; background: #0078d4; color: #ffffff; z-index: 10000; }
    .persona-button { background: #005a9e; color: #ffffff; padding: 6px 12px; border: 1px solid #ffffff; }
    .persona-button:hover { background: #004578; }
    #panel { padding: 16px; }
    #menu { display: none; }
    #panel[data-open="true"] #menu { display: block; }
  </style>
</head>
<body>
  <main id="shell" data-region-role="page">
    <header role="banner" data-region-role="header">
      <div class="brand">Portal Shell</div>
      <div id="account-controls">
        <button id="persona-btn" class="persona-button" aria-label="Jane Q. Example (jane@corp.example) — Corp Tenant" title="Tenant ID 123e4567-e89b-12d3-a456-426614174000" data-user="Jane Q. Example" data-tenant="Corp Tenant">JD</button>
        <button id="tenant-info-btn" title="Tenant ID 123e4567-e89b-12d3-a456-426614174000"></button>
        <button id="persona-full" class="persona-button" aria-expanded="false">Jane Q. Example (jane@corp.example) — Corp Tenant</button>
        <img id="avatar-img" alt="Jane Q. Example" src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'><circle cx='8' cy='8' r='6'/></svg>">
        <a id="profile-link" href="https://portal.example.test/profile?sig=SecretSig987654321" aria-labelledby="signed-in-lbl">Profile</a>
        <span id="signed-in-lbl">Signed in as Jane Q. Example</span>
      </div>
    </header>
    <section id="panel" data-region-role="content">
      <form data-region-role="form">
        <fieldset id="fieldset-owner" data-form-group>
          <legend>Owner details</legend>
          <div class="form-field" data-field>
            <label for="resource-input">Resource name</label>
            <input id="resource-input" type="text" placeholder="Enter resource name" value="prod-cluster-east" data-component-id="resource-name">
          </div>
          <div class="form-field" data-field>
            <label for="email-input">Contact email</label>
            <input id="email-input" type="email" placeholder="jane@corp.example" aria-label="Contact jane@corp.example" title="Directory 123e4567-e89b-12d3-a456-426614174000" aria-describedby="email-desc" value="jane@corp.example" data-component-id="contact-email">
            <span id="email-desc">Account corp-tenant-01 phone +1 (425) 555-0199</span>
          </div>
        </fieldset>
        <footer>
          <button type="button" data-component-id="cancel-btn">Cancel</button>
          <button type="submit" data-component-id="save-btn">Save</button>
        </footer>
      </form>
      <div id="menu" role="menu">
        <span>Domain user CORP\\jane.doe</span>
        <span>UPN: CORP\\jane.doe</span>
        <span>JWT: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sigValue12345</span>
        <span>Token: Bearer superSecretBearerToken99</span>
        <span>SAS: https://acct.blob.core.windows.net/c/b?sv=2022-11-02&sig=AbCdEf123456%2B%2F%3D</span>
        <span>Hex: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08</span>
        <span>Base64: c2VjcmV0LXRva2VuLXZhbHVlLTEyMzQ1Njc4OTA=</span>
      </div>
      <div id="dup-target-wrap">
        <button class="dup-btn" aria-label="Jane Q. Example (jane@corp.example) — Corp Tenant">Duplicate A</button>
        <button class="dup-btn" aria-label="Jane Q. Example (jane@corp.example) — Corp Tenant">Duplicate B</button>
      </div>
    </section>
  </main>
  <script>
    document.querySelector("#persona-full").addEventListener("click", () => {
      const panel = document.querySelector("#panel");
      const open = panel.getAttribute("data-open") === "true";
      panel.setAttribute("data-open", open ? "false" : "true");
      document.querySelector("#persona-full").setAttribute("aria-expanded", String(!open));
    });
  </script>
</body>
</html>`;

const SENSITIVE_ORIGINS = [
  "Jane Q. Example",
  "jane@corp.example",
  "Corp Tenant",
  "123e4567-e89b-12d3-a456-426614174000",
  "corp-tenant-01",
  "425) 555-0199",
  "CORP\\jane.doe",
  "prod-cluster-east",
  "superSecretBearerToken99",
  "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9",
  "AbCdEf123456",
  "SecretSig987654321",
  "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "c2VjcmV0LXRva2VuLXZhbHVlLTEyMzQ1Njc4OTA=",
];

function assertNoOriginalValues(output: string, context: string): void {
  for (const secret of SENSITIVE_ORIGINS) {
    assert.equal(
      output.includes(secret),
      false,
      `${context}: expected "${secret}" to be redacted, got: ${output.slice(0, 1200)}`,
    );
  }
}

async function withRoutedFixturePage<T>(
  run: (page: Page) => Promise<T>,
  html = ACCOUNT_FIXTURE_HTML,
): Promise<T> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.route(`${ORIGIN}/**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    });
    await page.goto(`${ORIGIN}/portal`);
    return await run(page);
  } finally {
    await browser.close();
  }
}

function makeFakeBrowser(page: Page): Browser {
  return Object.assign(new EventEmitter(), {
    contexts: () => [{ pages: () => [page] }],
    close: async () => {},
    isConnected: () => true,
  }) as unknown as Browser;
}

test("browser_snapshot redacts account/persona buttons, aria-labels, titles, and DOM values for all agents", async () => {
  await withRoutedFixturePage(async (page) => {
    const browserId = randomUUID();
    const browser = makeFakeBrowser(page);
    const owners: Array<{ label: string; owner: BrowserOwnerToken | null; mode: "pack" | "project" | "shared" }> = [
      { label: "pack", owner: { kind: "pack", id: "pack-1", generation: 1, packScopeKey: "intake:pack-1" }, mode: "pack" },
      { label: "demo", owner: { kind: "project", id: "proj-1", generation: 1 }, mode: "project" },
      { label: "shared", owner: null, mode: "shared" },
    ];

    for (const entry of owners) {
      const control = new BrowserAgentControl({
        getTarget: () => ({ browserId, port: 43210 }),
        getOwnerToken: () => entry.owner,
        onStateChanged: () => {},
        connect: async () => browser,
      });
      await control.attachTarget({ browserId, port: 43210 }, true);
      const tools = entry.mode === "pack"
        ? control.packTools(entry.owner)
        : entry.mode === "project"
          ? control.demoTools(entry.owner)
          : control.tools();
      const snapshotTool = tools.find((t) => t.name === "browser_snapshot");
      assert.ok(snapshotTool?.handler, `${entry.label} should expose browser_snapshot`);
      const output = await snapshotTool.handler({}, {
        sessionId: "s1",
        toolCallId: "tc1",
        toolName: "browser_snapshot",
        arguments: {},
      }) as string;

      assertNoOriginalValues(output, `browser_snapshot (${entry.label})`);
      assert.match(output, /Address: https:\/\/portal\.example\.test/u);
      assert.match(output, /Alex\s+(?:M\.\s+|Morgan\s+)?Doe/u);
      assert.match(output, /alex@contoso\.example/u);
      assert.match(output, /Contoso/u);
      assert.match(output, /00000000-0000-0000-0000-000000000000/u);
    }
  });
});

test("redactAccessibilitySnapshot redacts standalone accessibility tree without DOM access and keeps similar lengths", () => {
  const tree = [
    "- banner:",
    '  - button "Jane Q. Example (jane@corp.example) — Corp Tenant": JD',
    '  - img "Jane Q. Example"',
    '  - link "Signed in as Jane Q. Example":',
    "    - /url: https://portal.example.test/users/jane@corp.example?sig=SecretSig",
    '  - generic "Tenant ID 123e4567-e89b-12d3-a456-426614174000"',
    "- main:",
    '  - textbox "Enter resource name": prod-cluster-east',
    '  - textbox "jane@corp.example" [placeholder="jane@corp.example"]: jane@corp.example',
    "  - text: Account corp-tenant-01 phone (425) 555-0199",
  ].join("\n");

  const result = redactAccessibilitySnapshot({
    tree,
    title: "Home - Jane Q. Example (jane@corp.example) — Corp Tenant",
  });

  assert.equal(result.replaced, true);
  assertNoOriginalValues(result.tree, "standalone accessibility tree");
  assertNoOriginalValues(result.title, "standalone accessibility title");
  assert.match(result.tree, /textbox "Enter resource name"/u);
  assert.match(result.tree, /\[placeholder="alex@contoso\.example"\]/u);
  assert.match(result.tree, /\(555\) 010-0000/u);

  const buttonMatch = /button "([^"]+)"/u.exec(result.tree);
  assert.ok(buttonMatch);
  const originalLabel = "Jane Q. Example (jane@corp.example) — Corp Tenant";
  assert.ok(
    Math.abs(buttonMatch[1]!.length - originalLabel.length) <= 6,
    `Expected similar replacement length (${buttonMatch[1]!.length} vs ${originalLabel.length}): ${buttonMatch[1]}`,
  );
});

test("browser_component_snapshot redacts attributes and controls in both component and layout modes while preserving styling and non-PII placeholders", async () => {
  await withRoutedFixturePage(async (page) => {
    const componentText = await captureComponentSnapshot(page, "#shell", "component");
    assertNoOriginalValues(componentText, "browser_component_snapshot (component)");

    const componentParsed = JSON.parse(componentText) as {
      nodes: Array<{
        tag: string;
        attributes: Record<string, string>;
        text: string;
        value?: string;
        valueReplaced?: boolean;
        properties: Record<string, string>;
      }>;
    };

    const resourceInput = componentParsed.nodes.find((n) => n.tag === "input" && n.attributes.type === "text");
    assert.ok(resourceInput, "resource input retained");
    assert.equal(resourceInput.attributes.placeholder, "Enter resource name");
    assert.equal(resourceInput.valueReplaced, true);
    assert.notEqual(resourceInput.value, "prod-cluster-east");

    const emailInput = componentParsed.nodes.find((n) => n.tag === "input" && n.attributes.type === "email");
    assert.ok(emailInput, "email input retained");
    assert.match(emailInput.attributes.placeholder ?? "", /alex@contoso\.example/u);
    assert.match(emailInput.attributes["aria-label"] ?? "", /alex@contoso\.example/u);
    assert.match(emailInput.attributes.title ?? "", /00000000-0000-0000-0000-000000000000/u);
    assert.equal(emailInput.valueReplaced, true);

    const personaBtn = componentParsed.nodes.find((n) =>
      n.tag === "button" && n.attributes["aria-label"]?.includes("alex@contoso.example"));
    assert.ok(personaBtn, "persona button retained with redacted aria-label");
    assert.equal(personaBtn.valueReplaced, true);
    assert.equal(personaBtn.properties["background-color"], "rgb(0, 90, 158)");
    assert.match(personaBtn.attributes.title ?? "", /00000000-0000-0000-0000-000000000000/u);
    assert.match(personaBtn.attributes["data-user"] ?? "", /Alex\s+(?:M\.\s+|Morgan\s+)?Doe/u);
    assert.match(personaBtn.attributes["data-tenant"] ?? "", /Contoso/u);
    assert.equal(personaBtn.text, "AD");

    const replacedLabelLen = personaBtn.attributes["aria-label"]!.length;
    const origLabelLen = "Jane Q. Example (jane@corp.example) — Corp Tenant".length;
    assert.ok(Math.abs(replacedLabelLen - origLabelLen) <= 6);

    const layoutText = await captureComponentSnapshot(page, "#shell", "layout");
    assertNoOriginalValues(layoutText, "browser_component_snapshot (layout)");
    const layoutParsed = JSON.parse(layoutText) as {
      regions: Array<{ regionId: string; role: string }>;
      form: {
        actions: Array<{ label: string; ariaLabel?: string; title?: string; valueReplaced?: boolean }>;
        fields: Array<{ labels: string[]; help: Array<{ text: string }>; value: string; valueReplaced?: boolean }>;
      };
    };

    const headerAction = layoutParsed.form.actions.find((a) => a.ariaLabel || a.label.includes("alex@contoso.example"));
    assert.ok(headerAction, "account action present and redacted in layout mode");
    assert.equal(headerAction.valueReplaced, true);
    assert.ok(layoutParsed.regions.some((r) => r.role === "header"));
  });
});

test("component styles, fonts, state, breakpoints, and icon discovery redact page text and preserve CSS values", async () => {
  await withRoutedFixturePage(async (page) => {
    const stylesText = await captureComponentStyles(page, "#shell");
    assertNoOriginalValues(stylesText, "browser_component_styles");
    assert.match(stylesText, /"z-index":"10000"/u);

    const fontsText = await captureComponentFonts(page, "#shell");
    assertNoOriginalValues(fontsText, "browser_component_fonts");

    const stateText = await captureComponentState(page, "#panel", "open", "#persona-full");
    assertNoOriginalValues(stateText, "browser_component_state");
    const stateParsed = JSON.parse(stateText) as { after: string | { nodes: Array<{ text: string }> } };
    const afterParsed = typeof stateParsed.after === "string"
      ? JSON.parse(stateParsed.after) as { nodes: Array<{ text: string }> }
      : stateParsed.after;
    assert.ok(afterParsed.nodes.some((n) => n.text === "Domain user CONTOSO\\alex.doe"));
    assert.ok(afterParsed.nodes.some((n) => /^UPN: (?:CONTOSO\\alex\.doe|alex@contoso\.example)$/u.test(n.text)));

    const bpText = await captureComponentBreakpoints(page, "#shell", [480, 1280]);
    assertNoOriginalValues(bpText, "browser_component_breakpoints");

    const browserId = randomUUID();
    const browser = makeFakeBrowser(page);
    const owner: BrowserOwnerToken = { kind: "pack", id: "pack-icons", generation: 1, packScopeKey: "intake:pack-icons" };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => browser,
    });
    await control.attachTarget({ browserId, port: 43210 }, true);
    const packTools = control.packTools(owner);
    const candidatesTool = packTools.find((t) => t.name === "browser_icon_candidates")!;
    const candidatesRaw = await candidatesTool.handler!({}, {
      sessionId: "s1",
      toolCallId: "tc-cand",
      toolName: "browser_icon_candidates",
      arguments: {},
    }) as string;
    assertNoOriginalValues(candidatesRaw, "browser_icon_candidates");

    const discoverTool = packTools.find((t) => t.name === "browser_discover_icon_inventory")!;
    const discoveredRaw = await discoverTool.handler!({ containerSelector: "#account-controls" }, {
      sessionId: "s1",
      toolCallId: "tc-disc",
      toolName: "browser_discover_icon_inventory",
      arguments: {},
    }) as string;
    assertNoOriginalValues(discoveredRaw, "browser_discover_icon_inventory");
  });
});

test("tool error messages echoing DOM attributes or URLs are redacted in main", async () => {
  await withRoutedFixturePage(async (page) => {
    const browserId = randomUUID();
    const browser = makeFakeBrowser(page);
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      onStateChanged: () => {},
      connect: async () => browser,
    });
    await control.attachTarget({ browserId, port: 43210 }, true);
    const clickTool = control.tools().find((t) => t.name === "browser_click")!;
    const failure = await clickTool.handler!({ target: ".dup-btn" }, {
      sessionId: "s1",
      toolCallId: "tc-err",
      toolName: "browser_click",
      arguments: { target: ".dup-btn" },
    }) as { resultType: string; textResultForLlm: string };

    assert.equal(failure.resultType, "failure");
    assertNoOriginalValues(failure.textResultForLlm, "browser_click multi-match error");
  });

  const scrubbedErr = redactErrorText(
    'locator.click: strict mode violation: <button aria-label="Jane Q. Example (jane@corp.example) — Corp Tenant" title="123e4567-e89b-12d3-a456-426614174000" data-tenant="Corp Tenant"> resolved at https://portal.example.test/users/jane@corp.example?sig=SecretSig987',
  );
  assertNoOriginalValues(scrubbedErr, "redactErrorText");
});

test("DESIGN.md and design JSON files redact PII and secrets while preserving evidence IDs and validation", async () => {
  const dir = await makeTestDirectory();
  try {
  const evUuid = randomUUID();
  const evId = `evidence-${evUuid}`;
  const receipt = makeReceipt(evId, "Selected evidence only.");
  const initial = makeWorkspace([]);
  const evidenceStore = new PackCreatorEvidenceStore();
  evidenceStore.register(receipt, { bytes: evidenceBytes("Selected evidence only."), mimeType: "text/plain" });
  const store = new PackStore(dir.path);
  const service = new PackCreatorService(initial, {
    store,
    evidenceReader: evidenceStore,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => {
        throw new Error("unused");
      },
    },
  }, null, false);
  const withEvidence = service.attachDraftEvidence(
    receipt,
    { bytes: evidenceBytes("Selected evidence only."), mimeType: "text/plain" },
    makeBinding(initial),
  );

  const baseCandidate = makeCandidate(withEvidence, undefined, evId);
  const contaminatedCandidate = {
    ...baseCandidate,
    files: [
      ...baseCandidate.files.filter((f) => f.path !== "DESIGN.md"),
      {
        path: "DESIGN.md",
        role: "design" as const,
        content: [
          "# Design System",
          "",
          "Account button shows Jane Q. Example (jane@corp.example) — Corp Tenant.",
          "Tenant ID: 123e4567-e89b-12d3-a456-426614174000",
          `Evidence: ${evId}`,
          "",
          "## Page and form patterns",
          "",
          "Signed in as Jane Q. Example with phone +1 (425) 555-0199.",
        ].join("\n"),
      },
      {
        path: "design/values.json",
        role: "tokens" as const,
        content: JSON.stringify({
          schemaVersion: 1,
          categories: {
            "color-brand": [{ role: "accent", value: "#0078d4", evidenceId: evId }],
            notes: [{
              role: "header-sample",
              value: "Jane Q. Example (jane@corp.example) — Corp Tenant",
              guid: "123e4567-e89b-12d3-a456-426614174000",
              evidenceId: evId,
            }],
          },
        }),
      },
      {
        path: "design/components.json",
        role: "layout" as const,
        content: JSON.stringify({
          schemaVersion: 1,
          components: [{
            componentId: "surface",
            sampleLabel: "Jane Q. Example (jane@corp.example) — Corp Tenant",
            evidenceId: evId,
          }],
        }),
      },
    ],
  };

  const savedSnap = service.replaceCandidate(contaminatedCandidate, makeBinding(withEvidence));
  await service.saveDraft(makeBinding(savedSnap));

  const loaded = await store.loadWorkspace(savedSnap.workspaceId);
  assert.ok(loaded?.draftPackage);

  const designMd = loaded.draftPackage.files.find((f) => f.path === "DESIGN.md");
  const valuesJson = loaded.draftPackage.files.find((f) => f.path === "design/values.json");
  const componentsJson = loaded.draftPackage.files.find((f) => f.path === "design/components.json");
  assert.ok(designMd && valuesJson && componentsJson);

  const mdText = new TextDecoder().decode(designMd.bytes);
  const valuesText = new TextDecoder().decode(valuesJson.bytes);
  const componentsText = new TextDecoder().decode(componentsJson.bytes);

  assertNoOriginalValues(mdText, "stored DESIGN.md");
  assertNoOriginalValues(valuesText, "stored design/values.json");
  assertNoOriginalValues(componentsText, "stored design/components.json");

  assert.ok(mdText.includes(evId), "DESIGN.md preserves evidence-<uuid>");
  assert.match(mdText, /^## Page and form patterns$/mu);
  assert.equal(JSON.parse(valuesText).categories["color-brand"][0].evidenceId, evId);
  assert.equal(JSON.parse(valuesText).categories["color-brand"][0].value, "#0078d4");
  assert.equal(JSON.parse(componentsText).components[0].evidenceId, evId);

  const rawTextCheck = scrubSnapshotText("Jane Q. Example (jane@corp.example) — Corp Tenant");
  assert.equal(rawTextCheck.replaced, true);
  assertNoOriginalValues(rawTextCheck.value, "scrubSnapshotText");

  const writeCheck = redactDesignFileContent("design/patterns.json", "layout", JSON.stringify({
    schemaVersion: 1,
    patterns: [{
      patternId: "shell",
      name: "Shell with Jane Q. Example (jane@corp.example) — Corp Tenant",
      evidence: [{ sourceUrl: "https://portal.example.test/p", evidenceId: evId, profileId: "desktop-light", stateId: "default" }],
    }],
  }));
  assert.equal(writeCheck.replaced, true);
  assertNoOriginalValues(writeCheck.content, "redactDesignFileContent patterns.json");
  assert.ok(writeCheck.content.includes(evId));
  } finally {
    await dir.cleanup();
  }
});

test("multi-line tenant labels, *.onmicrosoft.com domains, and same-site frame account buttons are redacted across all paths", async () => {
  const frameUrl = `${ORIGIN}/account-frame`;
  const mainUrl = `${ORIGIN}/host`;
  const frameHtml = `<!doctype html>
  <html><body style="margin:0">
    <header role="banner" data-region-role="header">
      <button id="frame-account-btn" class="account-menu" aria-label="Alex Q. Person&#10;Microsoft&#10;microsoft.onmicrosoft.com">
        <div>Alex Q. Person</div>
        <div>Microsoft</div>
        <div>microsoft.onmicrosoft.com</div>
      </button>
      <div id="frame-dir-control" class="directory-badge">contoso.com</div>
    </header>
  </body></html>`;
  const hostHtml = `<!doctype html>
  <html>
  <head><title>Portal - Alex Q. Person | Microsoft (microsoft.onmicrosoft.com)</title></head>
  <body style="margin:0">
    <main id="host-shell" data-region-role="page">
      <iframe id="header-frame" src="${frameUrl}" width="900" height="140"></iframe>
      <section data-region-role="content"><button data-component-id="create-btn">Create</button></section>
    </main>
  </body></html>`;

  const forbidden = [
    "Alex Q. Person",
    "Microsoft",
    "microsoft.onmicrosoft.com",
    "onmicrosoft.com",
    "contoso.com",
  ];
  const assertClean = (text: string, label: string) => {
    for (const secret of forbidden) {
      assert.equal(text.includes(secret), false, `${label}: expected "${secret}" redacted in: ${text}`);
    }
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.route(`${ORIGIN}/**`, async (route) => {
      const url = route.request().url();
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: url === frameUrl ? frameHtml : hostHtml,
      });
    });
    await page.goto(mainUrl);

    // 1. browser_snapshot with same-site frame DOM hints + title redaction
    const browserId = randomUUID();
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => ({ kind: "pack", id: "pack-frame", generation: 1, packScopeKey: "intake:pack-frame" }),
      onStateChanged: () => {},
      connect: async () => makeFakeBrowser(page),
    });
    await control.attachTarget({ browserId, port: 43210 }, true);
    const snapshotTool = control.packTools({ kind: "pack", id: "pack-frame", generation: 1, packScopeKey: "intake:pack-frame" })
      .find((t) => t.name === "browser_snapshot")!;
    const snapshotOut = await snapshotTool.handler!({}, {
      sessionId: "s1",
      toolCallId: "tc-snap",
      toolName: "browser_snapshot",
      arguments: {},
    }) as string;
    assertClean(snapshotOut, "browser_snapshot");

    await control.approvePackOrigin(ORIGIN, "intake:pack-frame");
    const navigateTool = control.packTools({ kind: "pack", id: "pack-frame", generation: 1, packScopeKey: "intake:pack-frame" })
      .find((t) => t.name === "browser_navigate")!;
    const navOut = await navigateTool.handler!({ url: mainUrl }, {
      sessionId: "s1",
      toolCallId: "tc-nav",
      toolName: "browser_navigate",
      arguments: { url: mainUrl },
    }) as string;
    assertClean(navOut, "browser_navigate");

    // 2. Standalone accessibility snapshot with collapsed and multi-line account button labels
    const ariaOut = redactAccessibilitySnapshot({
      title: "Portal - Alex Q. Person | Microsoft",
      tree: [
        "- banner:",
        '  - button "Alex Q. Person Microsoft microsoft.onmicrosoft.com"',
        '  - button "Alex Q. Person\\nMicrosoft\\nmicrosoft.onmicrosoft.com"',
      ].join("\n"),
    });
    assertClean(ariaOut.title, "standalone aria title");
    assertClean(ariaOut.tree, "standalone aria tree");

    // 3. browser_component_snapshot inside the same-site frame: component mode & layout mode
    const frameComponent = await captureComponentSnapshot(page, "#frame-account-btn", "component", { frame: "1" });
    assertClean(frameComponent, "browser_component_snapshot (component, frame 1)");
    const frameComponentParsed = JSON.parse(frameComponent) as {
      nodes: Array<{ attributes: Record<string, string>; text: string; valueReplaced?: boolean }>;
    };
    assert.ok(frameComponentParsed.nodes.some((n) => n.valueReplaced));

    const frameDir = await captureComponentSnapshot(page, "#frame-dir-control", "component", { frame: "1" });
    assertClean(frameDir, "browser_component_snapshot (directory control, frame 1)");
    assert.match(frameDir, /contoso\.example/u);

    const frameLayout = await captureComponentSnapshot(page, "body", "layout", { frame: "1" });
    assertClean(frameLayout, "browser_component_snapshot (layout, frame 1)");
    const frameLayoutParsed = JSON.parse(frameLayout) as {
      form: { actions: Array<{ label: string; ariaLabel?: string; valueReplaced?: boolean }> };
    };
    const acctAction = frameLayoutParsed.form.actions[0]!;
    assert.equal(acctAction.valueReplaced, true);
    assert.match(acctAction.label, /tenant\.contoso\.example/u);

    const topLayout = await captureComponentSnapshot(page, "#host-shell", "layout");
    assertClean(topLayout, "browser_component_snapshot (top layout with child frame)");
  } finally {
    await browser.close();
  }

  // 4. Tool errors and stored DESIGN.md / design JSON
  const errOut = redactErrorText(
    'locator.click failed on <button class="account-menu" aria-label="Alex Q. Person\nMicrosoft\nmicrosoft.onmicrosoft.com">Alex Q. Person Microsoft microsoft.onmicrosoft.com</button>',
  );
  assertClean(errOut, "redactErrorText");

  const designMdOut = redactDesignFileContent(
    "DESIGN.md",
    "design",
    "Account button: Alex Q. Person\nMicrosoft\nmicrosoft.onmicrosoft.com\n## Page and form patterns\n",
  );
  assert.equal(designMdOut.replaced, true);
  assertClean(designMdOut.content, "DESIGN.md");

  const designJsonOut = redactDesignFileContent(
    "design/values.json",
    "tokens",
    JSON.stringify({
      schemaVersion: 1,
      categories: {
        notes: [{ role: "header-account", value: "Alex Q. Person\nMicrosoft\nmicrosoft.onmicrosoft.com" }],
      },
    }),
  );
  assert.equal(designJsonOut.replaced, true);
  assertClean(designJsonOut.content, "design/values.json");
});

test("error text keeps host-made Pack IDs and still scrubs raw GUIDs", () => {
  const text = redactErrorText(
    'components.top-nav.evidenceIds: Unknown link "evidence-ccfadf85-4dcb-44c1-9d3e-cb757169202f" ' +
    "for tenant 6f1c2a9e-1b2c-4d3e-8f90-123456789abc.",
  );
  assert.match(text, /evidence-ccfadf85-4dcb-44c1-9d3e-cb757169202f/u);
  assert.doesNotMatch(text, /6f1c2a9e-1b2c-4d3e-8f90-123456789abc/u);
});

test("error text strips ANSI styling without changing loopback ports", () => {
  const text = redactErrorText(
    "page.goto: net::ERR_CONNECTION_REFUSED at \u001b[2mhttp://127.0.0.1:54202\u001b[22m",
  );
  assert.match(text, /http:\/\/127\.0\.0\.1:54202/u);
  assert.doesNotMatch(text, /\u001b|\[2m|\[22m/u);
});
