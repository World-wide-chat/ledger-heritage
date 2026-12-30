import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './server/createApp.ts';

export { createApp };

const serverDir =
  typeof import.meta?.url === 'string' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();
const port = Number(process.env.PORT || 3000);
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (Boolean(process.env.K_SERVICE) && process.env.NODE_ENV !== 'development');
const app = createApp();

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir =
      [path.resolve(serverDir, 'dist'), path.resolve(process.cwd(), 'dist')].find((d) =>
        fs.existsSync(path.join(d, 'index.html'))
      ) || path.resolve(serverDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: express.Request, res: express.Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Heritage Ledger server running on http://0.0.0.0:${port} (mode=${isProduction ? 'production' : 'development'})`
    );
  });

  server.on('error', (err) => {
    console.error('Server listen error:', err);
    process.exit(1);
  });
}

const isCloudflareWorker =
  typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

if (!isCloudflareWorker) {
  startServer().catch((err) => {
    console.error('Failed to start Heritage Ledger server:', err);
    process.exit(1);
  });
}

export default app;
