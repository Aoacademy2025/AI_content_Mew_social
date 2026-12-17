import type { DocEntry, DocMeta } from "./types";
import * as gettingStarted from "./getting-started";
import * as brandKit from "./brand-kit";
import * as heroScript from "./hero-script";
import * as styleCommunity from "./style-community";
import * as aiTemplates from "./ai-templates";
import * as createVideo from "./create-video";
import * as subtitles from "./subtitles";
import * as avatar from "./avatar";
import * as mcpAgent from "./mcp-agent";
import * as minutesCredits from "./minutes-credits";
import * as setupApiKeys from "./setup-api-keys";
import * as troubleshooting from "./troubleshooting";

// เพิ่มหัวข้อใหม่ = import ที่นี่ แล้วใส่ใน modules[]
const modules = [
  gettingStarted,
  brandKit,
  heroScript,
  styleCommunity,
  aiTemplates,
  createVideo,
  subtitles,
  avatar,
  mcpAgent,
  minutesCredits,
  setupApiKeys,
  troubleshooting,
];

export const docs: DocEntry[] = modules
  .map((m) => ({ meta: m.meta as DocMeta, Component: m.default }))
  .sort((a, b) => a.meta.order - b.meta.order);

export function getDoc(slug: string): DocEntry | undefined {
  return docs.find((d) => d.meta.slug === slug);
}

export interface DocCategory { name: string; items: DocMeta[]; }

export const docsByCategory: DocCategory[] = (() => {
  const order: string[] = [];
  const map = new Map<string, DocMeta[]>();
  for (const d of docs) {
    if (!map.has(d.meta.category)) { map.set(d.meta.category, []); order.push(d.meta.category); }
    map.get(d.meta.category)!.push(d.meta);
  }
  return order.map((name) => ({ name, items: map.get(name)! }));
})();

export const searchIndex: DocMeta[] = docs.map((d) => d.meta);
