import React, { type ReactElement } from "react";
import { ShieldCheckmarkRegular, ShieldErrorRegular, ShieldRegular } from "@fluentui/react-icons";
import {
  packChatToolStatusAccessibleText,
  packChatToolStatusTooltip,
  type PackChatToolStatusV1,
} from "../shared/pack-chat-tool-status.js";

const h = React.createElement;

export function PackChatToolStatusIndicator({
  status,
}: {
  status: PackChatToolStatusV1["status"];
}): ReactElement {
  const label = packChatToolStatusAccessibleText(status);
  const tooltip = packChatToolStatusTooltip(status);
  const icon = status === "running"
    ? ShieldCheckmarkRegular
    : status === "unavailable"
      ? ShieldErrorRegular
      : ShieldRegular;
  return h(
    "span",
    {
      className: `pack-chat-tool-status pack-chat-tool-status-${status}`,
      role: "status",
      "aria-live": "polite",
      "aria-atomic": true,
      "aria-label": label,
      title: tooltip,
      tabIndex: 0,
    },
    h(icon, { "aria-hidden": true }),
  );
}
