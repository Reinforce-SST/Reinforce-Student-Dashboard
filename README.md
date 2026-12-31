<div align="center">

<img src="https://avatars.githubusercontent.com/u/292105225?s=120" width="80" alt="Reinforce Club SST" />

# Reinforce Platform

**A home for the AI/ML club at Scaler School of Technology.**

[Website](https://www.reinforce-sst.com/) · [API status](https://api.reinforce-sst.com/health) · [Discord bot](https://github.com/Reinforce-SST/YUVI) · [Contributing](CONTRIBUTING.md)

</div>

---

The public site, member workspace, and FastAPI service live here. Anyone can
browse tracks, open-source projects, public articles (`/articles`), and reviewed
research papers & preprints (`/research`), and sign in with Google to like or
comment. Verified SST members can publish articles, submit research for review,
explore events and project groups, manage a profile, file and follow tickets,
submit ideas, and see contribution history. Admins can manage members, publish
events and banners, award merit points, review tickets, ideas, and research
submissions, and moderate publications.

## Current status

| Surface | Address | Status checked 29 September 2026 |
|---|---|---|
| Next.js website | [reinforce-sst.com](https://www.reinforce-sst.com/) | Serving the integrated frontend |
| FastAPI | [api.reinforce-sst.com](https://api.reinforce-sst.com/health) | Health endpoint returned 200 |
| YUVI hosted endpoint | [yuvi.reinforce-sst.com](https://yuvi.reinforce-sst.com/health) | Health endpoint returned 200 |

These checks establish availability, not a complete signed-in workflow. The
dashboard ticket bridge and Discord role grant still require an end-to-end test
with a real linked member. See [verification and rollout](docs/verification.md).
In the pending dashboard changes, an admin can approve an SPG registration in
the Admin Console. Approval creates one group and resolves its ticket together;
ordinary status changes cannot approve a registration. This still needs a live
signed-in review after deployment.

## How it fits together

```text
Next.js web/ ──► FastAPI server/ ──► Firestore
                        ▲                ▲
                        │                │
                 YUVI Discord bot ───────┘
```

YUVI lives in a [separate repository](https://github.com/Reinforce-SST/YUVI).
The API and bot share Firestore document shapes, documented in the
[data contract](docs/DATA_CONTRACT.md). Firebase Admin credentials stay on the
servers; the browser calls the API with a Firebase ID token.

| Directory | Purpose |
|---|---|
| [`web/`](web/) | Next.js public site (`/`, `/tracks`, `/projects`, `/articles`, `/research`), `/write` studio, `/auth`, dashboard, admin console |
| [`server/`](server/) | FastAPI routes and Firestore services |
| [`docs/`](docs/) | Data contract, publications & auth architecture, workflows, test map, and verification |

## Run locally

Use Node 20+, Python 3.13+, and [uv](https://docs.astral.sh/uv/).
Configuration examples contain names and safe defaults, never credentials.

```bash
cd server
cp .env.example .env                 # fill in your own Firebase configuration
uv sync --locked
uv run uvicorn main:app --reload --port 8080
```

In another terminal:

```bash
cd web
cp .env.example .env.local           # fill in Firebase web configuration
npm ci
npm run dev                           # http://localhost:3000
```

The API docs are at <http://localhost:8080/docs> (requires `DOCS_ENABLED=true` in `server/.env`). To verify a change, run
`uv run --locked pytest -q` in `server/` and `npm test && npm run lint && npm run build`
in `web/`. Local tests use fixtures; they do not exercise Discord or production
Firestore.

For anything that touches the dashboard UI, also run the end-to-end suite, which
drives a real browser over every member-facing route:

```bash
cd web
npx playwright install --with-deps chromium   # once
npm run e2e                                   # or PLAYWRIGHT_CHANNEL=chrome npm run e2e
```

It builds and starts the app itself and intercepts every API and Firebase call,
so it needs no running server and no credentials. See
[docs/verification.md](docs/verification.md) for what it does and does not prove.

## Before changing shared behavior

Read [CONTRIBUTING.md](CONTRIBUTING.md), the [Firestore data contract](docs/DATA_CONTRACT.md),
and [YUVI's source](https://github.com/Reinforce-SST/YUVI). Keep `/auth` compatible
with YUVI's private `#link_token=` link. Admin API access requires the verified
Firebase `admin` claim; Core and custom role labels are display metadata.
