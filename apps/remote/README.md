# Raylane Remote Web / PWA Client (`@raylane/remote`)

Lightweight, zero-`effect` Preact PWA (`<= 120 KiB` gzip budget) for pairing a phone or remote browser with one or more local Raylane hosts over end-to-end encrypted WebCrypto transport.

## Capabilities & Security Invariants

- **Multi-host switcher**: Pair multiple Raylane hosts with isolated per-host non-extractable AES-256-GCM vault keys, ECDSA P-256 PoP identities, and namespaced caches; Tier 0 (Private tab) enforces 0-byte persistence and 15-minute inactivity auto-lock.
- **On-demand shared UI modules (`packages/ui-modules/*`)**: `ui.diff-viewer`, `ui.quick-commands`, `ui.media-viewer`, `ui.terminal-lite`, `ui.doc-pdf`, `ui.doc-office`, `ui.math-mermaid`, and `ui.decision-deck` load dynamically only when enabled, pass host Ed25519 signature + SHA-256 dual verification, mount inside an opaque `sandbox="allow-scripts"` iframe (`connect-src 'none'`), and purge cleanly from Cache Storage when disabled.
- **Offline Outbox & Web Push**: Optimistic local bubbles with idempotent `commandId` retry/dedupe indicators (zero blocking reconnect modals), opt-in redacted Web Push subscription bridge (`push.config`/`push.subscribe`/`push.unsubscribe`), and deep-link routing (`?host=&thread=&view=approval&request=`).

## Mobile conversations

Swipe the project row to filter conversations. Projects with the most recently updated conversations appear first. Choose **+ New**, select a project, then confirm to open a conversation using the host defaults. In the composer, **+** opens Photos and Files. Tap a selected item to remove it. Files must be non-empty and at most 25 MiB each. The host treats PNG, JPEG, WebP and GIF up to 10 MiB as images. Files stay in memory until sent and must be selected again after reload. Retry failed uploads from the same conversation.

Reloading an unlocked saved-device tab restores its host, project and conversation within the 15-minute inactivity window. Locking the device clears this tab's position. Private sessions require pairing again. Run the isolated browser checks with `node apps/remote/scripts/browser-smoke.mjs --mobile` after building.

## Build Static Output

```sh
# Same-origin build (default: direct host, Cloudflare Tunnel, Go relay --static-dir,
# Workers Static Assets, or Cloudflare Pages + Workers Route on one custom domain)
vp run --filter @raylane/remote build
```

Production assets are emitted to `apps/remote/dist/` with relative (`./`) asset URLs, [`public/_headers`](./public/_headers) for Cloudflare Pages CSP enforcement, and [`public/.nojekyll`](./public/.nojekyll) for GitHub Pages compatibility.

### Optional Split-Origin Build (GitHub Pages or Standalone `*.pages.dev`)

When hosting `apps/remote/dist/` on a separate origin from your Cloudflare Workers relay (`infra/raylane-relay-cf`), pin the exact HTTPS relay origin at build time:

```sh
RAYLANE_REMOTE_API_ORIGIN="https://<your-worker>.<your-subdomain>.workers.dev" \
  vp run --filter @raylane/remote build
```

This build pins the relay origin into the dedicated Web Worker (`remote.worker.ts`) and updates `dist/_headers` so `connect-src` allows only `'self'` plus that exact relay origin (keeping `/module.html` locked at `connect-src 'none'`). On the Worker, set `ALLOWED_ORIGINS` to your static hosting origin.

## Static Hosting Targets

### Cloudflare Pages (Recommended)

- **Root directory**: repository root (workspace packages `@raylane/plugin-ui-renderer` and `@raylane/surface-bridge` are resolved locally).
- **Build command**: `pnpm install --frozen-lockfile && vp run --filter @raylane/remote build`
- **Build output directory**: `apps/remote/dist`
- **Security headers**: `dist/_headers` is applied automatically by Cloudflare Pages, setting `frame-ancestors 'none'` on the app shell and detaching (`! Content-Security-Policy`) to apply `sandbox allow-scripts` + `connect-src 'none'` on `/module.html`.
- **Same-origin relay binding**: Attach a custom domain (for example `remote.example.com`) to the Pages project and bind Worker routes `remote.example.com/v1/*` and `remote.example.com/healthz` to `raylane-relay-cf`. Leave `RAYLANE_REMOTE_API_ORIGIN` unset for zero-CORS, same-origin operation.

### GitHub Pages

- All asset, worker, iframe, manifest, and service-worker URLs resolve relative to `./`, so repository subpaths such as `https://<user>.github.io/<repo>/` work out of the box.
- `dist/.nojekyll` prevents Jekyll from processing static output.
- Build with `RAYLANE_REMOTE_API_ORIGIN="https://<your-worker>.<your-subdomain>.workers.dev"`, set `ALLOWED_ORIGINS="https://<user>.github.io"` on `raylane-relay-cf`, and set `RAYLANE_REMOTE_CLIENT_URL="https://<user>.github.io/<repo>/"` on your Raylane host.
- **CSP note**: Bare GitHub Pages does not process `_headers`. For full HTTP CSP enforcement (`frame-ancestors` and `sandbox` headers on `/module.html`), prefer Cloudflare Pages or Cloudflare Workers Static Assets, or front your GitHub Pages custom domain with Cloudflare.

### Optional Cloudflare Tunnel Direct Mode (No Relay)

If you prefer not to run a relay at all, expose your local Raylane host directly via `cloudflared` and allowlist **only** the three remote paths (`/remote/*`, `/v1/remote/exchange`, `/v1/remote/events`) while returning `404` for everything else so `/api/*` remains strictly loopback-only. Set `RAYLANE_REMOTE_CLIENT_URL="https://<your-tunnel-host>/remote/"` on the host.

See [docs/raylane/cloudflare-self-hosting.md](../../docs/raylane/cloudflare-self-hosting.md) for complete setup guides, `cloudflared` ingress templates, and verification steps.
