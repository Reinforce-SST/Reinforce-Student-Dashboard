# Publications (Articles & Research) & Reader Auth Architecture

Reference guide for the public **Articles** (`/articles`) and **Research** (`/research`) hubs, the `/write` authoring studio, admin moderation, and the two-tier Google OAuth architecture.

For the underlying Firestore document shapes, see [`DATA_CONTRACT.md`](DATA_CONTRACT.md#blogsblog_id--articles--research-papers).

---

## 1. Public & Authoring Routes (`web/app/`)

| Route | Rendering | Access | Purpose |
|---|---|---|---|
| `/articles` | SSR / ISR (`revalidate = 60`) | Public | Browse published articles, live search, tag filters, sort |
| `/articles/[slug]` | SSR / ISR (`revalidate = 60`) | Public | Full article reader, TOC, external links, likes & comments (`permanentRedirect` to `/research/[slug]` if `kind == "research_paper"`) |
| `/research` | SSR / ISR (`revalidate = 60`) | Public | Browse published research papers & preprints (`All` / `Paper` / `Preprint`), search, tag filters |
| `/research/[slug]` | SSR / ISR (`revalidate = 60`) | Public | Research write-up, paper metadata card, BibTeX citation, external links, likes & comments (`permanentRedirect` to `/articles/[slug]` if `kind == "article"`) |
| `/write` & `/write/[id]` | Client (`noindex`) | SST accounts only | Markdown/LaTeX/Interactive-HTML studio, drafts, and "My Posts" status tracker |
| `/dashboard/admin/articles` | Client (`noindex`) | Admins only | Research review queue (`pending_review`) and full article/research moderation |
| `/sitemap.xml` & `/robots.ts` | Dynamic / Static | Public | Indexes `/`, `/tracks`, `/projects`, `/articles`, `/research`, and all published slugs; disallows `/dashboard`, `/auth`, `/write` |

---

## 2. Authentication & Security Boundaries

The platform uses a **single Firebase project** with Google OAuth, split into four strict permission tiers enforced on the FastAPI backend (`server/app/api/security.py`):

| Tier | Backend Dependency | Allowed Actions |
|---|---|---|
| **Public (Anonymous)** | `None` / `get_optional_reader_user` | Read published `/articles` and `/research`, read comments, view public member profile modal (`GET /users/{uid}`) |
| **Google Reader** | `get_reader_user` (any verified Google email, `check_revoked=True`, `email_verified=True`, `admin` forced `False` for non-SST) | Like/upvote readable posts (`POST /blogs/{id}/upvote`), post/edit/delete own comments (`blogs/{id}/comments`) |
| **SST Author** | `get_current_user` (verified `@sst.scaler.com` or `@scaler.com`) | Everything above + create/edit/delete own posts, upload images (`POST /blogs/upload-image`), access `/dashboard` and club APIs |
| **Admin** | `get_current_user` + `is_admin_user` (Firebase `admin == true` custom claim) | Approve/reject/archive any publication (`POST /blogs/{id}/review`), edit/delete any post, soft-delete any comment |

### Key Frontend Isolation Invariants
- **Optional public Google OAuth (`NavAccountMenu.tsx`):** The top-right nav button allows any visitor to sign in with Google directly on the landing/public pages without redirecting or calling `/users/sync`. Signed-in visitors see a profile circle with account badge (`SST` or `Reader`) and Sign out.
- **Dashboard & `/auth` isolation:**
  - `RequireAuth.tsx` fails closed before `MemberProvider` mounts: non-SST Google sessions cannot render `/dashboard` or call `/users/me`.
  - When an SST user enters `/dashboard`, `GET /api/v1/users/me` re-verifies the Firebase token + SST domain server-side and resolves/initializes their canonical `users/{uid}` document.
  - `AuthClient.tsx` preserves YUVI `/auth#link_token=...` Discord verification links and prompts non-SST sessions to switch to an SST Google account before calling `verifyDiscord` or `syncUser`.
- **Hidden authoring UI:** Non-logged-in and non-SST visitors do not see `+ Write an Article` or `+ Submit Research` links in `PublicationsCatalog.tsx`, `LandingNav.tsx`, or `LandingFooter.tsx`.

---

## 3. Publishing & Moderation Workflow

- **Articles (`kind: "article"`):**
  - Any verified SST user can save as `draft` or publish directly (`published`).
  - Admins can edit, unpublish/archive (`POST /blogs/{id}/review` with `action: "archive"`), republish, or delete any article from `/dashboard/admin/articles`.
- **Research (`kind: "research_paper"`):**
  - Categorized as `paper` (published/peer-reviewed) or `preprint` (`paper.paper_type`).
  - Submissions from non-admins automatically enter `pending_review` (even if `status: "published"` is sent).
  - Admins preview the rendered post in the **Research Review Queue** and either **Approve & Publish** (`action: "approve"`) or **Reject** (`action: "reject"` with a required `reason` shown to the author in `/write` → **My Posts**).
  - Edits by the author to an **already-published** research post remain `published` (with admin moderation available). Resubmitting a `rejected` post clears `rejection_reason` and returns it to `pending_review`.
  - Unpublished posts (`draft`, `pending_review`, `rejected`, `archived`) return `404` (not `403`) to everyone except the author and admins.

---

## 4. Rendering, Interactive Visualizers & XSS Protection

Shared between public SSR pages and the `/write` live preview (`web/components/articles/RichArticleRenderer.tsx`):

1. **Markdown + Math + Safe HTML Pipeline:**
   - `remark-gfm` + `remark-math` → `rehype-raw` → **`rehype-sanitize`** (strict allowlist schema) → `rehype-katex` → `rehype-highlight`.
   - Allows safe semantic HTML (`<details>`, `<summary>`, `<figure>`, `<figcaption>`, `<kbd>`, `<mark>`, `<sup>`, `<sub>`, `<abbr>`, `<table>`) while stripping `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<style>`, and all `on*` attributes. Only `http://`, `https://`, and `mailto:` links pass.
2. **Sandboxed Interactive HTML Visualizers (`InteractiveEmbed.tsx`):**
   - Authors can embed interactive Canvas/SVG/JS visualizers using fenced ```` ```html-embed ```` blocks (with optional `<!-- height: 360; caption: ... -->` directive).
   - Rendered inside `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" srcDoc={...}>` — **intentionally omitting** `allow-same-origin`, `allow-top-navigation`, `allow-forms`, and `allow-popups`.
   - Inner `Content-Security-Policy` sets `connect-src 'none'`, `form-action 'none'`, and `base-uri 'none'` so visualizers cannot access cookies, Firebase tokens, parent DOM, or exfiltrate data.
3. **External Links & Profile Modal:**
   - Posts support up to 8 `external_links` (`{ label, url }`, strictly `http(s)` validated on server and client) with auto-detected platform icons (`arXiv`, `OpenReview`, `Medium`, `Substack`, `GitHub`, `Hugging Face`, `Google Colab`, `Kaggle`, `YouTube`, `PDF`).
   - Clicking any author or SST commenter opens `AuthorProfileModal.tsx` (native `<dialog>`), backed by `GET /api/v1/users/{uid}` (`UserPublicResponse` — public display fields & social connections only, never student emails).

---

## 5. SEO & View Counting

- **Server-Rendered Metadata:** `generateMetadata()` sets `<title>`, `description`, `keywords`, canonical URL, OpenGraph `article` metadata, Twitter cards, and (for research) Google Scholar `citation_title`, `citation_author`, `citation_publication_date`, `citation_conference_title`, and `citation_pdf_url` tags.
- **Structured Data:** Emits `BlogPosting` JSON-LD on `/articles/[slug]` and `ScholarlyArticle` JSON-LD on `/research/[slug]` (with `<` escaped as `\u003c`).
- **View Hygiene:** SSR/metadata fetches pass `?track_view=false`; `PublicationEngagement.tsx` fires a single `POST /blogs/{slug}/view` ping per browser session via `sessionStorage` so crawlers and SSR revalidations do not inflate view counts.
