// Entry point: `node dist/src/index.js` (compiled) or `npm run dev` (tsx). Config from the environment (deploy/env.example).
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { startSweeper } from './screen-api.js';
import { createShutdown } from './shutdown.js';

const config = loadConfig();
const bundle = createApp(config);
const sweeper = startSweeper(bundle.content, bundle.clock);
const server = serve({ fetch: bundle.app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`msgscreen listening on ${config.host}:${info.port} (BASE_URL ${config.baseUrl})`);
  console.log(config.llm ? `model: ${config.llm.model}, at most ${config.modelCallsPerDay} calls a day` : 'model: off (no LLM settings)');
});
const shutdown = createShutdown({
  server: server as Parameters<typeof createShutdown>[0]['server'],
  close: () => {
    sweeper.stop();
    bundle.close();
  },
  exit: (code) => process.exit(code),
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void shutdown(signal));
