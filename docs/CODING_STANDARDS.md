# Coding, File-Size & Modularization Standards

These rules prevent monolithic drift and duplicated logic across `Reinforce-Student-Dashboard` and `YUVI`.

---

## 1. File-Size Thresholds & Splitting Rules

Large monolithic files (1,500–5,000+ LOC) hide authorization inconsistencies, encourage copy-paste bugs, and make reviews error-prone.

| File Type | Soft Target | Split Trigger (Hard Guideline) | How to Split |
|---|---|---|---|
| **Backend Endpoint Module (`.py`)** | <= 400 LOC | **> 700 LOC** | Convert `endpoints/<domain>.py` into a package `endpoints/<domain>/` (`__init__.py` facade + `common.py` + cohesive domain submodules). See `endpoints/events/` as the reference pattern. |
| **Backend Service / Schema (`.py`)** | <= 400 LOC | **> 600 LOC** | Split by subdomain (e.g., `spgs.py` vs `spg_reports.py`) and extract shared validators into `app/schemas/common.py`. |
| **Frontend API Client (`.ts`)** | <= 350 LOC | **> 500 LOC** | Add domain modules under `web/lib/api/` and compose them in the `web/lib/api.ts` facade. |
| **React Client Component (`.tsx`)** | <= 400 LOC | **> 700 LOC** | Extract pure types/helpers into `<feature>Helpers.ts`, shared form builders into `<feature>Shared.ts`, and self-contained UI sections/modals into child components. |
| **CSS Module (`.module.css`)** | <= 500 LOC | **> 800 LOC** | Split styles alongside extracted child components rather than growing one page-level stylesheet. |

### Backward-Compatibility Rule When Splitting Files

Never break existing imports or tests when decomposing a monolith:
1. **Backend packages**: Keep `__init__.py` re-exporting `router`, `db`, transaction runners, schemas, and endpoint callables. Use a runtime package proxy (like `_PackageAttrProxy` in `endpoints/events/common.py`) so test monkeypatches (`events.db = fake_db`) propagate transparently to all submodules.
2. **Frontend facades**: Keep `web/lib/api.ts` as a thin re-export facade so both Next.js `@/lib/api` imports and Node ESM test imports (`../.test-build/lib/api.js`) continue working with zero test rewrites.

---

## 2. Check Existing Utilities Before Writing New Logic

Before creating a helper, verify whether one already exists:

### Backend (`server/app/`)
- **Auth & Roles**: `app/api/security.py` (`get_current_user`, `get_optional_current_user`, `require_admin`, `get_admin_user`, `verify_internal_bot_secret`) and `app/utils.py` (`get_user_uid`, `is_admin_user`).
- **Time, Slugs, CSV & Filters**: `app/utils.py` (`utcnow`, `now_iso`, `iso_str`, `parse_utc`, `slugify`, `resolve_batch_year`, `sanitize_csv_cell`, `apply_field_filter`).
- **Firestore Transactions**: `app/services/firebase.py` (`get_db`, `run_in_transaction`, `upload_file_to_storage`). Do not redefine `run_in_transaction` per service.
- **Schema Primitives & URL Validation**: `app/schemas/common.py` (`UtcDatetime`, `NonBlankStr`, `TitleStr`, `DescriptionStr`, `validate_http_url`, `reject_dangerous_scheme`, `SafeHttpUrl`, `SafeHrefUrl`).
- **User Lookup & Batch Hydration**: `app/services/user_lookup.py` (`is_canonical_user_doc`, `canonical_user_exists`, `batch_get_user_docs`). Always use `batch_get_user_docs` instead of per-UID `.get()` loops.
- **YUVI Bot Bridge**: `app/services/yuvi_client.py` (`is_bot_configured`, `bot_headers`, `post_bot_json`). Do not hand-roll `urllib.request` calls to YUVI.
- **Discord Link Proof**: `app/services/discord_link.py` (`consume_link`, `unlink_member`, `linked_discord_id`).
- **Merit Points**: `app/services/contributions.py` (`award_user`, `award_spg`, `sync_user_points`). Never write raw `contributions` docs or duplicate point-sync loops in endpoint files.
- **Media & PDFs**: `app/services/images.py` (`read_image`, `upload_validated_image`) and `app/services/uploads.py` (`store_pdf`).

### Frontend (`web/lib/` & `web/components/dashboard/`)
- **HTTP, Uploads, Downloads & Caching**: `lib/api.ts` + `lib/api/client.ts` (`request`, `requestBlob`, `ApiError`, `appCache`), `lib/cache.ts` (`MemoryCache`). Route JSON calls, `FormData` uploads, and CSV/blob downloads through `request()` / `requestBlob()` — do not write raw `fetch()` wrappers or parallel API clients.
- **Batched Profile Lookups**: `api.getUserProfilesBatch(token, uids)` — never call `api.getUserProfile` inside a loop.
- **URL Safety**: `lib/url.ts` (`safeUrl`, `safeHref`) — **mandatory** for every user-supplied external `<a href={...}>` (React 19 throws fatal render crashes on `javascript:` URLs).
- **Browser Micro-Utilities**: `lib/download.ts` (`downloadBlob`, `downloadJson`, `escapeCsvCell`), `lib/imageUpload.ts` (`readImagePreview`, `MAX_IMAGE_UPLOAD_BYTES`), `lib/initials.ts` (`getInitials`), `lib/useCopyToClipboard.ts` (`useCopyToClipboard`), `lib/useDebounce.ts` (`useDebounce`).
- **Dates & IST**: `lib/eventsData.ts` (`parseDateOrIST`, `toISTInputString`, `fromISTInputString`, `formatEventDuration`, `getEventGraduationBatches`).
- **Shared Admin Event Form Logic**: `app/dashboard/admin/eventFormShared.ts` (`DEFAULT_SUBMISSION_CONFIG`, `buildIntakePresetField`, `formatEventDurationLabel`).
- **Shared UI Primitives**: `Modal.tsx`, `PaginationBar.tsx`, `MemberPicker.tsx`, `ConfirmModal.tsx` / `useConfirmDialog.tsx`, `ArticleMarkdown.tsx`, `LoadingBar.tsx`.

---

## 3. Security & Data-Integrity Invariants

- **No nested `<form>` elements**: Render modal pickers outside outer `</form>` tags.
- **CSV exports**: Sanitize every cell with `sanitize_csv_cell` (`server/app/utils.py`) or `escapeCsvCell` (`web/lib/download.ts`) to block formula injection (`=`, `+`, `-`, `@`).
- **Timestamps**: Ticket & message documents in Firestore use native UTC `datetime` (Firestore `Timestamp`) across both `server/` and `YUVI`.
- **Cache isolation**: User-private caches must clear on `onIdTokenChanged` UID transitions/sign-out, not only on explicit `signOut()` clicks.
