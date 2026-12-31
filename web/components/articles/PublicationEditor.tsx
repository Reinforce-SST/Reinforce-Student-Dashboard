"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signInWithPopup } from "firebase/auth";
import { getFirebaseAuth, googleProvider } from "@/lib/firebase";
import { googleSignIn, isSstEmail } from "@/lib/auth-flow";
import { useAuth } from "@/lib/useAuth";
import {
  isSafeHttpUrl,
  publicationsApi,
  type ArticleKind,
  type BlogStatus,
  type PaperCategory,
  type PublicationSummary,
} from "@/lib/publications";
import RichArticleRenderer from "./RichArticleRenderer";
import styles from "./PublicationEditor.module.css";

const DRAFT_STORAGE_KEY = "reinforce:publications:draft:v1";

const INTERACTIVE_TEMPLATE = `\n\`\`\`html-embed\n<!-- height: 320; caption: Interactive visualizer -->\n<div style="display:grid;gap:10px;max-width:460px;margin:0 auto;">\n  <label style="display:flex;justify-content:space-between;font-size:13px;">\n    <span>Temperature (T)</span>\n    <strong id="t-val">1.0</strong>\n  </label>\n  <input id="temp" type="range" min="0.2" max="2.5" step="0.1" value="1.0" />\n  <div id="bars" style="display:grid;gap:8px;margin-top:6px;"></div>\n</div>\n<script>\n  const logits = [2.4, 1.3, 0.4, -0.5];\n  const labels = ["Transformer", "CNN", "RNN", "MLP"];\n  const slider = document.getElementById("temp");\n  const tVal = document.getElementById("t-val");\n  const bars = document.getElementById("bars");\n  function render() {\n    const T = parseFloat(slider.value);\n    tVal.textContent = T.toFixed(1);\n    const exps = logits.map(z => Math.exp(z / T));\n    const sum = exps.reduce((a, b) => a + b, 0);\n    bars.innerHTML = exps.map((e, i) => {\n      const p = (e / sum) * 100;\n      return \`<div><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>\${labels[i]}</span><span>\${p.toFixed(1)}%</span></div><div style="height:10px;background:#262626;border-radius:999px;overflow:hidden;"><div style="width:\${p}%;height:100%;background:#e5b731;"></div></div></div>\`;\n    }).join("");\n  }\n  slider.addEventListener("input", render);\n  render();\n</script>\n\`\`\`\n`;

