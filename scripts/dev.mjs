import { spawn } from 'node:child_process';
import path from 'node:path';

const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

const serverChild = spawn(process.execPath, [tsxCli, 'server/index.ts'], { stdio: 'inherit' });

serverChild.on('exit', (code) => {
  process.exit(code ?? 0);
});

process.on('SIGINT', () => serverChild.kill('SIGINT'));
process.on('SIGTERM', () => serverChild.kill('SIGTERM'));
