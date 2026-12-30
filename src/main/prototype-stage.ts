import { prototypeStageScheme } from "../shared/prototype-stage.js";

interface SchemeRegistry {
  registerSchemesAsPrivileged(schemes: Array<{ scheme: string; privileges: {
    standard: boolean; secure: boolean; supportFetchAPI: boolean; corsEnabled: boolean;
  } }>): void;
}

interface StageProtocol {
  handle(scheme: string, handler: (request: { url: string; method: string }) => Promise<Response> | Response): void;
}

interface StageRequest {
  url: string;
  resourceType: string;
  referrer: string;
  frame?: { parent: unknown; url: string; frameTreeNodeId?: number; processId?: number; routingId?: number } | null;
}
interface StageNavigation {
  url: string;
  isMainFrame: boolean;
  frame: { parent: unknown; url: string; frameTreeNodeId?: number; processId?: number; routingId?: number } | null;
  initiator?: { parent: unknown; url: string; frameTreeNodeId?: number; processId?: number; routingId?: number } | null;
  preventDefault(): void;
}
interface StageContents {
  on(event: "will-frame-navigate", listener: (details: StageNavigation) => void): void;
  on(event: "did-frame-navigate", listener: (event: unknown, url: string, code: number, status: string,
    isMainFrame: boolean, processId: number, routingId: number) => void): void;
  on(event: "did-fail-load", listener: (event: unknown, code: number, description: string, url: string,
    isMainFrame: boolean, processId: number, routingId: number) => void): void;
  on(event: "will-navigate", listener: (event: { preventDefault(): void }, url: string) => void): void;
  mainFrame: { executeJavaScript(script: string): Promise<unknown> };
  session: {
    webRequest: {
      onBeforeRequest(filter: { urls: string[] }, listener: (
        details: StageRequest, callback: (result: { cancel: boolean }) => void,
      ) => void): void;
    };
  };
}

export function registerPrototypeStageScheme(protocol: SchemeRegistry): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: prototypeStageScheme,
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false },
  }]);
}

export function registerPrototypeStageProtocol(
  protocol: StageProtocol,
  lookup: (candidateId: string) => Promise<string | undefined>,
): void {
  protocol.handle(prototypeStageScheme, async (request) => {
    const candidateId = prototypeStageCandidateId(request.url);
    if (request.method !== "GET" || !candidateId) return new Response(null, { status: 404 });
    const html = await lookup(candidateId);
    return new Response(html ?? null, {
      status: html ? 200 : 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Permissions-Policy": "fullscreen=()",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'",
      },
    });
  });
}

export function prototypeStageCandidateId(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== `${prototypeStageScheme}:` || parsed.hostname !== "preview" ||
        parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return undefined;
    return /^\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/u.exec(parsed.pathname)?.[1];
  } catch {
    return undefined;
  }
}

export function restrictPrototypeStageNavigation(contents: StageContents): void {
  const stages = new Map<string, string>();
  const processStages = new Map<number, Set<string>>();
  const key = (frame: NonNullable<StageNavigation["frame"]>): string | undefined =>
    frame.frameTreeNodeId !== undefined ? `tree:${frame.frameTreeNodeId}` :
      frame.processId !== undefined && frame.routingId !== undefined ? `${frame.processId}:${frame.routingId}` : undefined;
  const remember = (frame: NonNullable<StageNavigation["frame"]>, candidate: string) => {
    const id = key(frame);
    if (id) stages.set(id, candidate);
  };
  const blocked = (candidate: string, restore = false) => {
    const script = `for (const frame of document.querySelectorAll("iframe")) { if (frame.getAttribute("src") === ${JSON.stringify(`${prototypeStageScheme}://preview/${candidate}`)}) { frame.dispatchEvent(new Event("prototype-stage-navigation-blocked")); ${restore ? 'if (!frame.hasAttribute("data-prototype-preserve")) frame.src = frame.src;' : ""} break; } }`;
    void contents.mainFrame.executeJavaScript(script).catch(() => undefined);
  };
  contents.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame, processId, routingId) => {
    const candidate = prototypeStageCandidateId(url);
    if (!isMainFrame && candidate) {
      stages.set(`${processId}:${routingId}`, candidate);
      const known = processStages.get(processId) ?? new Set<string>();
      known.add(candidate);
      processStages.set(processId, known);
    }
  });
  contents.on("did-fail-load", (_event, _code, _description, url, isMainFrame, processId, routingId) => {
    const known = processStages.get(processId);
    const candidate = stages.get(`${processId}:${routingId}`) ?? (known?.size === 1 ? known.values().next().value : undefined);
    if (isMainFrame || !candidate || prototypeStageCandidateId(url) || url === "about:blank") return;
    blocked(candidate, true);
  });
  contents.on("will-frame-navigate", (details) => {
    if (details.isMainFrame) return;
    const frame = details.frame;
    const candidate = prototypeStageCandidateId(details.url);
    const id = frame ? key(frame) : undefined;
    const prior = id ? stages.get(id) : undefined;
    const stageFrame = prior || (frame?.url.startsWith(`${prototypeStageScheme}:`) ? prototypeStageCandidateId(frame.url) : undefined) ||
      (details.initiator?.url.startsWith(`${prototypeStageScheme}:`) ? prototypeStageCandidateId(details.initiator.url) : undefined);
    if (!stageFrame && !details.url.startsWith(`${prototypeStageScheme}:`)) return;
    if (stageFrame && (details.initiator === frame || (prior && (candidate !== prior || details.url === frame?.url)))) {
      details.preventDefault();
      if (candidate !== stageFrame) blocked(stageFrame);
      return;
    }
    if (details.url.startsWith(`${prototypeStageScheme}:`)) {
      if (!candidate) details.preventDefault();
      else if (frame) remember(frame, candidate);
    } else if (details.url !== "about:blank" || stageFrame) {
      details.preventDefault();
      if (stageFrame) blocked(stageFrame);
    }
  });
  contents.session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
    const frame = details.frame;
    const id = frame ? key(frame) : undefined;
    const candidate = prototypeStageCandidateId(details.url);
    if (frame && candidate && details.resourceType === "subFrame") remember(frame, candidate);
    const isStage = Boolean(frame?.parent && ((id && stages.has(id)) || frame.url.startsWith(`${prototypeStageScheme}:`)));
    const isStageReferrer = details.referrer.startsWith(`${prototypeStageScheme}:`);
    const isStageUrl = details.url.startsWith(`${prototypeStageScheme}:`);
    callback({ cancel: (isStageUrl && (!candidate ||
      (isStage && details.resourceType !== "subFrame") ||
      (isStageReferrer && details.resourceType === "subFrame"))) ||
      ((isStage || isStageReferrer) && !isStageUrl && !details.url.startsWith("data:")) });
  });
}
