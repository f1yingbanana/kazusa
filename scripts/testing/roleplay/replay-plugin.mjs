/**
 * Test-only world entry: real Kazusa registration/brain ingress/tools, frozen
 * historical inputs passed to the production assembler. Never loaded live.
 */
import { readFileSync } from "node:fs";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import kazusa from "../../../apps/kazusa/plugins/kazusa/src/index.ts";
import { assembleContext } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/context-engine.ts";
import { CONTEXT_ENGINE_CONFIG } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/config.ts";
import { pluginSkillLoader } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/skill-loader.ts";
import { openTaskStore } from "../../../apps/kazusa/plugins/kazusa/src/taskman/store.ts";
import { currentBrainRun } from "../../../apps/kazusa/plugins/kazusa/src/perception/run-limits.ts";
import { registerBrainChannel } from "../../../apps/kazusa/plugins/kazusa/src/perception/brain-channel.ts";
import { registerStage } from "../../../apps/kazusa/plugins/kazusa/src/stage/register.ts";
import { inBackground } from "../../../apps/kazusa/plugins/kazusa/src/background.ts";
const sourceRoot = path.resolve(
  import.meta.dirname,
  "../../../apps/kazusa/plugins/kazusa",
);
export default {
  id: "kazusa",
  name: "Kazusa historical replay fixture",
  register(api) {
    const f = JSON.parse(
      readFileSync(process.env.KAZUSA_REPLAY_FIXTURE_PATH, "utf8"),
    );
    if (!f) throw Error("This test entry requires a frozen fixture.");
    const root = process.cwd(),
      resultFile = path.join(root, "replay-status.json");
    const sharedKey = Symbol.for(`kazusa.replay.${f.id}`);
    const shared = (globalThis[sharedKey] ??= {
      status: { phase: "ready" },
      expectedRun: undefined,
      seenTools: new Set(),
    });
    const name = (id) => f.names[id] ?? f.names[id?.replace(/^user:/u, "")];
    const sourceApi = new Proxy(api, {
      get(target, key, receiver) {
        if (key === "rootDir") return sourceRoot;
        if (key !== "registerContextEngine")
          return Reflect.get(target, key, receiver);
        return (id, factory) =>
          target.registerContextEngine(id, () => {
            const real = factory();
            return {
              ...real,
              async assemble(run) {
                if (run.sessionKey !== `agent:${f.agent}:brain`)
                  return real.assemble(run);
                if (
                  (run.runId ?? currentBrainRun(f.agent)) !== shared.expectedRun
                )
                  throw new Error("Background turn outside this frozen replay");
                return assembleContext({
                  run,
                  agentId: f.agent,
                  workspaceDir: path.join(root, "workspaces", f.agent),
                  characterPage: f.characterPage,
                  authoredMemory: await readFile(
                    path.join(root, "workspaces", f.agent, "MEMORY.md"),
                    "utf8",
                  ),
                  pageName: name,
                  simTime: f.simTime,
                  activeTask:
                    (await openTaskStore(sourceApi).lookup(f.agent)) ??
                    f.activeTask,
                  feelings: f.feelings,
                  states: f.states,
                  whereabouts: f.whereabouts,
                  onYourMind: f.onYourMind,
                  roster: f.roster,
                  sessionsContext: f.sessionsContext,
                  config: CONTEXT_ENGINE_CONFIG.parse(
                    api.pluginConfig?.contextEngine ?? {},
                  ),
                  skillLoader: pluginSkillLoader(sourceApi),
                });
              },
            };
          });
      },
    });
    api.registerService({
      id: "replay-fixture-chats",
      async start() {
        const store = api.runtime.state.openKeyedStore({
          namespace: "chats",
          retention: "retained",
        });
        for (const chat of f.chats.filter(
          (c) => c.id.startsWith("group:") || c.id === `huddle:${f.huddle}`,
        )) {
          await store.register(chat.id, {
            id: chat.id,
            kind: chat.id.startsWith("group:") ? "group" : "huddle",
            members: chat.members,
            title:
              chat.title ??
              (chat.id.startsWith("huddle:")
                ? `Talking at ${f.names[f.place] ?? f.place}`
                : chat.id),
            ...(chat.id.startsWith("huddle:")
              ? {
                  placeId: f.place,
                  joinedAt: Object.fromEntries(
                    chat.members.map((id) => [id, f.simTime - 60000]),
                  ),
                }
              : {}),
            needsProjection: true,
          });
        }
      },
    });
    kazusa.register(sourceApi);
    api.on("after_tool_call", async (event, ctx) => {
      if (ctx.sessionKey === `agent:${f.agent}:brain`)
        await appendFile(
          path.join(root, "tool-events.jsonl"),
          JSON.stringify(event) + "\n",
        );
    });
    const stage = registerStage(sourceApi);
    const channelApi = new Proxy(sourceApi, {
      get(target, key, receiver) {
        return key === "registerChannel"
          ? () => {}
          : Reflect.get(target, key, receiver);
      },
    });
    const abort = new AbortController();
    api.lifecycle.onDispose?.(() => abort.abort());
    const deliver = registerBrainChannel(channelApi, abort.signal);
    const save = async () =>
      writeFile(resultFile, JSON.stringify(shared.status, null, 2) + "\n");
    api.on("before_tool_call", async (event, ctx) => {
      if (
        ctx.agentId === f.agent &&
        event.toolName === "start_task" &&
        f.activeTask &&
        !(await openTaskStore(sourceApi).lookup(f.agent))
      ) {
        await openTaskStore(sourceApi).register(f.agent, f.activeTask);
      }
    });
    api.on("gateway_start", () => {
      inBackground(
        sourceApi,
        async () => {
          // The frozen stimulus owns this run; do not schedule the old expired
          // lease as a second live wake while reconstructing the scene.
          const values = { depleted: 10, low: 35, fine: 65, full: 100 };
          const levels = Object.fromEntries(
            [...f.feelings.matchAll(/([a-z_]+): ([a-z ]+?)(?= ·|$)/gu)].map(
              (m) => [m[1], values[m[2]] ?? 65],
            ),
          );
          await api.runtime.state
            .openKeyedStore({ namespace: "desires", retention: "retained" })
            .register(f.agent, { anchorAt: f.simTime, levels, drain: {} });
          for (const peer of f.chats.find((c) => c.id === `huddle:${f.huddle}`)
            ?.members ?? [])
            if (peer !== f.agent)
              await stage.set(peer, true, f.simTime, `user:replay-${peer}`);
          const runId = `v3-${f.id}-${randomUUID()}`;
          shared.expectedRun = runId;
          shared.status = { phase: "running", runId };
          await save();
          await deliver(
            {
              id: runId,
              agentId: f.agent,
              mode: "followup",
              message: f.cleanPrompt ?? f.prompt,
              ids: [runId],
              keys: [runId],
            },
            { onAdopted: async () => {} },
          );
          shared.status = { phase: "done", runId };
          await save();
        },
        async (error) => {
          shared.status = { phase: "error", error: String(error) };
          await save();
        },
      );
    });
  },
};
