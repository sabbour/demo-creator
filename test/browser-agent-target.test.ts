import assert from "node:assert/strict";
import test from "node:test";
import {
  completeAgentBrowserTargetOpen,
  restoreReusedAgentBrowserTarget,
} from "../src/main/browser-agent-target.js";
import { BrowserSession } from "../src/main/browser-session.js";

test("browser open retries a cleanup-pending tab before reporting failure", async () => {
  const calls: string[] = [];
  const owner = {
    token: { kind: "pack", id: "pack-1", generation: 1 },
    assertCurrent: async () => {},
    open: async () => {
      calls.push("open");
      if (calls.filter((call) => call === "open").length === 1) {
        return { kind: "cleanup-pending" as const, browserId: "closing-browser" };
      }
      throw new Error("sentinel");
    },
  };
  const controller = {
    ownedControlTarget: () => null,
    listOwnedTabs: () => [],
    retryCleanup: async (_window: unknown, browserId: string) => {
      calls.push(`cleanup:${browserId}`);
      return { kind: "closed" as const };
    },
  };
  const session = new BrowserSession({
    controller: controller as never,
    window: {} as never,
    packOwners: {} as never,
    projectOwners: {} as never,
    isSharing: () => false,
  });
  session.resolveOwner = async () => owner as never;

  await assert.rejects(
    session.openTarget("https://iconcloud.design/icons/azure", owner.token as never, () => true),
    /sentinel/u,
  );
  assert.deepEqual(calls, ["open", "cleanup:closing-browser", "open"]);
});

test("a browser stays marked as opening until the agent open finishes, and its own cancel closes explicitly", async () => {
  const owner = {
    token: { kind: "pack", id: "pack-1", generation: 1 },
    assertCurrent: async () => {},
    open: async () => ({ kind: "ready" as const, browserId: "agent-browser" }),
  };
  const closes: Array<[string, boolean | undefined]> = [];
  let session!: BrowserSession;
  let openingDuringNavigate = false;
  const controller = {
    ownedControlTarget: () => null,
    listOwnedTabs: () => [],
    navigateReference: async (_window: unknown, browserId: string) => {
      openingDuringNavigate = session.isOpeningTarget(browserId);
      throw new Error("navigation failed");
    },
    close: async (_window: unknown, browserId: string, explicit?: boolean) => {
      closes.push([browserId, explicit]);
      return { kind: "closed" as const };
    },
  };
  session = new BrowserSession({
    controller: controller as never,
    window: {} as never,
    packOwners: {} as never,
    projectOwners: {} as never,
    isSharing: () => false,
  });
  session.resolveOwner = async () => owner as never;

  await assert.rejects(
    session.openTarget("https://iconcloud.design/", owner.token as never, () => true),
  );
  assert.equal(openingDuringNavigate, true);
  assert.equal(session.isOpeningTarget("agent-browser"), false);
  assert.deepEqual(closes, [["agent-browser", true]]);
});

test("a newly opened target can be discarded after CDP connection failure", async () => {
  const owner = {
    token: { kind: "pack", id: "pack-1", generation: 1 },
    assertCurrent: async () => {},
    open: async () => ({ kind: "ready" as const, browserId: "agent-browser" }),
  };
  const closes: Array<[string, boolean | undefined]> = [];
  const calls: string[] = [];
  const controller = {
    ownedControlTarget: (_window: unknown, browserId?: string) =>
      browserId ? { browserId, port: 54202 } : null,
    listOwnedTabs: () => [],
    navigateReference: async () => { calls.push("navigate"); },
    waitForAgentHandoff: async () => {},
    returnControlForAgent: async () => {},
    stateV3: async () => ({ kind: "ready" as const, controlState: "manual" as const, controlEpoch: 1 }),
    agentControlTarget: () => ({ browserId: "agent-browser", port: 54202 }),
    ownedControlTargetAddress: () => "https://iconcloud.design/",
    ownedControlTargetNavigationPending: () => false,
    close: async (_window: unknown, browserId: string, explicit?: boolean) => {
      closes.push([browserId, explicit]);
      return { kind: "closed" as const };
    },
  };
  const session = new BrowserSession({
    controller: controller as never,
    window: {} as never,
    packOwners: {} as never,
    projectOwners: {} as never,
    isSharing: () => false,
  });
  session.resolveOwner = async () => owner as never;

  const target = await session.openTarget(
    "https://iconcloud.design/",
    owner.token as never,
    () => true,
    undefined,
    async (target) => { calls.push(`observe:${target.browserId}`); },
  );
  await target.discard?.();

  assert.deepEqual(closes, [["agent-browser", true]]);
  assert.deepEqual(calls, ["observe:agent-browser", "navigate"]);
});

