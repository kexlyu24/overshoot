# Overshoot Link Proxy (Cloudflare Worker)

Stateless, zero-storage Cloudflare Worker that enables static deployments of Overshoot (such as GitHub Pages) to preview and download:

- Alight Motion share links (`https://alightcreative.com/am/share/u/<uid>/p/<pid>`, `https://alight.link/...`, `https://alight.page.link/...`)
- Direct HTTPS `.xml` / `.amproj` / `.absproj` / `.zip` links hosted on origins without CORS headers.

> **Local development (`http://localhost:5173`)**: you do **not** need this Worker locally — `apps/web/vite.config.ts` already provides the exact same proxy at `/__local/link-preview` and `/__local/link-download`.

## Deploy in 60 Seconds (Free Tier — 100,000 req/day)

1. From `workers/link-proxy`, sign in to Cloudflare and deploy:

   ```sh
   cd workers/link-proxy
   npx wrangler login
   npx wrangler deploy
   ```

2. Copy the deployed Worker URL printed by Wrangler (e.g. `https://overshoot-link-proxy.<your-subdomain>.workers.dev`).

3. Verify the Worker is live:

   ```sh
   curl "https://overshoot-link-proxy.<your-subdomain>.workers.dev/health"
   # {"ok":true,"service":"overshoot-link-proxy"}
   ```

4. Connect Overshoot to your Worker using either method:
   - **GitHub Pages (recommended — automatic for all visitors):**
     1. Open your repository **Settings → Secrets and variables → Actions → Variables → New repository variable**.
     2. Create `VITE_LINK_PROXY_URL` with value `https://overshoot-link-proxy.<your-subdomain>.workers.dev`.
     3. Re-run **Actions → Deploy Overshoot to Pages → Run workflow** (`.github/workflows/pages.yml` passes `VITE_LINK_PROXY_URL` into the Vite build automatically).
   - **In-app UI (per browser, saved in `localStorage`):**
     - Open **Open Link → Proxy Settings**, paste the Worker URL, and click **Save**.

## Production Hardening (`ALLOWED_ORIGINS`)

By default, `wrangler.toml` sets `ALLOWED_ORIGINS = "*"` for quick testing. Before sharing your deployment publicly, restrict it to your exact origins so third-party websites cannot burn your Worker quota:

```toml
# workers/link-proxy/wrangler.toml
[vars]
ALLOWED_ORIGINS = "https://<your-username>.github.io,http://localhost:5173"
```

Then run `npx wrangler deploy` again.

## HTTP Endpoints

| Endpoint | Method | Description |
| --- | --- | --- |
| `/health` | `GET` | Health check returning `{ "ok": true, "service": "overshoot-link-proxy" }` |
| `/api/link-preview?url=<encoded>` | `GET` | Resolves share links (up to 6 redirects), parses OpenGraph metadata (`og:title`, `og:description`, validated Firebase `og:image` thumbnail), and extracts `amVersion` / `maxFFVer` |
| `/api/link-download?url=<encoded>` | `GET` | Resolves Alight Motion share links directly to Firebase Storage `projectfiles.zip?alt=media` (or streams direct HTTPS payloads) with `Content-Length`, `Content-Disposition`, and `X-Resolved-Url` exposed to CORS |

## Built-In Security Guards

- **HTTPS-only public targets**: enforces standard HTTPS (`port 443` only), rejects credentials in URLs, fragments, and malformed URLs.
- **Anti-SSRF protection**: blocks `localhost`, `.localhost`, `.local`, `.internal`, IPv6 loopback/link-local/ULA (`::1`, `fe80:`, `fc*`, `fd*`), and private/reserved IPv4 ranges (`0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `224+`).
- **Redirect validation**: follows redirects manually (`redirect: "manual"`) up to **6 hops**, re-validating every hop against SSRF & host allowlists.
- **Payload caps**: share HTML preview capped at **128 KiB**; package/XML downloads capped at **256 MiB**.
- **Strict thumbnail validation**: `og:image` thumbnails are only forwarded when they belong to the exact Firebase Storage object prefix of the resolved Alight Motion share package.

## Attribution

Alight Motion share-link resolution and preview metadata rules informed by [AbsentMotion](https://github.com/Comett1225/AbsentMotion) (Apache License 2.0).
