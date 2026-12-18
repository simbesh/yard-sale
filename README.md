# Yard Sale Gold for Unraid

A single-container fork of [Wes Bos’s Yard Sale Gold](https://github.com/wesbos/yard-sale).
Scan photos, sampled video or a live camera, then browse a searchable history with item boxes, repeat counts and per-frame activity.

The container serves the web app, fonts and API. SQLite stores finds, sampled frames and analysis history under `/data`. The browser sends a compressed frame up to 960 pixels wide and any selection criteria to the server. The server sends those to OpenRouter and its selected model provider. Full videos, filenames, the database and previous scans stay local. Scanning requires internet access and a paid API key. There is no local inference engine.

Prices are **model estimates in AUD**. The app does not search eBay or verify actual sale prices. This fork removes Cloudflare, the OpenAI Agents SDK, Google Lens and live marketplace integrations.

## Unraid

1. Build for the server architecture, or load the exported amd64 Docker archive. Choose one command.

   ```sh
   docker build -t localhost/yard-sale:local .
   docker load -i yard-sale-unraid-amd64.tar.gz
   ```

2. Create a persistent directory writable by UID 99 and GID 100. The default is `/mnt/user/appdata/yard-sale`. Use local storage on the server. Keep the SQLite file off SMB and NFS.
3. In Docker → Add Container, use the fields below. Alternatively copy [unraid.xml](unraid.xml) to `/boot/config/plugins/dockerMan/templates-user/my-yard-sale.xml` and select it as a user template. The image is locally built and has no remote registry to pull updates from.

   | Field | Value |
   | --- | --- |
   | Repository | `localhost/yard-sale:local` |
   | Network | Bridge |
   | Host port → container port | `8787 → 8080/tcp` |
   | Read/write host path → container path | `/mnt/user/appdata/yard-sale → /data` |
   | `OPENROUTER_MODEL` | `deepseek/deepseek-v4.1-flash-1214` or `openai/gpt-6-luna` |
   | `OPENROUTER_API_KEY` | Server-side key. Leave empty to browse history without scanning. |

   To use a file instead, mount a readable key file read-only at `/run/secrets/openrouter` and set `OPENROUTER_API_KEY_FILE` to that container path. This takes precedence over the environment key. Masking a template field only hides it in the UI.

4. Open `http://SERVER-IP:8787/scan`. Check `/api/health` for the configured model and key presence. This endpoint does not contact OpenRouter. Try a single uploaded photo first. Live camera access and PWA installation generally require HTTPS or localhost. Uploads work over LAN HTTP.

**Keep this on a trusted LAN.** There is no login. Anyone who can reach the service can read or delete finds and spend API credits. Configure authentication and TLS before exposing it publicly. Live sampling defaults to one request in flight every five seconds and pauses on an analysis error. Set an appropriate provider spending limit.

### Compose

The [Compose file](compose.yaml) uses the same image and data path. Copy `.env.example` to `.env`, edit it locally, and run `docker compose up -d --build` from the checkout. With a preloaded image use `docker compose up -d --no-build`. To back up, stop the container and copy the whole appdata directory. Restore it before starting the container. Startup applies pending migrations automatically. Run only one instance per database.

### Development

Use Node 22.12+ and Bun 1.4.5. The development server binds to loopback by default.

```sh
npm ci
npm test
npm run build
npm start
```

Open `http://127.0.0.1:8080`. Development data defaults to `./data`. For UI hot reload, also run `npm run dev` and open the Vite URL. The API proxy expects port 8080. Run `npm run db:generate` after schema changes.

See [the benchmark guide](benchmark/README.md), [analysis contract](docs/prompt.md) and [suggested improvements](FEATURES.md).
