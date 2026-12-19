# Jeffrey Patino — Personal Website

Full-stack monorepo powering [jeffreypatino.github.io](https://jeffreypatino.github.io/). Combines a static frontend and Markdown blog generator hosted on GitHub Pages with a TypeScript Cloudflare Worker backend handling contact emails, multi-turn AI chat, D1 persistence, and automated weekly digest reports.

## Architecture

### Frontend (GitHub Pages)
- **HTML5, CSS3, Vanilla JS (ES6+)**: Responsive single-page layout featuring an interactive career timeline, project showcase, contact form, and chat widget.
- **Three-Mode Theme Switcher**: Accessible System, Light, and Dark dropdown persisted in `localStorage` with live `prefers-color-scheme` synchronization and a zero-flash initialization script.
- **Writing and Deep Dives Engine**: Zero-dependency Python generator (`build_writing.py`) compiling Markdown posts from `content/posts/` into static HTML under `writing/` using Prism.js for syntax highlighting.
- **Multi-Turn Chatbot UI**: Maintains per-tab conversation history and correlation IDs in `sessionStorage`, safely renders Markdown responses via DOM nodes, displays the responding model, and includes a session reset control.

### Backend (`worker/` — Cloudflare Workers)
- **`POST /chat`**: Multi-turn endpoint that grounds responses using cached homepage text (Cloudflare Cache API, 15-minute TTL) and externalized resume and approved highlights context loaded from Cloudflare D1 (`bot_config`: `resume_data` and `public_highlights`). Routes requests through a strongest-to-lightest failover chain (`gemini-3.8-flash` -> `gemini-3.6-flash` -> `gemini-3.5-flash-lite` -> Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) with per-model timeouts, then logs both successful and failed turns asynchronously to D1 via `ctx.waitUntil()`.
- **`POST /email`**: Validates contact form payloads and delivers HTML-escaped emails via the Resend API.
- **Weekly Digest (`scheduled`)**: Cloudflare Cron Trigger (schedule externalized via CI secret) queries unreported rows in D1, skips silently when no new activity exists, and otherwise groups messages by conversation session into a Markdown-rendered HTML digest (highlighting any failed turns) delivered via Resend.
- **Observability**: Workers Logs and Traces enabled with structured JSON logging for latency, failover attempts, and delivery outcomes.

See [`worker/README.md`](worker/README.md) for detailed backend setup, D1 schema migrations, and runtime configuration.

## Repository Structure

```text
JeffreyPatino.github.io/
├── .github/workflows/
│   ├── pages.yml                # Validates JS and publishes only static site assets to GitHub Pages
│   └── worker.yml               # Runs typecheck/tests on PRs; migrates D1 and deploys Worker on merge
├── assets/
│   ├── css/styles.css           # Main stylesheet (light/dark variables, responsive layout, chat UI)
│   ├── img/                     # Profile and project imagery
│   └── js/main.js               # Navigation, theme switcher, contact form, multi-turn chatbot client
├── content/posts/               # Markdown source files for technical articles
├── templates/                   # HTML template for compiled articles
├── writing/                     # Generated static HTML article pages
├── worker/                      # Cloudflare Worker backend (TypeScript, D1 migrations, Vitest suite)
├── build_writing.py             # Static site generator for technical writing
├── index.html                   # Main homepage
└── README.md
```

## CI/CD and Deployment

All deployments follow a branch -> pull request -> merge to `master` workflow driven by path-filtered GitHub Actions:

- **Static Site (`.github/workflows/pages.yml`)**: Pull requests touching frontend files run `node --check assets/js/main.js` and `node scripts/sync_experience.mjs --check`. Merging to `master` stages only `index.html`, `assets/`, and `writing/` into `_site/` (excluding `worker/`, `data/`, `scripts/`, and build tooling from the published domain) and deploys to GitHub Pages.
- **Automated Experience Sync (`.github/workflows/sync-experience.yml`)**: Accepts `repository_dispatch` (`career-hub-experience-update`) events carrying structured public role/education metadata, updates `data/experience.json`, regenerates `index.html` via `scripts/sync_experience.mjs`, and opens a reviewable Pull Request into `master`.
- **Cloudflare Worker (`.github/workflows/worker.yml`)**: Pull requests touching `worker/**` run `tsc --noEmit`, `vitest run`, and `wrangler deploy --dry-run`. Merging to `master` applies any pending D1 migrations and deploys the Worker using repository secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and optional `WEEKLY_REPORT_CRON`).

Runtime secrets (`GEMINI_API_KEY`, `RESEND_API_KEY`, `EMAIL_RECEIVER`, `EMAIL_TO`), the exact weekly digest cron schedule (`WEEKLY_REPORT_CRON`, kept private to avoid exposing a predictable email delivery window), and externalized resume context (`bot_config.resume_data` in D1) remain strictly outside Git.

## Local Development

### Frontend
1. Clone the repository:
   ```bash
   git clone https://github.com/JeffreyPatino/JeffreyPatino.github.io.git
   cd JeffreyPatino.github.io
   ```
2. Rebuild articles after editing `content/posts/*.md`:
   ```bash
   python3 build_writing.py
   ```
3. Serve the root directory locally (e.g., VS Code Live Server or `python3 -m http.server 8080`).

### Worker Backend
```bash
cd worker
npm install
npm run typecheck
npm test
```

## Contact

- **Website**: [jeffreypatino.github.io](https://jeffreypatino.github.io)
- **LinkedIn**: [linkedin.com/in/jeffreypatino](https://www.linkedin.com/in/jeffreypatino/)
- **GitHub**: [github.com/JeffreyPatino](https://github.com/JeffreyPatino)
