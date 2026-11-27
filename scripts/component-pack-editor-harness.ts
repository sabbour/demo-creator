import { renderComponentPackEditor } from "../src/renderer/component-pack-editor/editor.js";
import { createComponentPackEditorState } from "../src/renderer/component-pack-editor/model.js";
import { componentPackEditorFixture } from "../test/component-pack-editor-fixture.js";

const mode = new URLSearchParams(location.search).get("mode") ?? "overview";
const fixture = componentPackEditorFixture();
const host = document.querySelector<HTMLElement>("#editor");
if (!host) throw new Error("Editor host is missing.");
const state = createComponentPackEditorState(fixture);
const view = mode === "narrow" ? "patterns" : mode;
if (view === "components" || view === "patterns" || view === "coverage" || view === "design") {
  state.view = view as typeof state.view;
}
if (mode === "narrow") state.previewSide = "original";
const readPng = async (name: string) => {
  const response = await fetch(`/fixture-assets/${encodeURIComponent(name)}.png`);
  if (!response.ok) throw new Error("Preview image is unavailable.");
  return { mimeType: "image/png", bytes: new Uint8Array(await response.arrayBuffer()) };
};
const componentMarkup = (stateId: string) => `
  <div class="pick"><strong>Resource group</strong><div class="sample">Sample value</div>
  <div class="control state-${stateId}"><span>${stateId === "loading" ? "Loading…" :
    stateId === "empty" ? "No groups" : stateId === "invalid" ? "Select a group" :
      stateId === "selected" ? "✓ rg-storage-demo" : stateId === "open" ? "Options open" :
        "rg-storage-demo"}</span><span>⌄</span></div>
  ${stateId === "open" ? "<div class=\"options\"><div>rg-storage-demo</div><div>rg-network-demo</div><div class=\"create\">+ Create new resource group</div></div>" : ""}
  </div>`;
const patternMarkup = (patternId: string, stateId: string) => `
  <div class="portal"><div class="top">☰ <b>Azure portal</b><span>Search resources</span></div>
  <div class="body"><div class="crumb">Home › Storage accounts</div>
  <h1>${patternId === "storage-accounts" ? "Storage accounts" :
    patternId === "storage-overview" ? "stnorthwinddemo" :
      patternId === "networking-settings" ? "Networking settings" :
        patternId === "tags-side-panel" ? "Tags" : "Create a storage account"}</h1>
  ${patternId === "storage-accounts" ? `<div class="tools">＋ Create　 Refresh　 Manage view</div><table><tr><th>Name</th><th>Location</th><th>Resource group</th></tr><tr><td>stnorthwinddemo</td><td>East US 2</td><td>rg-storage-demo</td></tr><tr><td>stcontosologs</td><td>West Europe</td><td>rg-network-demo</td></tr></table>`
    : patternId === "storage-overview" ? `<div class="facts"><b>Essentials</b><p>Location　East US 2</p><p>Resource group　rg-storage-demo</p><p>Performance　Standard</p></div>`
      : patternId === "tags-side-panel" ? `<label>Environment</label><input value="demo"><b class="sample">Sample value</b>`
        : patternId === "networking-settings" ? `<label>Public network access</label><input value="Enabled from selected networks">`
          : `<div class="steps">Basics　Networking　Review</div><section><b>Project details</b><label>Subscription *</label><input value="Contoso Demo Subscription"><label>Resource group *</label><input value="rg-storage-demo"><span class="sample">Sample value</span></section><section><b>Instance details</b><label>Region *</label><input value="(US) East US 2"><label>Storage account name *</label><input class="${stateId === "invalid" ? "invalid" : ""}" value="st-Northwind"><span class="validation">${stateId === "invalid" ? "Use lowercase letters and numbers." : ""}</span></section>`}
  </div><div class="actions"><button>Previous</button><button class="primary">Next</button><button>Cancel</button></div></div>`;
const previewCss = `<style>
*{box-sizing:border-box}body{margin:0;padding:16px;background:#f3f4f6;color:#252525;font:12px/17px "Segoe UI",sans-serif}
.pick{width:100%;max-width:330px;margin:auto;padding:8px 10px;background:#fff;border:1px solid #e0e0e0}.sample{float:right;border:1px solid #bbb;padding:1px 4px;color:#545454;background:#fff}.control,input{display:flex;width:100%;justify-content:space-between;min-height:24px;margin-top:4px;border:1px solid #777;padding:2px 6px;background:#fff}.state-hover{background:#f0f0f0}.state-focus-visible{outline:2px solid #0067b8}.state-pressed{background:#dce3ec}.state-selected{background:#edf5ff;border-color:#0f6cbd}.state-disabled{background:#eee;color:#616161}.state-invalid{border-color:#bc2f32;color:#a4262c}.state-loading{border-style:dashed}.options{border:1px solid #ccc}.options div{padding:2px 6px}.options div:first-child{background:#e7f2fb}.options .create{color:#115ea3}
.portal{min-height:336px;background:#fff}.top{height:29px;display:flex;align-items:center;gap:8px;padding:3px 8px;background:#0766ae;color:#fff}.top span{margin-left:auto;background:#15598d;padding:1px 8px}.body{padding:8px 12px}.crumb{color:#454545}.portal h1{font-size:16px;line-height:24px;margin:3px 0 6px}.tools{padding:6px 0;color:#115ea3}.portal table{width:100%;border-collapse:collapse}.portal th,.portal td{padding:4px;border-bottom:1px solid #ddd;text-align:left}.facts p{padding:4px;border-bottom:1px solid #ddd}.steps{display:flex;gap:14px;border-bottom:1px solid #ddd;margin-bottom:6px}.portal section{position:relative;padding:6px 8px;border:1px solid transparent}.portal label{display:block;margin-top:3px;font-weight:600}.portal input{display:block;width:100%}.portal input.invalid{border-color:#a4262c}.validation{color:#a4262c}.actions{display:flex;gap:6px;padding:5px 10px;border-top:1px solid #ddd}.actions button{border:1px solid #888;background:#fff;padding:2px 8px}.actions .primary{background:#006cbe;color:#fff;border-color:#006cbe}
</style>`;
const editor = renderComponentPackEditor(host, fixture, {
  state,
  onDraftChat(text) {
    const composer = document.querySelector<HTMLTextAreaElement>("#composer");
    if (composer) {
      composer.value = text;
      composer.focus();
    }
  },
  onOpenReferences() {},
  onOpenBrowser() {},
  async onPreview() {},
  async onRetryPreview() {},
  async onClosePreview() {},
  async loadEvidence(evidenceId) {
    return readPng(evidenceId);
  },
  async loadArtifact(filePath) {
    const file = filePath.split("/").at(-1)!;
    return readPng(`rebuild-${file.replace(/^fixture-/u, "").replace(/-preview\.png$/u, "")}`);
  },
  mountIsolatedPreview(target, item) {
    const frame = document.createElement("iframe");
    frame.title = `Isolated Pack ${item.kind} preview`;
    frame.setAttribute("sandbox", "");
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">${previewCss}${
      item.kind === "component"
        ? componentMarkup(item.stateId)
        : patternMarkup(item.patternId ?? "create-storage-account", item.stateId)
    }`;
    frame.className = "component-pack-isolated-frame";
    target.replaceChildren(frame);
  },
});
void editor;
