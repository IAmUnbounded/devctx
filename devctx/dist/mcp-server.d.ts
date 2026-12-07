#!/usr/bin/env node
/**
 * DevContext MCP Server
 *
 * Lets any MCP-capable agent (Claude Code, Codex, Gemini CLI, Cursor,
 * Windsurf, Copilot, ...) read and write the same shared context, and hand
 * work to one another. The calling agent is identified from the MCP
 * handshake (clientInfo.name), so entries are attributed automatically.
 *
 * Usage:
 *   devctx-mcp                    # stdio transport, run from inside the repo
 */
export {};
