# Personal Website Worker

Cloudflare Worker backend powering [jeffreypatino.github.io](https://jeffreypatino.github.io/), located under `worker/` in the `JeffreyPatino.github.io` monorepo. Handles contact form submissions, multi-turn AI chatbot conversations grounded in externalized D1 resume context and live homepage content, Cloudflare D1 conversation persistence, and automated weekly digest reports.

## Architecture

- **`POST /email`**: Validates contact form submissions and delivers HTML-escaped transactional emails through the Resend API.
- **`POST /chat`**: Accepts multi-turn conversation arrays (`messages` + `sessionId`, with backwards compatibility for single-turn `{ prompt }`). Grounds responses using a behavioral prompt template combined in parallel with externalized resume and approved highlights stored in Cloudflare D1 (`bot_config.resume_data` and `bot_config.public_highlights`) and cached plain-text content fetched from the live homepage (15-minute Cache API TTL). Routes through a strongest-to-lightest fallback chain (`gemini-3.8-flash` -> `gemini-3.6-flash` -> `gemini-3.5-flash-lite` -> Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) with per-attempt timeouts, returns `{ response, sessionId, model, modelId }`, and logs both successful (`ok`) and failed (`error`) turns asynchronously to D1 via `ctx.waitUntil()`.
- **`scheduled` (Cron Trigger)**: Runs on a private weekly schedule injected at deploy time via GitHub Actions secret (`WEEKLY_REPORT_CRON`). Queries Cloudflare D1 for unreported chat messages, skips silently when no new activity occurred, and otherwise groups messages by conversation session into a safely rendered HTML + plain-text digest (flagging any failed turns) delivered via Resend. Rows are marked with `reported_at` only after confirmed delivery.

## Directory Structure

```text
worker/
├── migrations/
│   ├── 0001_add_session_and_reporting.sql   # Session grouping and weekly report watermark tracking
│   ├── 0002_add_model_and_status.sql        # Model attribution and ok/error status columns
│   └── 0003_add_bot_config.sql              # Externalized key-value config table (resume_data)
├── src/
│   ├── index.ts                             # Worker fetch and scheduled entrypoints
│   ├── chat.ts                              # Multi-turn normalization and multi-provider failover
│   ├── prompt.ts                            # Prompt template and cached homepage context loader
│   ├── db.ts                                # D1 schema management and query helpers
│   ├── email.ts                             # Contact form handler and Resend client
│   ├── report.ts                            # Weekly session-grouped digest builder and runner
│   └── cors.ts                              # Shared CORS and response helpers
├── test/
│   └── worker.test.ts                       # Vitest suite for chat, failover, and weekly reports
├── wrangler.jsonc                           # Worker config, D1/AI bindings, observability, Cron Trigger
└── package.json
```

## Configuration, Secrets, and Externalized Data

Runtime bindings are defined in `wrangler.jsonc`:
- **D1 Database**: `CHAT_DB` (`ai_chat_logs`)
- **Workers AI**: `AI` (non-Google fallback via `@cf/meta/llama-3.3-70b-instruct-fp8-fast`)
- **Cron Trigger**: Intentionally omitted from `wrangler.jsonc` so the exact email delivery window is not published in Git (reducing spoofed-email / social-engineering risk). Omitting `triggers` keeps the existing remote schedule intact during manual deploys; CI attaches the schedule from the `WEEKLY_REPORT_CRON` GitHub secret.

Required Cloudflare Worker secrets (configured via `npx wrangler secret put <NAME>`, never committed):
- `GEMINI_API_KEY` — Google Gemini API key
- `RESEND_API_KEY` — Resend API key
- `EMAIL_RECEIVER` — Verified Resend sender email address
- `EMAIL_TO` — Destination inbox for contact submissions and weekly reports

### Updating Externalized Resume Data
Structured resume text is stored in the `bot_config` D1 table under `key = 'resume_data'` rather than in Git (keeping detailed resume content out of the public repository and avoiding the 5 KB per-secret limit). Updates take effect immediately without redeploying the Worker:

```bash
# Run from worker/ using a local, uncommitted SQL file (e.g., /tmp/update_resume.sql)
npx wrangler d1 execute ai_chat_logs --remote --file /tmp/update_resume.sql
```

Example SQL file contents:
```sql
INSERT INTO bot_config (key, value, updated_at)
VALUES ('resume_data', '...your resume text...', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
```

## Local Development

Run all commands from `worker/`:

```bash
npm install
npm run cf-typegen
npm run typecheck
npm test
npm run db:migrate:local
npm run dev
```

Copy `.dev.vars.example` to `.dev.vars` (gitignored) for local secrets during `wrangler dev`.

## Deployment

Production deployments are automated via `.github/workflows/worker.yml` on merge to `master` (requiring GitHub repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `WEEKLY_REPORT_CRON`). To deploy manually if needed:

```bash
npm run db:migrate:remote
npm run deploy
```