test("a reused target can be discarded after CDP connection failure", async () => {
  const owner = {
    token: { kind: "pack", id: "pack-1", generation: 1 },
    assertCurrent: async () => {},
    open: async () => assert.fail("The existing target should be reused."),
  };
  const closes: Array<[string, boolean | undefined]> = [];
  const controller = {
    ownedControlTarget: () => ({ browserId: "author-browser", port: 54202 }),
    ownedControlTargetAddress: () => "https://iconcloud.design/",
    listOwnedTabs: () => [],
    navigateReference: async () => {},
    waitForAgentHandoff: async () => {},
    returnControlForAgent: async () => {},
    stateV3: async () => ({ kind: "ready" as const, controlState: "manual" as const, controlEpoch: 1 }),
    agentControlTarget: () => ({ browserId: "author-browser", port: 54202 }),
    ownedControlTargetNavigationPending: () => false,
    close: async (_window: unknown, browserId: string, explicit?: boolean) => {
      closes.push([browserId, explicit]);
      return { kind: "closed" as const };
    },
  };
  const session = new BrowserSession({
    controller: controller as never,
    window: {} as never,
    packOwners: {} as never,
    projectOwners: {} as never,
    isSharing: () => false,
  });
  session.resolveOwner = async () => owner as never;

  const target = await session.openTarget(
    "https://iconcloud.design/icons",
    owner.token as never,
    () => true,
  );
  await target.discard?.();

  assert.equal(target.reused, true);
  assert.deepEqual(closes, [["author-browser", true]]);
});

test("native handoff ignores transient blank pages and runs returnControl only after settled origin approval", async () => {
  let address: string | null = "about:blank";
  const checked: string[] = [];
  const order: string[] = [];
  const target = await completeAgentBrowserTargetOpen(
    "https://approved.test/",
    () => true,
    {
      navigate: async () => {
        address = "about:blank";
        order.push("navigate");
      },
      wait: async () => {
        order.push("wait-start");
        await new Promise((resolve) => setTimeout(resolve, 15));
        address = "https://approved.test/icons";
        order.push("wait-settled");
      },
      returnControl: async () => {
        order.push("returnControl");
      },
      state: async () => { throw new Error("State should not be read."); },
      restoreManual: async () => {},
      cancel: async () => {
        order.push("cancel");
        address = "about:blank";
      },
      target: () => ({ browserId: "browser-1", port: 43210 }),
      currentAddress: () => address,
    },
    async (landed) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      checked.push(landed);
      order.push(`check:${landed}`);
    },
  );
  assert.equal(target.browserId, "browser-1");
  assert.ok(checked.length > 0);
  assert.equal(checked.every((value) => value === "https://approved.test/icons"), true);
  const settledIndex = order.indexOf("wait-settled");
  const returnIndex = order.indexOf("returnControl");
  const postSettleCheckIndex = order.lastIndexOf("check:https://approved.test/icons");
  assert.notEqual(settledIndex, -1);
  assert.notEqual(returnIndex, -1);
  assert.ok(settledIndex < postSettleCheckIndex);
  assert.ok(postSettleCheckIndex < returnIndex);
});

