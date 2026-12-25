/** The programs HERO can be ordered from, and what to paste in each. Both looks of the page read them here. */
import {
  MCP_ENDPOINT_URL,
  buildClaudeCodeCommand,
  buildClaudeDesktopConfigJson,
  buildCursorMcpConfigJson,
} from "@/lib/mcp/creator-prompt-pack";

const MCP_URL = MCP_ENDPOINT_URL;

/** Where Claude keeps its connectors. The way in, checked on Claude's help page on 23 Dec 2026. */
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";

export type ClientId = "claude-cowork" | "claude-desktop-json" | "cursor" | "claude-code" | "codex" | "openclaw" | "hermes" | "other-mcp";
export type ClientGroup = "login" | "token";

export type ClientDef = {
  id: ClientId;
  label: string;
  group: ClientGroup;
  blurb: string;
  needsToken: boolean;
  steps: string[];
  code?: (token: string) => string;
};

export const CLIENTS: ClientDef[] = [
  {
    id: "claude-cowork",
    label: "Claude (cowork / Desktop / Web)",
    group: "login",
    blurb: "ง่ายสุด — เชื่อมผ่าน Login ไม่ต้องสร้าง/ก๊อป token",
    needsToken: false,
    steps: [
      `เปิดหน้า Connectors ของ Claude (${CLAUDE_CONNECTORS_URL}) กด + Add แล้วเลือก Add custom connector`,
      `วาง Endpoint URL ด้านบน (${MCP_URL}) กด Continue แล้วกด Add`,
      "Login ด้วยบัญชี HERO AI (OAuth) — เสร็จ",
    ],
  },
  {
    id: "claude-code",
    label: "Claude Code (CLI)",
    group: "token",
    blurb: "สั่งจาก terminal — คำสั่งเดียวจบ",
    needsToken: true,
    steps: ["รันคำสั่งนี้ใน terminal (วาง token ของคุณแทน)"],
    code: (t) => buildClaudeCodeCommand(t),
  },
  {
    id: "cursor",
    label: "Cursor (.cursor/mcp.json)",
    group: "token",
    blurb: "1-Click Copy สำหรับ Cursor MCP config",
    needsToken: true,
    steps: ["วาง JSON นี้ใน .cursor/mcp.json หรือ Cursor Settings → MCP"],
    code: (t) => buildCursorMcpConfigJson(t),
  },
  {
    id: "claude-desktop-json",
    label: "Claude Desktop (JSON)",
    group: "token",
    blurb: "ตั้งค่าผ่านไฟล์ claude_desktop_config.json ด้วย Token",
    needsToken: true,
    steps: ["วาง JSON นี้ใน claude_desktop_config.json แล้วรีสตาร์ทแอป Claude"],
    code: (t) => buildClaudeDesktopConfigJson(t),
  },
  {
    id: "codex",
    label: "Codex (CLI)",
    group: "token",
    blurb: "OpenAI Codex — token อ่านจาก environment variable",
    needsToken: true,
    steps: ["เพิ่ม server แล้วตั้ง env var ให้ token"],
    code: (t) => `codex mcp add heroai --url ${MCP_URL} \\
  --bearer-token-env-var HEROAI_TOKEN
export HEROAI_TOKEN="${t}"`,
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    group: "token",
    blurb: "Agent อัตโนมัติ — เพิ่มผ่าน CLI คำสั่งเดียว",
    needsToken: true,
    steps: ["รันคำสั่งนี้ (วาง token ของคุณแทน)"],
    code: (t) => `openclaw mcp add heroai --url ${MCP_URL} \\
  --transport streamable-http --header "Authorization: Bearer ${t}"`,
  },
  {
    id: "hermes",
    label: "Hermes Agent",
    group: "token",
    blurb: "Nous Research — เพิ่มในไฟล์ config",
    needsToken: true,
    steps: ["แก้ไฟล์ ~/.hermes/config.yaml เพิ่มบล็อกนี้ แล้วรีสตาร์ท Hermes"],
    code: (t) => `# ~/.hermes/config.yaml
mcp_servers:
  heroai:
    url: "${MCP_URL}"
    headers:
      Authorization: "Bearer ${t}"`,
  },
  {
    id: "other-mcp",
    label: "AI อื่นที่รองรับ MCP",
    group: "token",
    blurb: "Grok, Dot, Muse AI หรือ agent ไหนก็ได้ที่คุยผ่าน MCP (streamable HTTP)",
    needsToken: true,
    steps: [
      "เพิ่ม MCP server แบบ streamable HTTP โดยใช้ Endpoint ด้านบน",
      "ใส่ header Authorization: Bearer <token> ของคุณ (ดูวิธีตั้งค่าเฉพาะใน docs ของ AI ตัวนั้น)",
    ],
    code: (t) => `Endpoint: ${MCP_URL}
Transport: streamable HTTP
Header: Authorization: Bearer ${t}`,
  },
];
