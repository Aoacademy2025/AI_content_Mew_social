/** The answer of `GET /api/mcp-connection`. */
export type McpConnection = {
  /** The last order from Claude that succeeded, if there was one lately. */
  claudeLastOrderAt: string | null;
  lastClip: { projectId: string; title: string; picture: string | null; madeAt: string } | null;
};
