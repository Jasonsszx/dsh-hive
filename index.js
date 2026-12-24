import os from 'node:os';
import path from 'node:path';
import { HiveStore } from './lib/store.js';
import { registerHiveRoutes } from './lib/routes.js';

export const name = 'dsh-hive';

function resolveDataDir(config) {
  const configured = config && typeof config.dataDir === 'string' ? config.dataDir.trim() : '';
  if (configured) return path.resolve(configured);
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(dshHome, 'storages', 'hive');
}

export function apply(ctx, config = {}) {
  const seedDemo = !(config && config.seedDemo === false);
  const dataDir = resolveDataDir(config);
  let store;
  try {
    store = new HiveStore({
      dataDir,
      seedDemo,
      logger: {
        warn(message) {
          ctx.logger?.warn?.(message);
        },
      },
    });
  } catch (error) {
    ctx.logger?.error?.(`dsh-hive: could not open the workspace store: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => registerHiveRoutes(webCtx, store, { extra: config.skillDirs }),
      'dsh-hive: /__dsh-hive snapshot, task and action routes',
    );
  });

  // 蜂群模式 preset：新会话以 preset `swarm` 创建时默认开启 Agent Teams。
  // agentTeams 是宿主级单例服务，preset 里不能重复声明它（会被当成服务泄漏
  // 拒绝挂载），所以在这里按会话的 preset 选择开启 team/mode。
  ctx.inject(['agentPresets', 'agentTeams'], (teamCtx) => {
    teamCtx.on('agent/created', async ({ agent, source }) => {
      if (source !== 'startup' || !agent || !agent.session) return;
      if (agent.session.header.origin === 'subagent') return;
      try {
        const presetId = teamCtx.agentPresets.presetForSession(agent.session);
        if (presetId !== 'swarm') return;
        await teamCtx.agentTeams.setEnabled(agent, true);
      } catch (error) {
        teamCtx.logger?.warn?.(
          `dsh-hive: could not enable Agent Teams for the swarm preset: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  });
}