test("redirect to denied settled origin rejects without returnControl and restores reused tab via navigation", async () => {
  const priorAddress = "https://approved.test/start?tab=1";
  let address = priorAddress;
  const checked: string[] = [];
  const order: string[] = [];
  const navigatedTo: string[] = [];
  let historyBackCalls = 0;
  let closed = false;
  let attached = true;

  const restore = () => restoreReusedAgentBrowserTarget({
    priorAddress,
    currentAddress: () => address,
    navigate: async (value) => {
      navigatedTo.push(value);
      address = value;
      order.push(`restore-navigate:${value}`);
    },
    waitSettled: async () => {
      order.push("restore-wait");
    },
    restoreManual: async () => {
      order.push("restore-manual");
    },
    closeTarget: async () => {
      closed = true;
      attached = false;
      order.push("close-target");
    },
  });

  await assert.rejects(
    completeAgentBrowserTargetOpen(
      "https://approved.test/target",
      () => true,
      {
        navigate: async (value) => {
          navigatedTo.push(value);
          address = value;
          order.push("navigate");
        },
        wait: async () => {
          order.push("wait");
          address = "https://redirected.test/login";
          await new Promise((resolve) => setTimeout(resolve, 30));
        },
        returnControl: async () => { order.push("returnControl"); },
        state: async () => { throw new Error("State should not be read."); },
        restoreManual: async () => { order.push("restoreManual"); },
        cancel: async () => {
          order.push("cancel");
          await restore();
        },
        target: () => ({ browserId: "browser-reused", port: 43210, reused: true }),
        currentAddress: () => address,
      },
      async (landed) => {
        checked.push(landed);
        if (landed.includes("redirected.test")) {
          throw new Error("The user did not approve the redirected origin.");
        }
      },
    ),
    /did not approve the redirected origin/u,
  );

  assert.deepEqual(checked, [
    "https://redirected.test/login",
  ]);
  assert.equal(order.includes("returnControl"), false);
  assert.equal(historyBackCalls, 0);
  assert.deepEqual(navigatedTo, [
    "https://approved.test/target",
    priorAddress,
  ]);
  assert.equal(address, priorAddress);
  assert.equal(closed, false);
  assert.equal(attached, true);
  assert.deepEqual(order, [
    "navigate",
    "wait",
    "cancel",
    `restore-navigate:${priorAddress}`,
    "restore-wait",
    "restore-manual",
  ]);
});

test("reused blank tab is restored to about:blank without history", async () => {
  // Direct about:blank navigation path.
  {
    let address = "about:blank";
    let closed = false;
    let restoredManual = false;
    const navigatedTo: string[] = [];

    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/target",
        () => true,
        {
          navigate: async (value) => {
            navigatedTo.push(value);
            address = value;
          },
          wait: async () => {
            address = "https://denied.test/auth";
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
          returnControl: async () => {
            throw new Error("returnControl must not run");
          },
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: () => restoreReusedAgentBrowserTarget({
            priorAddress: "about:blank",
            currentAddress: () => address,
            navigate: async (value) => {
              navigatedTo.push(value);
              address = value;
            },
            waitSettled: async () => {},
            restoreManual: async () => { restoredManual = true; },
            closeTarget: async () => { closed = true; },
          }),
          target: () => ({ browserId: "browser-blank-1", port: 43210, reused: true }),
          currentAddress: () => address,
        },
        async (landed) => {
          if (landed.includes("denied.test")) {
            throw new Error("The user did not approve the redirected origin.");
          }
        },
      ),
      /did not approve the redirected origin/u,
    );

    assert.deepEqual(navigatedTo, ["https://approved.test/target", "about:blank"]);
    assert.equal(address, "about:blank");
    assert.equal(restoredManual, true);
    assert.equal(closed, false);
  }

  // Close-and-reopen blank tab path used by app.ts.
  {
    let address = "about:blank";
    let activeTab = "tab-1";
    const closedTabs: string[] = [];
    const openedTabs: Array<{ id: string; address: string }> = [];

    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/target",
        () => true,
        {
          navigate: async (value) => { address = value; },
          wait: async () => {
            address = "https://denied.test/auth";
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
          returnControl: async () => {
            throw new Error("returnControl must not run");
          },
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: () => restoreReusedAgentBrowserTarget({
            priorAddress: "about:blank",
            currentAddress: () => address,
            navigate: async () => { throw new Error("navigateReference rejects about:blank"); },
            waitSettled: async () => {},
            restoreBlank: async () => {
              closedTabs.push(activeTab);
              activeTab = "tab-2";
              address = "about:blank";
              openedTabs.push({ id: activeTab, address });
            },
            restoreManual: async () => {},
            closeTarget: async () => { closedTabs.push(activeTab); },
          }),
          target: () => ({ browserId: "browser-blank-2", port: 43210, reused: true }),
          currentAddress: () => address,
        },
        async (landed) => {
          if (landed.includes("denied.test")) {
            throw new Error("The user did not approve the redirected origin.");
          }
        },
      ),
      /did not approve the redirected origin/u,
    );

    assert.deepEqual(closedTabs, ["tab-1"]);
    assert.deepEqual(openedTabs, [{ id: "tab-2", address: "about:blank" }]);
    assert.equal(address, "about:blank");
  }
});

