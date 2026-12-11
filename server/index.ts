import http from 'node:http';
import { loadServerPort, getSafeTargetMetadata } from './config.js';
import { createApp } from './app.js';
import { closeConnectionPool } from './db.js';

const port = loadServerPort();
const isProduction = process.env.NODE_ENV === 'production';
const app = createApp();
const target = getSafeTargetMetadata();
const server = http.createServer(app);

let viteDevServer: { close: () => Promise<void> } | null = null;

async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server },
      },
      appType: 'spa',
    });
    viteDevServer = vite;
    app.use(vite.middlewares);
  }

  server.listen(port, () => {
    console.log(
      `[server] Listening on http://localhost:${port} (${isProduction ? 'production' : 'single-port dev'}) | target=[${target.schema}].[${target.table}] | mode=${target.mode} | configured=${target.configured}`,
    );
  });
}

async function shutdown(signal: string) {
  console.log(`[server] Received ${signal}, shutting down cleanly...`);
  server.close(async () => {
    if (viteDevServer) {
      await viteDevServer.close();
    }
    await closeConnectionPool();
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

start().catch((err) => {
  console.error('[server] Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
