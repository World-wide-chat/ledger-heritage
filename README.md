# Heritage Ledger

## Deploy to Cloudflare Workers

The Worker serves the Vite frontend and the Express API. Build and deploy with:

```sh
bun install --frozen-lockfile
bun run build
bunx wrangler login
bun run deploy:cloudflare
```

Configure the Cloudflare build's deploy command to `bun run deploy:cloudflare`.
The `--no-autoconfig` flag keeps Wrangler from treating the Worker as a Vite app.

Set the Gemini API key as a Worker secret to enable AI features:

```sh
bunx wrangler secret put GEMINI_API_KEY
```

For local development, create `.dev.vars` with `GEMINI_API_KEY=...`; this file is ignored by Git.

After deployment, add `ledgerheritage.online` as a custom domain for the Worker in the Cloudflare dashboard. Also add the domain to the Firebase Authentication authorized domains so sign-in works on the production site.