test("page settling on about:blank, empty, null, or non-HTTP(S) rejects before returnControl", async () => {
  for (const settledValue of ["about:blank", "", null, "chrome-error://chromewebdata/"] as const) {
    let address: string | null = settledValue;
    let returnedControl = false;
    let cancelled = false;
    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/",
        () => true,
        {
          navigate: async () => {},
          wait: async () => { address = settledValue; },
          returnControl: async () => { returnedControl = true; },
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: async () => { cancelled = true; },
          target: () => ({ browserId: "browser-settled-blank", port: 43210 }),
          currentAddress: () => address,
        },
        async () => {},
      ),
      /did not open an HTTP or HTTPS page/u,
    );
    assert.equal(returnedControl, false);
    assert.equal(cancelled, true);
  }
});

test("failed restore closes and detaches the target instead of leaving a denied page open", async () => {
  // Case 1: restore navigation throws.
  {
    let address = "https://approved.test/start";
    let closed = false;
    let attached = true;
    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/target",
        () => true,
        {
          navigate: async (value) => { address = value; },
          wait: async () => {
            address = "https://denied.test/auth";
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
          returnControl: async () => {
            throw new Error("returnControl must not run");
          },
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: () => restoreReusedAgentBrowserTarget({
            priorAddress: "https://approved.test/start",
            currentAddress: () => address,
            navigate: async () => { throw new Error("navigation failed"); },
            waitSettled: async () => {},
            restoreManual: async () => {},
            closeTarget: async () => {
              closed = true;
              attached = false;
            },
          }),
          target: () => ({ browserId: "browser-fail-1", port: 43210, reused: true }),
          currentAddress: () => address,
        },
        async (landed) => {
          if (landed.includes("denied.test")) {
            throw new Error("The user did not approve the redirected origin.");
          }
        },
      ),
      /did not approve the redirected origin/u,
    );
    assert.equal(closed, true);
    assert.equal(attached, false);
  }

  // Case 2: restore navigation lands on a different address instead of priorAddress.
  {
    let address = "https://approved.test/start";
    let closed = false;
    let attached = true;
    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/target",
        () => true,
        {
          navigate: async (value) => { address = value; },
          wait: async () => {
            address = "https://denied.test/auth";
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
          returnControl: async () => {},
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: () => restoreReusedAgentBrowserTarget({
            priorAddress: "https://approved.test/start",
            currentAddress: () => address,
            navigate: async () => { address = "https://still-denied.test/auth"; },
            waitSettled: async () => {},
            restoreManual: async () => {
              throw new Error("restoreManual must not run on wrong address");
            },
            closeTarget: async () => {
              closed = true;
              attached = false;
            },
          }),
          target: () => ({ browserId: "browser-fail-2", port: 43210, reused: true }),
          currentAddress: () => address,
        },
        async (landed) => {
          if (landed.includes("denied.test")) {
            throw new Error("The user did not approve the redirected origin.");
          }
        },
      ),
      /did not approve the redirected origin/u,
    );
    assert.equal(closed, true);
    assert.equal(attached, false);
  }

  // Case 3: blank restore throws.
  {
    let address = "about:blank";
    let closed = false;
    let attached = true;
    await assert.rejects(
      completeAgentBrowserTargetOpen(
        "https://approved.test/target",
        () => true,
        {
          navigate: async (value) => { address = value; },
          wait: async () => {
            address = "https://denied.test/auth";
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
          returnControl: async () => {},
          state: async () => { throw new Error("State should not be read."); },
          restoreManual: async () => {},
          cancel: () => restoreReusedAgentBrowserTarget({
            priorAddress: "about:blank",
            currentAddress: () => address,
            navigate: async () => {},
            waitSettled: async () => {},
            restoreBlank: async () => { throw new Error("reopen failed"); },
            restoreManual: async () => {},
            closeTarget: async () => {
              closed = true;
              attached = false;
            },
          }),
          target: () => ({ browserId: "browser-fail-3", port: 43210, reused: true }),
          currentAddress: () => address,
        },
        async (landed) => {
          if (landed.includes("denied.test")) {
            throw new Error("The user did not approve the redirected origin.");
          }
        },
      ),
      /did not approve the redirected origin/u,
    );
    assert.equal(closed, true);
    assert.equal(attached, false);
  }
});

