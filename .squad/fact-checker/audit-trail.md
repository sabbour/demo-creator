# Fact Checker Audit Trail

> Append-only evidence log. Entries are succinct — verdict + citation, never raw source material.

<!-- Fact Checker appends findings below -->
2026-11-23 21:40 PST — Read-only in-memory Copilot SDK model probe. Tested 17 pack-intake tools and a minimal prompt for claude-opus-5.5, claude-sonnet-5.5, gpt-6.1-sol, gemini-4-argon. OLD: Opus/Sonnet compiled grammar too large (400); GPT format "uri" unsupported strict schema (400); Gemini SDK JSON parse failed on natural text "Hello! Ple...". NEW: Opus/Sonnet/GPT PASS; Gemini SDK JSON parse failed on natural text "Hello! Ple...". CopilotClient stopped cleanly.