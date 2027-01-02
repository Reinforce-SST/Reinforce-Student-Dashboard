# Frontend Architecture (`web/`) — Layer 2

Detailed map of the Next.js App Router application at `Reinforce-Student-Dashboard/web/`.

---

## 1. Core Libraries (`web/lib/`)

| Module | Responsibility |
|---|---|
| `lib/api.ts` | Thin facade re-exporting `api`, `ApiError`, `appCache`, and all DTO types from `lib/api/*`. Preserves `@/lib/api` and Node test imports. |
| `lib/api/client.ts` | Shared `request<T>()` and `requestBlob()` with 20s timeout, caller `AbortSignal` merging (`combineSignals`), `204`/`205` empty-body handling (`parseJsonOrEmpty`), `FormData` support, and automatic 401 Firebase token refresh + retry. |
| `lib/api/types.ts` | Shared DTO types, `CATEGORY_LABEL`, `STATUS_LABEL`, and `ticketFields()` normalizer. |
| `lib/api/articles-ideas.ts` | Blogs/articles and Idea Jar API methods. |
| `lib/api/users-tickets.ts` | Auth sync, profile, avatar upload, directory, and ticket API methods. |
| `lib/api/spgs.ts` | SPG, milestone, submilestone, and progress report API methods. |
| `lib/api/events-banners.ts` | Events, teams, Event Matrix, attendance, and hero banner API methods. |
| `lib/api/contributions-resources-invitations.ts` | Contributions/merits, learning resources, and invitations API methods. |
| `lib/cache.ts` | `MemoryCache` with TTL, LRU eviction, tag indexing, and version-guarded single-flight deduplication. |
| `lib/useAuth.ts` | Firebase `onIdTokenChanged` subscription with `authStateReady()` gating and multi-tab cache/session cleanup on UID change or logout. |
| `lib/useMember.tsx` | Member profile context (`MemberProvider`, `useMember`), `sessionStorage` bootstrap, and profile save mutation. |
| `lib/useAdminMode.tsx` | Admin UI toggle persisted in `localStorage` (cleared on sign-out). |
| `lib/url.ts` | `safeUrl()` (`http:`/`https:` only) and `safeHref()` (also allows single-slash `/...` relative paths) — protects React 19 from fatal `javascript:` URL crashes. |
| `lib/eventsData.ts` | IST timezone parsing/formatting (`parseDateOrIST`, `toISTInputString`), duration labels, and graduation batch helpers. |
| `lib/notifications.ts` | Builds validated notification items from tickets, contributions, upcoming events, and pending invitations. |
| `lib/download.ts` | Shared browser `downloadBlob()`, `downloadJson()`, and `escapeCsvCell()` formula-injection sanitizer. |
| `lib/imageUpload.ts` | Shared 5 MB image size validation and `FileReader` DataURL preview helper (`readImagePreview()`). |
| `lib/initials.ts` | Shared `getInitials()` avatar fallback helper. |
| `lib/useCopyToClipboard.ts` | Shared `useCopyToClipboard()` hook with auto-reset and unmount timer cleanup. |

---

## 2. Route & Feature Map (`web/app/`)

- **Public pages**: `/` (landing), `/projects`, `/tracks`, `/auth` (Firebase Google SSO + YUVI `link_token` consumption — never rename or gate without coordinating `YUVI` `FRONTEND_AUTH_URL`).
- **Member Dashboard (`/dashboard/*`)**:
  - `DashboardClient.tsx`: Overview, hero banner carousel, calendar, quick actions.
  - `events/` & `events/[id]/` & `events/[id]/matrix/`: Event discovery, RSVP/team management, attendance panel, and Event Matrix (`EventMatrixClient.tsx`, `SubmissionMatrixTable.tsx`).
  - `spg/` & `spg/[id]/`: SPG directory, detail, milestones, and progress report submission.
  - `tickets/` & `tickets/[id]/`: Ticket creation (`ticketManagementHelpers.ts`, `TicketManagementClient.tsx`) and real-time chat thread view.
  - `ideas/` & `ideas/all/`: Idea Jar glimpse jars and full searchable/paginated explorer.
  - `articles/`, `resources/`, `leaderboard/`, `search/`, and `/profile` (`ProfileClient.tsx`).
- **Admin Dashboard (`/dashboard/admin/*`)**:
  - `AdminClient.tsx`: Banner creation, merit awarding, and tab shell.
  - `AdminEventCreatePanel.tsx` & `AdminEventEditPanel.tsx`: Share intake preset factories and duration helpers via `eventFormShared.ts`.
  - `AdminSpgManagementPanel.tsx`, `AdminContributionEditorPanel.tsx`, `AdminTicketsPanel.tsx`, `AdminMembersPanel.tsx`, `AdminIdeaReviewPanel.tsx`, `AdminLearningResourcesPanel.tsx`.

---

## 3. Shared Dashboard Components (`web/components/dashboard/`)

- `DashboardShell.tsx`, `RequireAuth.tsx`, `Header.tsx` (update route titles here when adding any new dashboard route), `Sidebar.tsx`.
- `MemberNotifications.tsx`: Bell popover showing pending invitations, ticket/merit updates, and upcoming events.
- `ArticleMarkdown.tsx`: Safe `react-markdown` renderer (no `rehype-raw`, no `dangerouslySetInnerHTML`).
- `Modal.tsx`, `PaginationBar.tsx`, `MemberPicker.tsx`, `ConfirmModal.tsx` / `useConfirmDialog.tsx`, `AttachProblemModal.tsx`, `LoadingBar.tsx`.

---

## 4. Security Headers (`web/next.config.ts`)

Sets `Content-Security-Policy` (scoped to `originOf(NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN)` rather than wildcard `*.firebaseapp.com`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`.

---

## 5. Verification Commands (via WSL)

```bash
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
cd /home/jellophane/reinforce/dev/Reinforce-Student-Dashboard/web
npm test && npm run lint && npm run build
```