test("navigation away from approved page during returnControl rejects and cancels target", async () => {
  let address = "https://approved.test/";
  let cancelled = false;
  await assert.rejects(
    completeAgentBrowserTargetOpen(
      "https://approved.test/",
      () => true,
      {
        navigate: async (value) => { address = value; },
        wait: async () => {},
        returnControl: async () => {
          address = "about:blank";
        },
        state: async () => { throw new Error("State should not be read."); },
        restoreManual: async () => {},
        cancel: async () => { cancelled = true; },
        target: () => ({ browserId: "browser-late-blank", port: 43210 }),
        currentAddress: () => address,
      },
      async () => {},
    ),
    /did not open an HTTP or HTTPS page/u,
  );
  assert.equal(cancelled, true);
});

test("a sign-in redirect that moves the page during handoff settles again, checks the new origin, and hands off", async () => {
  const { leftApprovedSiteErrorName } = await import("../src/main/browser-agent-target.js");
  let address = "https://portal.example.test/";
  let handoffs = 0;
  const checked: string[] = [];
  const target = await completeAgentBrowserTargetOpen(
    "https://portal.example.test/",
    () => true,
    {
      navigate: async () => {},
      wait: async () => {},
      returnControl: async () => {
        handoffs++;
        if (handoffs === 1) {
          address = "https://regional.portal.example.test/home";
          throw Object.assign(new Error("The browser left the approved site before sharing."),
            { name: leftApprovedSiteErrorName });
        }
      },
      state: async () => { throw new Error("State should not be read."); },
      restoreManual: async () => {},
      cancel: async () => { throw new Error("A successful retry does not cancel."); },
      target: () => ({ browserId: "browser-sso", port: 43210 }),
      currentAddress: () => address,
    },
    async (landed) => { checked.push(landed); },
  );
  assert.equal(target.browserId, "browser-sso");
  assert.equal(handoffs, 2);
  assert.deepEqual([...new Set(checked)],
    ["https://portal.example.test/", "https://regional.portal.example.test/home"]);
});

test("a denied origin after a moved handoff still rejects and cancels", async () => {
  const { leftApprovedSiteErrorName } = await import("../src/main/browser-agent-target.js");
  let address = "https://approved.test/";
  let cancelled = false;
  await assert.rejects(completeAgentBrowserTargetOpen("https://approved.test/", () => true, {
    navigate: async () => {},
    wait: async () => {},
    returnControl: async () => {
      address = "https://other.test/";
      throw Object.assign(new Error("The browser left the approved site before sharing."),
        { name: leftApprovedSiteErrorName });
    },
    state: async () => { throw new Error("State should not be read."); },
    restoreManual: async () => {},
    cancel: async () => { cancelled = true; },
    target: () => null,
    currentAddress: () => address,
  }, async (landed) => {
    if (landed !== "https://approved.test/") throw new Error(`The user did not approve access to ${landed}`);
  }), /did not approve access to https:\/\/other\.test/u);
  assert.equal(cancelled, true);
});

test("a handoff timeout on a slow page retries once, then rejects and cancels", async () => {
  const { handoffTimedOutErrorName } = await import("../src/main/browser-agent-target.js");
  const timeout = () => Object.assign(new Error("The page kept loading."),
    { name: handoffTimedOutErrorName });
  let handoffs = 0;
  const target = await completeAgentBrowserTargetOpen("https://slow.test/", () => true, {
    navigate: async () => {},
    wait: async () => {},
    returnControl: async () => {
      if (++handoffs === 1) throw timeout();
    },
    state: async () => { throw new Error("State should not be read."); },
    restoreManual: async () => {},
    cancel: async () => { throw new Error("A successful retry does not cancel."); },
    target: () => ({ browserId: "browser-slow", port: 43210 }),
  });
  assert.equal(target.browserId, "browser-slow");
  assert.equal(handoffs, 2);

  let attempts = 0;
  let cancelled = false;
  await assert.rejects(completeAgentBrowserTargetOpen("https://slow.test/", () => true, {
    navigate: async () => {},
    wait: async () => {},
    returnControl: async () => {
      attempts++;
      throw timeout();
    },
    state: async () => { throw new Error("State should not be read."); },
    restoreManual: async () => {},
    cancel: async () => { cancelled = true; },
    target: () => null,
  }), /kept loading/u);
  assert.equal(attempts, 2);
  assert.equal(cancelled, true);
});

