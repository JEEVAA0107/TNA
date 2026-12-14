import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const distServerDir = path.resolve(process.cwd(), 'dist', 'server');
const bundleFile = path.join(distServerDir, 'server.bundle.cjs');
const entryWrapperFile = path.join(distServerDir, 'index.js');

fs.rmSync(distServerDir, { recursive: true, force: true });
fs.mkdirSync(distServerDir, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.resolve(process.cwd(), 'server', 'index.ts')],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['vite'],
  define: {
    __TNA_PROD_BUNDLE__: 'true',
  },
  outfile: bundleFile,
});

// Keep "node dist/server/index.js" and PM2 directly runnable as ESM while loading one pre-bundled CJS file
fs.writeFileSync(
  entryWrapperFile,
  "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nrequire('./server.bundle.cjs');\n",
  'utf8',
);

const sizeKb = Math.round(fs.statSync(bundleFile).size / 1024);
console.log(`[build:server] Bundled dist/server/server.bundle.cjs (${sizeKb} KB) + dist/server/index.js`);
