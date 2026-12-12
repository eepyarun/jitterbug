// Entry point: `npm run dev` (tsx watch src/server.ts) or `npm start` (node dist/server.js).
import { loadConfig } from './config.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const { app } = await buildApp(cfg);
  await app.listen({ port: cfg.port, host: cfg.host });
  app.log.info(`Jitterbug collector on http://localhost:${cfg.port}  mode=${cfg.mode}  data=${cfg.dataDir}  cors=${cfg.corsOrigin}  ai=${cfg.aiProvider}`);
  const shutdown = async (sig: string) => {
    app.log.info(`${sig}: shutting down`);
    const t = setTimeout(() => process.exit(0), 3000);
    t.unref();
    await app.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