export default function PublicationEditor({
  editId,
  initialKind = "article",
}: {
  editId?: string;
  initialKind?: ArticleKind;
}) {
  const router = useRouter();
  const { user, token, loading: authLoading, signOut } = useAuth();
  const sstAllowed = isSstEmail(user?.email);

  const [tab, setTab] = useState<"compose" | "mine">("compose");
  const [viewMode, setViewMode] = useState<"split" | "write" | "preview">("split");

  // Form state
  const [kind, setKind] = useState<ArticleKind>(initialKind);
  const [paperType, setPaperType] = useState<PaperCategory>("paper");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [authorsInput, setAuthorsInput] = useState("");
  const [venue, setVenue] = useState("");
  const [paperUrl, setPaperUrl] = useState("");
  const [currentStatus, setCurrentStatus] = useState<BlogStatus | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);

  const [loadingPost, setLoadingPost] = useState(Boolean(editId));
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // My posts state
  const [myPosts, setMyPosts] = useState<PublicationSummary[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  // Restore local autosave for new posts only
  useEffect(() => {
    if (editId || typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as Record<string, string>;
      if (parsed.title) setTitle(parsed.title);
      if (parsed.summary) setSummary(parsed.summary);
      if (parsed.content) setContent(parsed.content);
      if (parsed.tagsInput) setTagsInput(parsed.tagsInput);
      if (parsed.coverImageUrl) setCoverImageUrl(parsed.coverImageUrl);
    } catch {
      // ignore corrupted localStorage
    }
  }, [editId]);

  useEffect(() => {
    if (editId || typeof window === "undefined") return;
    const handle = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({ title, summary, content, tagsInput, coverImageUrl }),
        );
      } catch {
        // ignore quota errors
      }
    }, 500);
    return () => window.clearTimeout(handle);
  }, [editId, title, summary, content, tagsInput, coverImageUrl]);

  // Load existing post when editing
  useEffect(() => {
    if (!editId || !token || !sstAllowed) return;
    let active = true;
    setLoadingPost(true);
    setError("");
    publicationsApi
      .get(editId, { token, trackView: false })
      .then((post) => {
        if (!active) return;
        setKind(post.kind);
        setTitle(post.title);
        setSummary(post.summary);
        setContent(post.content);
        setCoverImageUrl(post.cover_image_url ?? "");
        setTagsInput(post.tags.join(", "));
        setCurrentStatus(post.status);
        setRejectionReason(post.rejection_reason ?? null);
        if (post.paper) {
          setPaperType(post.paper.paper_type ?? "paper");
          setAuthorsInput(post.paper.authors.join(", "));
          setVenue(post.paper.venue ?? "");
          setPaperUrl(post.paper.paper_url);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not load post for editing.");
        }
      })
      .finally(() => {
        if (active) setLoadingPost(false);
      });
    return () => {
      active = false;
    };
  }, [editId, token, sstAllowed]);

  const loadMyPosts = useCallback(async () => {
    if (!token || !sstAllowed) return;
    setLoadingMine(true);
    try {
      const res = await publicationsApi.list({ mine: true, pageSize: 50, token });
      setMyPosts(res.items);
    } catch {
      // ignore transient errors
    } finally {
      setLoadingMine(false);
    }
  }, [token, sstAllowed]);

  useEffect(() => {
    if (tab === "mine" && token && sstAllowed) {
      void loadMyPosts();
    }
  }, [tab, token, sstAllowed, loadMyPosts]);

  function insertAtCursor(before: string, after = "", placeholder = "") {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}${before}${placeholder}${after}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${before}${selected}${after}${content.slice(end)}`;
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + before.length + selected.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }

  async function handleInlineImageUpload(file: File) {
    if (!token) return;
    setUploadingImage(true);
    setError("");
    try {
      const { url } = await publicationsApi.uploadImage(token, file);
      insertAtCursor(`![${file.name.replace(/\.[^.]+$/, "")}](${url})\n`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleCoverUpload(file: File) {
    if (!token) return;
    setUploadingImage(true);
    setError("");
    try {
      const { url } = await publicationsApi.uploadImage(token, file);
      setCoverImageUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cover upload failed.");
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSubmit(targetStatus: BlogStatus) {
    if (!token || saving) return;
    setError("");
    setNotice("");

    const cleanTitle = title.trim();
    const cleanSummary = summary.trim();
    const cleanContent = content.trim();
    if (cleanTitle.length < 3) {
      setError("Title must be at least 3 characters.");
      return;
    }
    if (cleanSummary.length < 10) {
      setError("Summary must be at least 10 characters (used for SEO description).");
      return;
    }
    if (!cleanContent) {
      setError("Write some content before saving.");
      return;
    }
    if (coverImageUrl.trim() && !isSafeHttpUrl(coverImageUrl.trim())) {
      setError("Cover image URL must start with http:// or https://.");
      return;
    }

    const tags = tagsInput
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 10);

    const isResearch = kind === "research_paper";
    const authors = authorsInput
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);

    if (isResearch) {
      if (authors.length === 0) {
        setError("Research posts require at least one author.");
        return;
      }
      if (!isSafeHttpUrl(paperUrl.trim())) {
        setError("Paper link must be a valid http(s) URL (e.g. arXiv, OpenReview, PDF).");
        return;
      }
    }

    const payload = {
      title: cleanTitle,
      summary: cleanSummary,
      content: cleanContent,
      cover_image_url: coverImageUrl.trim() || null,
      tags,
      status: targetStatus,
      kind,
      paper: isResearch
        ? {
            paper_type: paperType,
            authors,
            venue: venue.trim() || null,
            paper_url: paperUrl.trim(),
          }
        : null,
    };

    setSaving(true);
    try {
      const saved = editId
        ? await publicationsApi.update(token, editId, payload)
        : await publicationsApi.create(token, payload);

      if (!editId && typeof window !== "undefined") {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      }

      if (saved.status === "published") {
        const dest = saved.kind === "research_paper" ? `/research/${saved.slug}` : `/articles/${saved.slug}`;
        router.push(dest);
        return;
      }

      setCurrentStatus(saved.status);
      setRejectionReason(saved.rejection_reason ?? null);
      if (saved.status === "pending_review") {
        setNotice("Submitted for admin review. Once approved, it will appear on /research.");
      } else {
        setNotice("Draft saved.");
      }
      if (!editId) {
        router.replace(`/write/${saved.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save publication.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSstSignIn() {
    setError("");
    const result = await googleSignIn(() =>
      signInWithPopup(getFirebaseAuth(), googleProvider()),
    );
    if (result.error) setError(result.error);
  }

  if (authLoading) {
    return (
      <div className={styles.page}>
        <p style={{ color: "var(--ink-3)" }}>Checking your session…</p>
      </div>
    );
  }

  if (!user || !sstAllowed) {
    return (
      <div className={styles.page}>
        <section className={styles.gateCard}>
          <h2>SST Account Required</h2>
          <p>
            {user
              ? `You're signed in as ${user.email}. Publishing articles or research work requires a verified @sst.scaler.com or @scaler.com account.`
              : "Sign in with your @sst.scaler.com Google account to write articles or submit research work."}
          </p>
          {error && <div className={`${styles.notice} ${styles.errorNotice}`}>{error}</div>}
          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
            {user ? (
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={async () => {
                  await signOut();
                  await handleSstSignIn();
                }}
              >
                Switch to SST Google Account
              </button>
            ) : (
              <button type="button" className={styles.primaryBtn} onClick={() => void handleSstSignIn()}>
                Sign in with SST Google
              </button>
            )}
            <Link href="/articles" className={styles.secondaryBtn}>
              Browse Articles
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const isResearch = kind === "research_paper";
  const alreadyPublishedResearch = isResearch && currentStatus === "published";

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <h1 className={styles.heading}>
          {editId ? "Edit Publication" : "Write for Reinforce"}
        </h1>
        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabBtn} ${tab === "compose" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("compose")}
          >
            Composer
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${tab === "mine" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("mine")}
          >
            My Posts
          </button>
        </div>
      </div>

      {tab === "mine" ? (
        <section>
          {loadingMine ? (
            <p style={{ color: "var(--ink-3)" }}>Loading your posts…</p>
          ) : myPosts.length === 0 ? (
            <p style={{ color: "var(--ink-3)" }}>You haven&rsquo;t written any articles or research posts yet.</p>
          ) : (
            <div className={styles.myPostsList}>
              {myPosts.map((post) => (
                <div key={post.id} className={styles.myPostCard}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span className={styles.statusBadge}>
                        {post.kind === "research_paper"
                          ? post.paper?.paper_type === "preprint"
                            ? "Preprint"
                            : "Research Paper"
                          : "Article"}
                      </span>
                      <span
                        className={`${styles.statusBadge} ${
                          post.status === "published"
                            ? styles.statusPublished
                            : post.status === "pending_review"
                              ? styles.statusPending
                              : post.status === "rejected"
                                ? styles.statusRejected
                                : ""
                        }`}
                      >
                        {post.status.replace("_", " ")}
                      </span>
                    </div>
                    <h3 style={{ marginTop: "0.45rem", fontSize: "1.05rem", color: "var(--ink)" }}>
                      {post.title}
                    </h3>
                    {post.status === "rejected" && post.rejection_reason && (
                      <p className={styles.rejectionBox}>
                        Admin feedback: {post.rejection_reason}
                      </p>
                    )}
                  </div>
                  <div className={styles.actions}>
                    {post.status === "published" && (
                      <Link
                        href={
                          post.kind === "research_paper"
                            ? `/research/${post.slug}`
                            : `/articles/${post.slug}`
                        }
                        className={styles.secondaryBtn}
                      >
                        View
                      </Link>
                    )}
                    <Link href={`/write/${post.id}`} className={styles.primaryBtn}>
                      Edit
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : loadingPost ? (
        <p style={{ color: "var(--ink-3)" }}>Loading post…</p>
      ) : (
        <>
          {error && <div role="alert" className={`${styles.notice} ${styles.errorNotice}`}>{error}</div>}
          {notice && <div className={`${styles.notice} ${styles.successNotice}`}>{notice}</div>}
          {currentStatus === "rejected" && rejectionReason && (
            <div className={`${styles.notice} ${styles.errorNotice}`}>
              <strong>Admin feedback:</strong> {rejectionReason}
            </div>
          )}

          <div className={styles.metaGrid}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Publication Type</span>
              <select
                className={styles.select}
                value={kind}
                onChange={(e) => setKind(e.target.value as ArticleKind)}
              >
                <option value="article">Article / Blog (publishes immediately)</option>
                <option value="research_paper">Research (requires admin approval)</option>
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Tags (comma-separated, up to 10)</span>
              <input
                className={styles.input}
                placeholder="transformers, vision, llm, rl"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
              />
            </label>
          </div>

          {isResearch && (
            <div className={styles.researchBox}>
              <p className={styles.researchHint}>
                {alreadyPublishedResearch
                  ? "This research post is published. Your edits stay live with admin moderation."
                  : "Research submissions enter a review queue and go live on /research once approved by an admin."}
              </p>
              <div className={styles.metaGrid}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Research Category</span>
                  <select
                    className={styles.select}
                    value={paperType}
                    onChange={(e) => setPaperType(e.target.value as PaperCategory)}
                  >
                    <option value="paper">Paper (Published / Peer-reviewed)</option>
                    <option value="preprint">Preprint (arXiv / Working Paper)</option>
                  </select>
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Authors (comma-separated)</span>
                  <input
                    className={styles.input}
                    required
                    placeholder="Ada Rao, Vik Iyer"
                    value={authorsInput}
                    onChange={(e) => setAuthorsInput(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Venue / Server (optional)</span>
                  <input
                    className={styles.input}
                    placeholder="NeurIPS 2026 Workshop / arXiv"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Paper / Preprint URL</span>
                  <input
                    className={styles.input}
                    type="url"
                    required
                    placeholder="https://arxiv.org/abs/..."
                    value={paperUrl}
                    onChange={(e) => setPaperUrl(e.target.value)}
                  />
                </label>
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: "0.9rem" }}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Title</span>
              <input
                className={styles.input}
                required
                minLength={3}
                maxLength={200}
                placeholder={isResearch ? "Sparse Attention Mechanisms for Long-Context Reasoning" : "Understanding FlashAttention from First Principles"}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Summary (shown on cards &amp; search results)</span>
              <textarea
                className={styles.textarea}
                rows={2}
                required
                minLength={10}
                maxLength={500}
                placeholder="A concise 1-2 sentence overview of what readers will learn…"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
              />
            </label>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Cover Image (optional, used for OpenGraph social preview)</span>
              <div className={styles.coverRow}>
                <input
                  className={styles.input}
                  style={{ flex: 1, minWidth: 220 }}
                  type="url"
                  placeholder="https://… or upload an image"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                />
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleCoverUpload(file);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={uploadingImage}
                  onClick={() => coverInputRef.current?.click()}
                >
                  {uploadingImage ? "Uploading…" : "Upload Cover"}
                </button>
              </div>
              {coverImageUrl && isSafeHttpUrl(coverImageUrl) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={coverImageUrl} alt="Cover preview" className={styles.coverPreview} />
              )}
            </div>
          </div>

          <div className={styles.editorShell}>
            <div className={styles.toolbar}>
              <div className={styles.toolGroup}>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("\n## ", "", "Section heading")}>
                  H2
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("**", "**", "bold")}>
                  B
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("*", "*", "italic")}>
                  I
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("[", "](https://)", "link text")}>
                  Link
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("\n```python\n", "\n```\n", "# code")}>
                  Code
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("\n$$\n", "\n$$\n", "\\text{Softmax}(x_i) = \\frac{e^{x_i}}{\\sum_j e^{x_j}}")}>
                  Math $$
                </button>
                <button type="button" className={styles.toolBtn} onClick={() => insertAtCursor("\n<details>\n<summary>Expand details</summary>\n\n", "\n\n</details>\n", "Hidden explanation")}>
                  Details
                </button>
                <button
                  type="button"
                  className={styles.toolBtn}
                  onClick={() => insertAtCursor(INTERACTIVE_TEMPLATE)}
                  title="Insert sandboxed interactive HTML/CSS/JS visualizer"
                >
                  + Interactive HTML
                </button>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleInlineImageUpload(file);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className={styles.toolBtn}
                  disabled={uploadingImage}
                  onClick={() => imageInputRef.current?.click()}
                >
                  {uploadingImage ? "Uploading…" : "+ Image"}
                </button>
              </div>

              <div className={styles.viewSwitch} role="group" aria-label="Editor view mode">
                <button type="button" data-active={viewMode === "write"} onClick={() => setViewMode("write")}>
                  Write
                </button>
                <button type="button" data-active={viewMode === "split"} onClick={() => setViewMode("split")}>
                  Split
                </button>
                <button type="button" data-active={viewMode === "preview"} onClick={() => setViewMode("preview")}>
                  Preview
                </button>
              </div>
            </div>

            <div className={viewMode === "split" ? styles.panes : styles.panesSingle}>
              {viewMode !== "preview" && (
                <textarea
                  ref={textareaRef}
                  className={styles.editorTextarea}
                  placeholder="Write in Markdown… Supports LaTeX ($...$ / $$...$$), GFM tables, safe HTML (<details>, <figure>), and ```html-embed blocks for interactive visualizers. Paste or drop images directly!"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onPaste={(e) => {
                    const img = Array.from(e.clipboardData.files).find((f) =>
                      f.type.startsWith("image/"),
                    );
                    if (img) {
                      e.preventDefault();
                      void handleInlineImageUpload(img);
                    }
                  }}
                  onDrop={(e) => {
                    const img = Array.from(e.dataTransfer.files).find((f) =>
                      f.type.startsWith("image/"),
                    );
                    if (img) {
                      e.preventDefault();
                      void handleInlineImageUpload(img);
                    }
                  }}
                />
              )}
              {viewMode !== "write" && (
                <div className={styles.previewPane}>
                  {content.trim() ? (
                    <RichArticleRenderer content={content} />
                  ) : (
                    <p style={{ color: "var(--ink-4)", fontStyle: "italic" }}>
                      Live preview appears here as you write…
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className={styles.footerBar}>
            <span style={{ color: "var(--ink-3)", fontSize: "0.84rem" }}>
              Markdown · LaTeX · Safe HTML · Sandboxed <code>html-embed</code>
            </span>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={saving}
                onClick={() => void handleSubmit("draft")}
              >
                {saving ? "Saving…" : "Save Draft"}
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={saving}
                onClick={() =>
                  void handleSubmit(
                    isResearch && !alreadyPublishedResearch ? "pending_review" : "published",
                  )
                }
              >
                {saving
                  ? "Submitting…"
                  : isResearch
                    ? alreadyPublishedResearch
                      ? "Save Changes"
                      : "Submit for Review"
                    : editId && currentStatus === "published"
                      ? "Save Changes"
                      : "Publish Article"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
