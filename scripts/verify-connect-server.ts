/**
 * The one question the page `/mcp` of the new look asks beyond the old page: is Claude connected, and what was the last
 * clip ordered in a chat. The real route on a throwaway database, no network.
 * Run: node --conditions=react-server --import tsx scripts/verify-connect-server.ts
 */
import assert from "node:assert/strict";
import { DAY_MS, startCreatePageHarness } from "./create-page-harness";
import type { McpConnection } from "../src/lib/mcp/connection";

const CLAUDE = "Claude-User";
const NOTHING: McpConnection = { claudeLastOrderAt: null, lastClip: null };

async function main() {
  const harness = await startCreatePageHarness("connect-server");
  const { prisma, state, makeAccount } = harness;
  try {
    const { GET } = await import("../src/app/api/mcp-connection/route");
    const { recordToolCall } = await import("../src/lib/mcp/audit");
    const ask = async (user: { id: string } | null) => {
      state.actingUserId = user?.id ?? null;
      const response = await GET();
      return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() as McpConnection & { error?: string } };
    };
    const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
    const order = (userId: string | null, more: { days?: number; status?: string; userAgent?: string | null } = {}) =>
      prisma.toolCallAudit.create({
        data: {
          userId, toolName: "create_video_job", status: more.status ?? "ok", userAgent: more.userAgent === undefined ? CLAUDE : more.userAgent,
          createdAt: ago(more.days ?? 0), requestJson: '{"script":"secret words"}', ipAddress: "192.0.2.1",
        },
      });
    const clip = async (userId: string, title: string, more: { days?: number; draft?: object; status?: "COMPLETED" | "FAILED"; projectOf?: string } = {}) => {
      const project = await prisma.editorProject.create({
        data: { userId: more.projectOf ?? userId, title, draftJson: JSON.stringify(more.draft ?? { createdVia: "mcp", templateId: "news-fast" }) },
      });
      await prisma.video.create({
        data: {
          userId, projectId: project.id, avatarModel: "none", voiceModel: "gemini", sceneCount: 1, status: more.status ?? "COMPLETED",
          thumbnail: `/renders/${project.id}.jpg`, videoUrl: "/renders/private.mp4", script: "secret words", createdAt: ago(more.days ?? 0),
        },
      });
      return project.id;
    };

    // Who may ask
    assert.deepEqual([(await ask(null)).status, (await ask(null)).body], [401, { error: "Unauthorized" }]);
    const suspended = await makeAccount("paid", { user: { suspended: true } });
    assert.equal((await ask(suspended)).status, 403);
    const person = await makeAccount("paid");
    state.everyoneSeesNewLook = false;
    assert.equal((await ask(person)).status, 404, "only who sees the new look");
    state.everyoneSeesNewLook = true;

    // Nothing yet, and nobody else's rows
    const other = await makeAccount("paid");
    await order(other.id);
    await order(null);
    await clip(other.id, "clip of another person");
    await clip(person.id, "in another person's project", { projectOf: other.id });
    await clip(other.id, "another person's clip in my project", { projectOf: person.id });
    const empty = await ask(person);
    assert.deepEqual([empty.status, empty.body], [200, NOTHING], "an order and a clip of another person are never told");
    assert.match(empty.cache ?? "", /no-store/);

    // What is not a proof that Claude is connected
    await order(person.id, { status: "denied" });
    await order(person.id, { status: "error" });
    await order(person.id, { userAgent: null });
    await order(person.id, { userAgent: "cursor/1.0" });
    await order(person.id, { userAgent: "claude-code/2.1.0 (cli)" });
    await order(person.id, { userAgent: "claude-cli/1.0.44 (external, cli)" });
    await order(person.id, { days: 31 });
    assert.deepEqual((await ask(person)).body, NOTHING);

    // The last one that worked, whatever Claude Code did after it
    await order(person.id, { days: 20 });
    const latest = await order(person.id, { days: 3 });
    assert.equal((await ask(person)).body.claudeLastOrderAt, latest.createdAt.toISOString());
    // As the server itself writes it down
    const before = Date.now();
    await recordToolCall({ userId: person.id, toolName: "get_current_user", status: "ok", userAgent: `${CLAUDE} (+https://example.test)` });
    assert.ok(Date.parse((await ask(person)).body.claudeLastOrderAt!) >= before - 1_000);

    // The last clip ordered in a chat: finished, and not one made on the web
    await clip(person.id, "an older one", { days: 5 });
    const wanted = await clip(person.id, "เก็บเงินแสนแรก", { days: 1 });
    await clip(person.id, "made on the web", { draft: { script: 'I wrote "createdVia":"mcp" in my text' } });
    await clip(person.id, "did not work", { status: "FAILED" });
    const full = (await ask(person)).body;
    assert.deepEqual({ ...full.lastClip, madeAt: null }, { projectId: wanted, title: "เก็บเงินแสนแรก", picture: `/renders/${wanted}.jpg`, madeAt: null });
    assert.deepEqual(Object.keys(full).sort(), ["claudeLastOrderAt", "lastClip"], "no word of the orders themselves");
    assert.doesNotMatch(JSON.stringify(full), /secret words|192\.0\.2|private\.mp4/);

    // Reading changes nothing
    const rows = async () => [await prisma.toolCallAudit.count(), await prisma.video.count(), await prisma.editorProject.count()];
    const counts = await rows();
    await ask(person);
    assert.deepEqual(await rows(), counts);
    console.log("verify-connect-server: PASS");
  } finally {
    await harness.close();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
