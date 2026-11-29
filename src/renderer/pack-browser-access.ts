import type { PackChatExecutionMode } from "../shared/pack-chat.js";

export type PackSlashCommand =
  | { command: "allow-all"; action: "on" | "off" | "toggle" }
  | { command: "mode"; mode: PackChatExecutionMode };

export interface PackSlashCommandSuggestion {
  id: string;
  command: string;
  description: string;
  insertValue: string;
  executeImmediately?: boolean;
}

export function parsePackSlashCommand(value: string): PackSlashCommand | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/")) return null;
  const normalized = trimmed.replace(/\s+/gu, " ").toLowerCase();
  if (normalized === "/allow-all") return { command: "allow-all", action: "toggle" };
  if (normalized === "/allow-all on") return { command: "allow-all", action: "on" };
  if (normalized === "/allow-all off") return { command: "allow-all", action: "off" };
  if (normalized === "/interactive") return { command: "mode", mode: "interactive" };
  if (normalized === "/plan") return { command: "mode", mode: "plan" };
  if (normalized === "/autopilot") return { command: "mode", mode: "autopilot" };
  return null;
}

export function getPackSlashCommandSuggestions(
  value: string,
  allSitesEnabled: boolean,
  includePackModes = true,
): PackSlashCommandSuggestion[] {
  if (!value.startsWith("/") || value.includes("\n")) return [];
  const normalized = value.replace(/\s+/gu, " ").toLowerCase();
  const allowAllChoices: PackSlashCommandSuggestion[] = allSitesEnabled
    ? [
        {
          id: "pack-cmd-allow-all-off",
          command: "/allow-all off",
          description: "Ask before running tool approvals and Pack browser site access",
          insertValue: "/allow-all off",
        },
        {
          id: "pack-cmd-allow-all-on",
          command: "/allow-all on",
          description: "Allow all tool approvals and Pack websites until turned off (uses signed-in sessions)",
          insertValue: "/allow-all on",
        },
      ]
    : [
        {
          id: "pack-cmd-allow-all-on",
          command: "/allow-all on",
          description: "Allow all tool approvals and Pack websites until turned off (uses signed-in sessions)",
          insertValue: "/allow-all on",
        },
        {
          id: "pack-cmd-allow-all-off",
          command: "/allow-all off",
          description: "Ask before running tool approvals and Pack browser site access",
          insertValue: "/allow-all off",
        },
      ];
  const modeChoices: PackSlashCommandSuggestion[] = includePackModes
    ? [
        {
          id: "pack-cmd-interactive",
          command: "/interactive",
          description: "Step-by-step collaboration",
          insertValue: "/interactive",
        },
        {
          id: "pack-cmd-plan",
          command: "/plan",
          description: "Plan first, execute when ready",
          insertValue: "/plan",
        },
        {
          id: "pack-cmd-autopilot",
          command: "/autopilot",
          description: "End-to-end execution without interruption",
          insertValue: "/autopilot",
        },
      ]
    : [];
  const all: PackSlashCommandSuggestion[] = [...allowAllChoices, ...modeChoices];
  if (normalized === "/") return all;
  return all.filter((entry) =>
    entry.command.startsWith(normalized) ||
    (normalized === "/allow-all" && entry.command.startsWith("/allow-all ")));
}
