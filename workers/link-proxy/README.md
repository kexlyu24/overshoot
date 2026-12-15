# Overshoot Link Proxy (Cloudflare Worker)

Enables static deployments of Overshoot (such as GitHub Pages) to preview and download:
- Alight Motion share links (`https://alightcreative.com/am/share/u/<uid>/p/<pid>`, `https://alight.link/...`)
- Direct HTTPS `.xml` / `.amproj` / `.absproj` / `.zip` links hosted on origins without CORS headers.

*(Local development on `http://localhost:5173` already includes the exact same proxy inside `apps/web/vite.config.ts` and works out of the box with zero setup.)*

## Deploy in 60 seconds (Free Tier)

1. Install or run Wrangler:
   ```bash
   cd workers/link-proxy
   npx wrangler login
   npx wrangler deploy
   ```
2. Copy the deployed Worker URL (e.g. `https://overshoot-link-proxy.<your-subdomain>.workers.dev`).
3. Configure Overshoot using either option:
   - **In the app UI**: Open **Import from Link → Proxy Settings** and paste your Worker URL.
   - **At build time (GitHub Actions / Pages)**: set repository variable `VITE_LINK_PROXY_URL` to your Worker URL so every visitor gets Alight Motion link imports automatically.

## Endpoints

- `GET /health` — health check
- `GET /api/link-preview?url=<encoded>` — resolves share link metadata (`og:title`, `og:description`, `og:image`, AM version)
- `GET /api/link-download?url=<encoded>` — safely resolves redirects and streams the package/XML payload with SSRF & size guards

## Attribution

Alight Motion share-link resolution and preview metadata rules informed by [AbsentMotion](https://github.com/Comett1225/AbsentMotion) (Apache License 2.0).