test("settling on an approved page after passing through an unapproved redirect checks only the settled origin before returnControl", async () => {
  let address = "about:blank";
  const checked: string[] = [];
  const handedOffOrigins: Array<string | undefined> = [];
  const order: string[] = [];

  const target = await completeAgentBrowserTargetOpen(
    "https://iconcloud.design/browse",
    () => true,
    {
      navigate: async (value) => {
        address = value;
        order.push("navigate");
      },
      wait: async () => {
        order.push("wait-start");
        address = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc";
        await new Promise((resolve) => setTimeout(resolve, 25));
        address = "https://www.iconcloud.design/browse";
        order.push("wait-settled");
      },
      returnControl: async (approvedOrigin) => {
        handedOffOrigins.push(approvedOrigin);
        order.push("returnControl");
      },
      state: async () => { throw new Error("State should not be read."); },
      restoreManual: async () => {},
      cancel: async () => { order.push("cancel"); },
      target: () => ({ browserId: "browser-bounce", port: 43210 }),
      currentAddress: () => address,
    },
    async (landed) => {
      checked.push(landed);
      order.push(`check:${landed}`);
    },
  );

  assert.equal(target.browserId, "browser-bounce");
  assert.deepEqual(checked, ["https://www.iconcloud.design/browse"]);
  assert.deepEqual(handedOffOrigins, ["https://www.iconcloud.design"]);
  assert.deepEqual(order, [
    "navigate",
    "wait-start",
    "wait-settled",
    "check:https://www.iconcloud.design/browse",
    "returnControl",
  ]);
});

test("quiet period resets when a loaded unapproved page redirects back to the approved page", async () => {
  let address = "https://iconcloud.design/start";
  const checked: string[] = [];
  const handedOffOrigins: Array<string | undefined> = [];
  let waitCalls = 0;

  const target = await completeAgentBrowserTargetOpen(
    "https://iconcloud.design/browse",
    () => true,
    {
      navigate: async () => {
        address = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
      },
      wait: async () => {
        waitCalls += 1;
        if (waitCalls === 1) {
          // Middle sign-in page finishes loading, then redirects back within the 1500 ms quiet period.
          setTimeout(() => {
            address = "https://iconcloud.design/browse";
          }, 150);
        }
      },
      returnControl: async (approvedOrigin) => {
        handedOffOrigins.push(approvedOrigin);
      },
      state: async () => { throw new Error("State should not be read."); },
      restoreManual: async () => {},
      cancel: async () => {
        throw new Error("cancel must not run");
      },
      target: () => ({ browserId: "browser-quiet-bounce", port: 43210 }),
      currentAddress: () => address,
    },
    async (landed) => {
      checked.push(landed);
    },
  );

  assert.equal(target.browserId, "browser-quiet-bounce");
  assert.equal(waitCalls, 2);
  assert.deepEqual(checked, ["https://iconcloud.design/browse"]);
  assert.deepEqual(handedOffOrigins, ["https://iconcloud.design"]);
});

test("quiet period does not end while the sign-in page posts back to the site", async () => {
  let address = "about:blank";
  let pending = false;
  const checked: string[] = [];
  const handedOffOrigins: Array<string | undefined> = [];

  const target = await completeAgentBrowserTargetOpen(
    "https://iconcloud.design/",
    () => true,
    {
      navigate: async () => {
        address = "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize";
      },
      wait: async () => {
        if (!pending && address.startsWith("https://login.")) {
          // Measured in the app: the sign-in address stays for 1536 ms while the
          // site's sign-in callback is pending.
          pending = true;
          setTimeout(() => {
            address = "https://iconcloud.design/";
            pending = false;
          }, 1700);
          return;
        }
        while (pending) await new Promise((resolve) => setTimeout(resolve, 10));
      },
      returnControl: async (approvedOrigin) => {
        handedOffOrigins.push(approvedOrigin);
      },
      state: async () => { throw new Error("State should not be read."); },
      restoreManual: async () => {},
      cancel: async () => {
        throw new Error("cancel must not run");
      },
      target: () => ({ browserId: "browser-sign-in-post", port: 43210 }),
      currentAddress: () => address,
      navigationPending: () => pending,
    },
    async (landed) => {
      checked.push(landed);
    },
  );

  assert.equal(target.browserId, "browser-sign-in-post");
  assert.deepEqual(checked, ["https://iconcloud.design/"]);
  assert.deepEqual(handedOffOrigins, ["https://iconcloud.design"]);
});

