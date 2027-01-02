# Backend Architecture (`server/`) — Layer 2

Detailed map of the FastAPI backend at `Reinforce-Student-Dashboard/server/`.

---

## 1. Entry Point & Core Wiring

- `server/main.py`: FastAPI app creation, CORS configuration, `/health` endpoint, and mounting all v1 routers under `/api/v1`.
- `server/app/services/config.py`: `Settings` (`pydantic-settings`), `bot_endpoint(path)` URL normalizer for `YUVI_BOT_URL`, and `BOT_INTERNAL_SECRET`.
- `server/app/services/firebase.py`: Thread-safe lazy Firebase Admin initialization (`ensure_app()` guarded by `_app_lock`, failing closed on missing explicit `FIREBASE_CREDENTIALS_PATH`), `get_db()`, `run_in_transaction()`, and Cloud Storage upload helper.
- `server/app/api/security.py`:
  - `_verify_credential`: Verifies Firebase ID tokens with `check_revoked=True`, enforces `@sst.scaler.com` / `@scaler.com` + `email_verified`, handles `UserDisabledError` (403), `RevokedIdTokenError` / `InvalidIdTokenError` / `ValueError` (401), and `CertificateFetchError` (503).
  - `get_current_user`: Accepts Firebase Bearer token or `X-Internal-Secret` (`is_bot: True, admin: False` — never grants global human admin).
  - `require_admin` / `get_admin_user`: Enforces Firebase custom claim `user.get("admin") is True`.
  - `verify_internal_bot_secret`: Strict UTF-8 `secrets.compare_digest` check for bot-only endpoints.

---

## 2. API Routers (`server/app/api/v1/endpoints/`)

| Module / Package | Prefix | Responsibility |
|---|---|---|
| `events/` *(package)* | `/events` | Decomposed into 9 modules (see below). |
| `users.py` | `/users` | Profile sync (`/sync`, `/me`), Discord link/unlink (`/verify-discord`, `/unlink-discord`), avatar upload, directory/leaderboard, admin member management & CSV export. |
| `tickets.py` | `/tickets` | Unified web ↔ Discord ticket lifecycle, messages, close/status sync (`/tickets/status-sync` to YUVI), SPG ticket approval (`/approve-spg`), bot message sync (`/internal/bot-sync/{id}`). |
| `spg.py` | `/spgs` | SPG listing/detail, team & status mutations, milestones & submilestones, PDF/text progress reports, and idea attachment (`/idea`). |
| `contributions.py` | `/contributions` | Merit ledger: individual/SPG awards, pending review queue, revocation, leaderboard, and public profile history (redacts private SPGs). |
| `invitations.py` | `/invitations` | SPG and event-team invitations (`create`, `/me`, `/target/{id}`, `accept`, `decline`, `cancel`). |
| `ideas.py` | `/ideas` | Idea Jar public browsing/random draw, student submissions, admin moderation/approval, upvoting. |
| `blogs.py` | `/blogs` | Articles & research papers, Markdown uploads (2 MiB UTF-8 cap), upvotes, and nested comments. |
| `banners.py` | `/banners` | Dashboard hero banners CRUD and schedule sorting. |
| `learning_resources.py` | `/learning-resources` | Categorized learning links and one-click event resource import. |

### `endpoints/events/` Package Structure

Decomposed from the original 5,075-LOC `events.py`:

| File | Responsibility |
|---|---|
| `__init__.py` | Thin facade re-exporting `router`, `db`, `run_event_transaction`, schemas, and all endpoint callables for backward compatibility. |
| `common.py` | Shared `router`, Firestore collection constants, `_PackageAttrProxy` (propagates test monkeypatches), summary cache, eligibility checks, `_check_matrix_access`, `_sanitize_csv_cell`. |
| `discovery.py` | `GET /events`, `GET /events/{id_or_slug}`, `GET /events/{id}/my-registration`. |
| `rsvp.py` | `POST /events/{id}/register`, `DELETE /events/{id}/register`. |
| `teams.py` | Team pool, team creation/update, invites, squad merging, leave, roster lock/unlock, admin roster editor. |
| `feedback_spg.py` | Post-event feedback submission and team-leader SPG conversion/disband decision. |
| `admin.py` | Event CRUD, media upload, registrations list (with non-admin PII/invite-code redaction), attendance CSV, roll-call, manual registration, winners. |
| `matrix.py` | Event Matrix hydration, column CRUD, cell/batch/assign-all/attendance mutations (edit-gated; merit minting admin-only with 0–1000 bounds), settings & volunteer access. |
| `operations.py` | Track switching, project deliverables submission, registration idea attachment, member custom responses, comprehensive export. |

---

## 3. Domain Services (`server/app/services/`)

- `yuvi_client.py`: Shared internal HTTP client (`is_bot_configured`, `bot_headers`, `post_bot_json`) for calling the YUVI Discord bot bridge with `X-Internal-Secret`.
- `user_lookup.py`: Shared canonical `users/{uid}` validation (`is_canonical_user_doc`, `canonical_user_exists`) and chunked `db.get_all` profile hydration (`batch_get_user_docs`) with sequential fallback for test doubles.
- `discord_link.py`: Transactional one-time proof consumption and `discord_links/{discord_id}` uniqueness enforcement.
- `spgs.py`: SPG creation, membership/lead/status transitions, milestone CRUD, and event-registration synchronization.
- `spg_reports.py`: Transactional report sequence allocation (`next_sequence_number(..., transaction=transaction)`), PDF/text storage, and admin verification.
- `contributions.py`: Deterministic deduplication-key merit awards, transactional review/revoke/update, and `sync_user_points`.
- `images.py` & `uploads.py`: Magic-byte validation (`read_image`, `upload_validated_image`) and Cloud Storage persistence for images and PDFs.

---

## 4. Testing (`server/tests/`)

Run via WSL:
```bash
cd /home/jellophane/reinforce/dev/Reinforce-Student-Dashboard/server
.venv/bin/python -m unittest discover -s tests -t .
.venv/bin/python -m pytest -q tests/<file>.py
```
Tests use in-memory Firestore doubles (`tests/helpers/nested_firestore.py`, `tests/firestore_fake.py`) and never hit live Firestore or Discord.
