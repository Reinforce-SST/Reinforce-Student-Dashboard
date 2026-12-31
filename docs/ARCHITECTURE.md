# Reinforce Platform — Architecture Overview (Layer 1)

High-level map of the Reinforce Club (SST) platform. For surface-specific details, drill into [Backend Architecture](BACKEND_ARCHITECTURE.md), [Frontend Architecture](FRONTEND_ARCHITECTURE.md), or the [Firestore Data Contract](DATA_CONTRACT.md).

---

## 1. System Topology

```text
  www.reinforce-sst.com (Next.js web/, Vercel)
          │  Firebase ID Token (Bearer)
          ▼
  api.reinforce-sst.com (FastAPI server/, VPS: reinforce-api.service)
          │                          │
          │ X-Internal-Secret        ▼
          ▼                     Firestore (reinforce-sst-bfda8)
  YUVI Bot + Internal Bridge         ▲
  (discord.py + FastAPI, VPS: yuvi.service)
```

- **`Reinforce-Student-Dashboard/web/`**: Public website + authenticated Member & Admin Dashboard (Next.js App Router, React 19, TypeScript).
- **`Reinforce-Student-Dashboard/server/`**: Authoritative HTTP API (FastAPI + Pydantic v2 + Firebase Admin SDK).
- **`YUVI/`** (separate repo): Discord bot (`discord.py`) + internal FastAPI webhook bridge (`server.py`) sharing Firestore and `BOT_INTERNAL_SECRET`.

---

## 2. Authentication & Authorization Boundaries

| Surface | Authoritative Proof | Notes |
|---|---|---|
| **Dashboard API (`server/`)** | Firebase ID Token (`auth.verify_id_token(..., check_revoked=True)`) | Restricted to verified `@sst.scaler.com` and `@scaler.com` accounts. |
| **API Admin Access** | Firebase Custom Claim `admin: True` | **Never** read from Firestore `users/{uid}.is_admin` (display-only). `X-Internal-Secret` authenticates the bot (`is_bot: True, admin: False`), not global human admin. |
| **Discord ↔ Web Linking** | One-time token in `discord_link_tokens/{sha256(token)}` + uniqueness index `discord_links/{discord_id}` | Consumed transactionally in `server/app/services/discord_link.py`; sets `discord_link_version: 1` on `users/{uid}`. |
| **YUVI Bot Admin** | Discord `guild_permissions.administrator` or configured `ADMIN_ROLE_ID` | Does not trust unpinned role names or Firestore `is_admin`. |
| **Service-to-Service Webhooks** | `X-Internal-Secret` compared with UTF-8 `secrets.compare_digest` | Used for `/internal/verify-success`, `/internal/unlink-discord`, `/tickets/create-thread`, `/tickets/relay-message`, `/tickets/status-sync`, `/tickets/notify-admin`, and `/tickets/internal/bot-sync/{id}`. |

---

## 3. "Where Does X Live?" Quick Lookup

| Capability | Backend (`server/`) | Frontend (`web/`) | Bot (`YUVI/`) |
|---|---|---|---|
| **Auth & Profile** | `app/api/security.py`, `endpoints/users.py`, `services/discord_link.py` | `lib/useAuth.ts`, `lib/useMember.tsx`, `app/auth/`, `app/profile/` | `cogs/auth.py`, `utils/auth_links.py`, `utils/user_manager.py` |
| **Events, Teams & Matrix** | `endpoints/events/` (`common`, `discovery`, `rsvp`, `teams`, `feedback_spg`, `admin`, `matrix`, `operations`) | `lib/api/events-banners.ts`, `app/dashboard/events/` | — |
| **SPGs & Reports** | `endpoints/spg.py`, `services/spgs.py`, `services/spg_reports.py` | `lib/api/spgs.ts`, `app/dashboard/spg/`, `app/dashboard/admin/manage-spgs/` | `views/ticket_modals.py` (`SPGModal`) |
| **Tickets & Chat Sync** | `endpoints/tickets.py` | `lib/api/users-tickets.ts`, `app/dashboard/tickets/` | `cogs/tickets.py`, `views/ticket_*.py`, `server.py` |
| **Idea Jar** | `endpoints/ideas.py` | `lib/api/articles-ideas.ts`, `app/dashboard/ideas/` | `cogs/ideas.py`, `views/idea_views.py`, `utils/idea_manager.py` |
| **Merits / Contributions** | `endpoints/contributions.py`, `services/contributions.py` | `lib/api/contributions-resources-invitations.ts`, `app/dashboard/leaderboard/`, `AdminContributionEditorPanel.tsx` | `cogs/leaderboard.py` |
| **Blogs, Banners & Resources** | `endpoints/blogs.py`, `endpoints/banners.py`, `endpoints/learning_resources.py` | `app/dashboard/articles/`, `app/dashboard/resources/`, `AdminBannerEditPanel.tsx` | — |
| **Invitations** | `endpoints/invitations.py` | `lib/api/contributions-resources-invitations.ts`, `components/dashboard/MemberNotifications.tsx` | — |
| **URL & Media Safety** | `schemas/common.py` (`validate_http_url`), `services/images.py`, `services/uploads.py` | `lib/url.ts` (`safeUrl`, `safeHref`), `next.config.ts` (CSP) | `server.py` |
