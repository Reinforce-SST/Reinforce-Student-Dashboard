# Platform Documentation

Documentation is organized into **three layers of depth** so humans and AI agents can orient quickly at a high level and drill down only where needed.

---

## Layer 1 — System Overview & Engineering Standards (Start Here)

| Document | Purpose |
|---|---|
| [Architecture Overview](ARCHITECTURE.md) | System topology (`web/`, `server/`, `YUVI`), auth boundaries, and "where does X live?" map |
| [Coding & Modularization Standards](CODING_STANDARDS.md) | File-size limits, decomposition rules, backward-compatible facade patterns, and shared-utility registry |

## Layer 2 — Surface Deep-Dives

| Document | Purpose |
|---|---|
| [Backend Architecture (`server/`)](BACKEND_ARCHITECTURE.md) | FastAPI router map, `endpoints/events/` package structure, services, schemas, caching, and security dependencies |
| [Frontend Architecture (`web/`)](FRONTEND_ARCHITECTURE.md) | Next.js routes, `lib/api/` domain modules, auth/caching lifecycle, URL sanitization, and reusable dashboard components |

## Layer 3 — Shared Contracts, Workflows & Runbooks

| Document | Purpose |
|---|---|
| [Firestore Data Contract](DATA_CONTRACT.md) | Shared Dashboard/YUVI collections, document shapes, timestamp rules, and ownership invariants |
| [Publications & Reader Auth](PUBLICATIONS.md) | Public `/articles` & `/research` hubs, `/write` studio, research review, XSS sandboxing, and two-tier Google OAuth |
| [SPG Workflow](SPG_WORKFLOW.md) | Registration, approval, progress reports, and milestone lifecycles |
| [Admin Roles](ADMIN_ROLES.md) | Firebase custom claim provisioning (`admin: true`) and media upload setup |
| [CI & Tests Map](CI_TESTS_MAP.md) | Test suites, fixtures, and CI gate coverage |
| [Verification & Rollout](verification.md) | Local checks and live deployment acceptance steps |

---

> **Historical docs**: [`BACKEND_DATA_MODEL_PROPOSAL.md`](BACKEND_DATA_MODEL_PROPOSAL.md), [`CONTRIBUTION_SCHEMA.md`](CONTRIBUTION_SCHEMA.md), [`superpowers/`](superpowers/), and [`verification/landing/`](verification/landing/) record earlier designs or test runs. Check their dates before relying on them.
