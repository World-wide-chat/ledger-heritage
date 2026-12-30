import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './server/createApp';

const apiPort = 8787;
const app = createApp({ workerMode: true });

createServer(app).listen(apiPort);
const handleApiRequest = httpServerHandler({ port: apiPort });

interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

export default {
  fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      pathname === '/robots.txt' ||
      pathname === '/sitemap.xml' ||
      pathname === '/auth/familysearch/callback' ||
      pathname === '/auth/familysearch/callback/'
    ) {
      return handleApiRequest.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
