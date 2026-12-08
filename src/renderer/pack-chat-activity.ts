import React, { type ReactElement } from "react";
import { Button, ProgressBar, Spinner } from "@fluentui/react-components";
import {
  CheckmarkRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  DismissRegular,
  WarningRegular,
  QuestionRegular,
  ShieldRegular,
} from "@fluentui/react-icons";
import {
  summarizePackChatActivity,
  type PackChatActivityToolItem,
  type PackChatActivityViewState,
} from "../shared/pack-chat-activity.js";

const h = React.createElement;

function statusIcon(status: PackChatActivityToolItem["status"] | PackChatActivityViewState["status"]): ReactElement {
  if (status === "running") {
    return h(Spinner, { size: "extra-tiny", "aria-hidden": true });
  }
  if (status === "complete") {
    return h(CheckmarkRegular, { className: "pack-chat-activity-icon pack-chat-activity-icon-complete", "aria-hidden": true });
  }
  if (status === "stopped") {
    return h(WarningRegular, { className: "pack-chat-activity-icon pack-chat-activity-icon-stopped", "aria-hidden": true });
  }
  if (status === "unknown") {
    return h(QuestionRegular, { className: "pack-chat-activity-icon pack-chat-activity-icon-unknown", "aria-hidden": true });
  }
  return h(DismissRegular, { className: "pack-chat-activity-icon pack-chat-activity-icon-failed", "aria-hidden": true });
}

export function PackChatActivity({ state }: { state: PackChatActivityViewState }): ReactElement {
  const [expandedOverride, setExpandedOverride] = React.useState<boolean | null>(null);
  const hasDetails = Boolean(state.intent) || Boolean(state.skills?.length) || state.tools.length > 0;
  const expanded = hasDetails && (expandedOverride ?? state.status === "running");
  const regionId = React.useId();
  const summary = summarizePackChatActivity(state);

  return h(
    "div",
    {
      className: `pack-chat-activity pack-chat-activity-${state.status}`,
      "data-request-id": state.requestId,
    },
    h(
      "div",
      { className: "pack-chat-activity-header" },
      hasDetails
        ? h(
            Button,
            {
              type: "button",
              appearance: "transparent",
              size: "small",
              className: "pack-chat-activity-toggle",
              "aria-expanded": expanded,
              "aria-controls": regionId,
              onClick: () => setExpandedOverride(!expanded),
            },
            statusIcon(state.status),
            h(
              "span",
              {
                className: "pack-chat-activity-summary",
                role: "status",
                "aria-live": "polite",
                "aria-atomic": true,
              },
              summary,
            ),
            expanded
              ? h(ChevronDownRegular, { className: "pack-chat-activity-chevron", "aria-hidden": true })
              : h(ChevronRightRegular, { className: "pack-chat-activity-chevron", "aria-hidden": true }),
          )
        : h(
            "div",
            { className: "pack-chat-activity-static" },
            statusIcon(state.status),
            h(
              "span",
              {
                className: "pack-chat-activity-summary",
                role: "status",
                "aria-live": "polite",
                "aria-atomic": true,
              },
              summary,
            ),
          ),
    ),
    expanded
      ? h(
          "div",
          {
            id: regionId,
            className: "pack-chat-activity-details",
            role: "region",
            "aria-label": "Chat activity",
          },
          state.intent && state.intent !== summary
            ? h("div", { className: "pack-chat-activity-intent" }, state.intent)
            : null,
          state.nextStep
            ? h("div", { className: "pack-chat-activity-next" }, `Next step: ${state.nextStep}`)
            : null,
          state.skills?.length
            ? h(
                "div",
                { className: "pack-chat-activity-skills" },
                `Active skills: ${state.skills.join(", ")}`,
              )
            : null,
          state.tools.length > 0
            ? h(
                "ul",
                { className: "pack-chat-activity-tools" },
                state.tools.map((tool) =>
                  h(
                    "li",
                    {
                      key: tool.toolCallId,
                      className: `pack-chat-activity-tool pack-chat-activity-tool-${tool.status}`,
                      "data-tool-call-id": tool.toolCallId,
                      ...(tool.failureReason ? { title: tool.failureReason } : {}),
                    },
                    statusIcon(tool.status),
                    h(
                      "span",
                      { className: "pack-chat-activity-tool-heading" },
                      h("span", { className: "pack-chat-activity-tool-label" }, tool.label),
                      tool.executionContext === "sandbox"
                        ? h(
                            "span",
                            { className: "pack-chat-activity-tool-context" },
                            h(ShieldRegular, { className: "pack-chat-activity-sandbox-icon", "aria-hidden": true }),
                            "Sandbox",
                          )
                        : null,
                    ),
                    tool.status === "unknown"
                      ? h("span", { className: "pack-chat-activity-tool-outcome" }, "Result unavailable")
                      : null,
                    tool.progressMessage
                      ? h(
                          "div",
                          { className: "pack-chat-activity-tool-progress" },
                          tool.status === "running" && tool.progressCompleted !== undefined
                            ? h(ProgressBar, {
                                ...(tool.progressTotal !== undefined
                                  ? { value: tool.progressCompleted / tool.progressTotal }
                                  : {}),
                                "aria-label": `${tool.label} progress`,
                              })
                            : null,
                          h("span", {}, tool.progressMessage),
                          tool.status === "running" && tool.progressTotal !== undefined
                            ? h(
                                "span",
                                {
                                  className: "pack-chat-activity-tool-percent",
                                  "aria-hidden": true,
                                },
                                `${Math.min(100, Math.floor(
                                  tool.progressCompleted! * 100 / tool.progressTotal,
                                ))}%`,
                              )
                            : null,
                        )
                      : null,
                    tool.status === "failed" && tool.failureReason
                      ? h("span", { className: "pack-chat-activity-tool-reason" }, tool.failureReason)
                      : null,
                  ),
                ),
              )
            : null,
        )
      : null,
  );
}
