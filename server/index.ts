import http from 'node:http';
import { loadServerPort, getSafeTargetMetadata } from './config.js';
import { createApp } from './app.js';
import { closeConnectionPool, preloadDbDriver, warmupDatabase } from './db.js';

declare const __TNA_PROD_BUNDLE__: boolean | undefined;

const port = loadServerPort();
const isProdBundle = typeof __TNA_PROD_BUNDLE__ !== 'undefined' && __TNA_PROD_BUNDLE__;
const isProduction = isProdBundle || process.env.NODE_ENV === 'production';
const app = createApp({ serveStatic: isProduction });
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
    // Warm up SQL driver, pooled connections, and initial dashboard data asynchronously right after port bind
    preloadDbDriver();
    void warmupDatabase({ preloadInitialData: true });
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
