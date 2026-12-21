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
      () => registerHiveRoutes(webCtx, store),
      'dsh-hive: /__dsh-hive snapshot, task and action routes',
    );
  });
}
