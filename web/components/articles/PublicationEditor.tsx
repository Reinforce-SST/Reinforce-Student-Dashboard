"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  type ExternalLink,
  type PaperCategory,
  type PublicationSummary,
} from "@/lib/publications";
import {
  CloseIcon,
  detectPlatform,
  LINK_PRESETS,
  PlatformIcon,
} from "./PlatformIcons";
import RichArticleRenderer from "./RichArticleRenderer";
import styles from "./PublicationEditor.module.css";

const DRAFT_STORAGE_KEY = "reinforce:publications:draft:v2";

const INTERACTIVE_TEMPLATE = `\n\`\`\`html-embed\n<!-- height: 320; caption: Interactive softmax temperature visualizer -->\n<div style="display:grid;gap:10px;max-width:460px;margin:0 auto;">\n  <label style="display:flex;justify-content:space-between;font-size:13px;">\n    <span>Temperature (T)</span>\n    <strong id="t-val">1.0</strong>\n  </label>\n  <input id="temp" type="range" min="0.2" max="2.5" step="0.1" value="1.0" />\n  <div id="bars" style="display:grid;gap:8px;margin-top:6px;"></div>\n</div>\n<script>\n  const logits = [2.4, 1.3, 0.4, -0.5];\n  const labels = ["Transformer", "CNN", "RNN", "MLP"];\n  const slider = document.getElementById("temp");\n  const tVal = document.getElementById("t-val");\n  const bars = document.getElementById("bars");\n  function render() {\n    const T = parseFloat(slider.value);\n    tVal.textContent = T.toFixed(1);\n    const exps = logits.map(z => Math.exp(z / T));\n    const sum = exps.reduce((a, b) => a + b, 0);\n    bars.innerHTML = exps.map((e, i) => {\n      const p = (e / sum) * 100;\n      return \`<div><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>\${labels[i]}</span><span>\${p.toFixed(1)}%</span></div><div style="height:10px;background:#262626;border-radius:999px;overflow:hidden;"><div style="width:\${p}%;height:100%;background:#e5b731;"></div></div></div>\`;\n    }).join("");\n  }\n  slider.addEventListener("input", render);\n  render();\n</script>\n\`\`\`\n`;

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
  const [settingsOpen, setSettingsOpen] = useState(true);

  // Core post state
  const [kind, setKind] = useState<ArticleKind>(initialKind);
  const [paperType, setPaperType] = useState<PaperCategory>("paper");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [externalLinks, setExternalLinks] = useState<ExternalLink[]>([]);
  const [linkLabelDraft, setLinkLabelDraft] = useState("");
  const [linkUrlDraft, setLinkUrlDraft] = useState("");

  // Research metadata
  const [authorsInput, setAuthorsInput] = useState("");
  const [venue, setVenue] = useState("");
  const [paperUrl, setPaperUrl] = useState("");

  const [currentStatus, setCurrentStatus] = useState<BlogStatus | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);

  const [loadingPost, setLoadingPost] = useState(Boolean(editId));
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [autosaveLabel, setAutosaveLabel] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [myPosts, setMyPosts] = useState<PublicationSummary[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const wordCount = useMemo(() => {
    const words = content.trim().match(/\S+/g);
    return words ? words.length : 0;
  }, [content]);
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

  // Restore local autosave for new posts
  useEffect(() => {
    if (editId || typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as {
        title?: string;
        summary?: string;
        content?: string;
        tags?: string[];
        coverImageUrl?: string;
        externalLinks?: ExternalLink[];
      };
      if (parsed.title) setTitle(parsed.title);
      if (parsed.summary) setSummary(parsed.summary);
      if (parsed.content) setContent(parsed.content);
      if (Array.isArray(parsed.tags)) setTags(parsed.tags);
      if (parsed.coverImageUrl) setCoverImageUrl(parsed.coverImageUrl);
      if (Array.isArray(parsed.externalLinks)) setExternalLinks(parsed.externalLinks);
    } catch {
      // ignore corrupted localStorage
    }
  }, [editId]);

  useEffect(() => {
    if (editId || typeof window === "undefined") return;
    if (!title && !summary && !content) return;
    const handle = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({ title, summary, content, tags, coverImageUrl, externalLinks }),
        );
        setAutosaveLabel("Draft saved locally");
      } catch {
        // ignore quota errors
      }
    }, 600);
    return () => window.clearTimeout(handle);
  }, [editId, title, summary, content, tags, coverImageUrl, externalLinks]);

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
        setTags(post.tags ?? []);
        setExternalLinks(post.external_links ?? []);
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

  function handleEditorKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      insertAtCursor("**", "**", "bold");
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      insertAtCursor("*", "*", "italic");
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      insertAtCursor("[", "](https://)", "link text");
    } else if (e.key === "Tab") {
      e.preventDefault();
      insertAtCursor("  ");
    }
  }

  function commitTag(raw: string) {
    const cleaned = raw.trim().toLowerCase().replace(/^#+/, "");
    if (!cleaned || tags.includes(cleaned) || tags.length >= 10) return;
    setTags((prev) => [...prev, cleaned]);
    setTagDraft("");
  }

  function addExternalLink() {
    const label = linkLabelDraft.trim();
    const url = linkUrlDraft.trim();
    if (!label || !url) return;
    if (!isSafeHttpUrl(url)) {
      setError("External link URL must start with http:// or https://.");
      return;
    }
    if (externalLinks.length >= 8) {
      setError("You can attach up to 8 external links.");
      return;
    }
    setError("");
    setExternalLinks((prev) => [...prev, { label, url }]);
    setLinkLabelDraft("");
    setLinkUrlDraft("");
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
      setError("Summary must be at least 10 characters (used for cards and SEO).");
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

    // Commit any unfinished tag draft
    const finalTags = [...tags];
    if (tagDraft.trim()) {
      const extra = tagDraft.trim().toLowerCase().replace(/^#+/, "");
      if (extra && !finalTags.includes(extra) && finalTags.length < 10) {
        finalTags.push(extra);
      }
    }

    const isResearch = kind === "research_paper";
    const authors = authorsInput
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);

    if (isResearch) {
      if (authors.length === 0) {
        setError("Research posts require at least one author.");
        setSettingsOpen(true);
        return;
      }
      if (!isSafeHttpUrl(paperUrl.trim())) {
        setError("Primary paper link must be a valid http(s) URL (e.g. arXiv, OpenReview, PDF).");
        setSettingsOpen(true);
        return;
      }
    }

    const payload = {
      title: cleanTitle,
      summary: cleanSummary,
      content: cleanContent,
      cover_image_url: coverImageUrl.trim() || null,
      tags: finalTags,
      external_links: externalLinks,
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
        <p className={styles.muted}>Checking your session…</p>
      </div>
    );
  }

  if (!user || !sstAllowed) {
    return (
      <div className={styles.page}>
        <section className={styles.gateCard}>
          <span className={styles.gateEyebrow}>Reinforce Studio</span>
          <h2>SST Account Required</h2>
          <p>
            {user
              ? `You're signed in as ${user.email}. Publishing articles or research work requires a verified @sst.scaler.com or @scaler.com account.`
              : "Sign in with your @sst.scaler.com Google account to publish articles or submit research papers."}
          </p>
          {error && <div className={`${styles.notice} ${styles.errorNotice}`}>{error}</div>}
          <div className={styles.gateActions}>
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
  const presets = LINK_PRESETS[kind];

  return (
    <div className={styles.page}>
      {/* Sticky Studio Bar */}
      <div className={styles.studioBar}>
        <div className={styles.studioLeft}>
          <div className={styles.tabs}>
            <button
              type="button"
              className={`${styles.tabBtn} ${tab === "compose" ? styles.tabBtnActive : ""}`}
              onClick={() => setTab("compose")}
            >
              {editId ? "Editing" : "Composer"}
            </button>
            <button
              type="button"
              className={`${styles.tabBtn} ${tab === "mine" ? styles.tabBtnActive : ""}`}
              onClick={() => setTab("mine")}
            >
              My Posts
            </button>
          </div>
          {tab === "compose" && (
            <span className={styles.liveStats}>
              {wordCount} words · {readingMinutes} min read
              {autosaveLabel ? ` · ${autosaveLabel}` : ""}
            </span>
          )}
        </div>

        {tab === "compose" && !loadingPost && (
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
        )}
      </div>

      {tab === "mine" ? (
        <section className={styles.mineSection}>
          {loadingMine ? (
            <p className={styles.muted}>Loading your posts…</p>
          ) : myPosts.length === 0 ? (
            <div className={styles.emptyMine}>
              <p>You haven&rsquo;t written any articles or research posts yet.</p>
              <button type="button" className={styles.primaryBtn} onClick={() => setTab("compose")}>
                Start writing
              </button>
            </div>
          ) : (
            <div className={styles.myPostsList}>
              {myPosts.map((post) => (
                <div key={post.id} className={styles.myPostCard}>
                  <div>
                    <div className={styles.myPostBadges}>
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
                    <h3 className={styles.myPostTitle}>{post.title}</h3>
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
                        View Live ↗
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
        <p className={styles.muted}>Loading post…</p>
      ) : (
        <>
          {error && <div role="alert" className={`${styles.notice} ${styles.errorNotice}`}>{error}</div>}
          {notice && <div className={`${styles.notice} ${styles.successNotice}`}>{notice}</div>}
          {currentStatus === "rejected" && rejectionReason && (
            <div className={`${styles.notice} ${styles.errorNotice}`}>
              <strong>Admin feedback:</strong> {rejectionReason}
            </div>
          )}

          {/* Editorial Title + Summary */}
          <div className={styles.titleBlock}>
            <div className={styles.kindSwitch} role="group" aria-label="Publication type">
              <button
                type="button"
                className={`${styles.kindBtn} ${kind === "article" ? styles.kindBtnActive : ""}`}
                onClick={() => setKind("article")}
              >
                Article / Blog
                <span className={styles.kindSub}>Publishes immediately</span>
              </button>
              <button
                type="button"
                className={`${styles.kindBtn} ${kind === "research_paper" ? styles.kindBtnActive : ""}`}
                onClick={() => {
                  setKind("research_paper");
                  setSettingsOpen(true);
                }}
              >
                Research Work
                <span className={styles.kindSub}>Paper or Preprint · Admin review</span>
              </button>
            </div>

            <input
              className={styles.titleInput}
              required
              minLength={3}
              maxLength={200}
              placeholder={
                isResearch
                  ? "Untitled research paper or preprint…"
                  : "Untitled article…"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />

            <div className={styles.summaryWrap}>
              <textarea
                className={styles.summaryInput}
                rows={2}
                required
                minLength={10}
                maxLength={500}
                placeholder="Add a concise summary (shown on cards and Google search snippets)…"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
              />
              <span className={styles.charCount}>{summary.length}/500</span>
            </div>
          </div>

          {/* Collapsible Metadata, Research Details, Tags, External Links & Cover */}
          <div className={styles.settingsCard}>
            <button
              type="button"
              className={styles.settingsToggle}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((o) => !o)}
            >
              <span>
                Post Metadata, Tags &amp; External Links
                {isResearch ? " · Research Details Required" : ""}
              </span>
              <span className={styles.toggleChevron}>{settingsOpen ? "Hide ▲" : "Configure ▼"}</span>
            </button>

            {settingsOpen && (
              <div className={styles.settingsBody}>
                {isResearch && (
                  <div className={styles.researchBox}>
                    <div className={styles.researchTop}>
                      <span className={styles.sectionLabel}>Research Category</span>
                      <div className={styles.pillToggle}>
                        <button
                          type="button"
                          data-active={paperType === "paper"}
                          onClick={() => setPaperType("paper")}
                        >
                          Published Paper
                        </button>
                        <button
                          type="button"
                          data-active={paperType === "preprint"}
                          onClick={() => setPaperType("preprint")}
                        >
                          Preprint
                        </button>
                      </div>
                    </div>
                    <p className={styles.researchHint}>
                      {alreadyPublishedResearch
                        ? "This research post is live. Edits stay published with admin moderation."
                        : "Research submissions enter the admin review queue before appearing on /research."}
                    </p>
                    <div className={styles.metaGrid}>
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>Authors (comma-separated) *</span>
                        <input
                          className={styles.input}
                          required
                          placeholder="Ada Rao, Vik Iyer"
                          value={authorsInput}
                          onChange={(e) => setAuthorsInput(e.target.value)}
                        />
                      </label>
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>Venue / Server</span>
                        <input
                          className={styles.input}
                          placeholder="NeurIPS 2026 Workshop / arXiv"
                          value={venue}
                          onChange={(e) => setVenue(e.target.value)}
                        />
                      </label>
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>Primary Paper / Preprint URL *</span>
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

                {/* Tags chip input */}
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>Tags ({tags.length}/10) — press Enter to add</span>
                  <div className={styles.tagChipBox}>
                    {tags.map((tag) => (
                      <span key={tag} className={styles.tagChip}>
                        #{tag}
                        <button
                          type="button"
                          aria-label={`Remove ${tag}`}
                          onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                        >
                          <CloseIcon size={12} />
                        </button>
                      </span>
                    ))}
                    {tags.length < 10 && (
                      <input
                        className={styles.tagInlineInput}
                        placeholder={tags.length === 0 ? "transformers, llm, vision…" : "Add tag…"}
                        value={tagDraft}
                        onChange={(e) => setTagDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            commitTag(tagDraft);
                          } else if (e.key === "Backspace" && !tagDraft && tags.length > 0) {
                            setTags((prev) => prev.slice(0, -1));
                          }
                        }}
                        onBlur={() => {
                          if (tagDraft.trim()) commitTag(tagDraft);
                        }}
                      />
                    )}
                  </div>
                </div>

                {/* External links builder */}
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>
                    External Links ({externalLinks.length}/8) — {isResearch ? "arXiv, GitHub Code, Hugging Face, OpenReview, Slides…" : "Medium, GitHub, Colab, Kaggle, Substack, Live Demo…"}
                  </span>
                  <div className={styles.presetRow}>
                    {presets.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={styles.presetChip}
                        onClick={() => setLinkLabelDraft(preset.label)}
                      >
                        <PlatformIcon platform={detectPlatform("", preset.label)} size={13} />
                        <span>+ {preset.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className={styles.linkAdder}>
                    <input
                      className={styles.input}
                      style={{ maxWidth: 180 }}
                      placeholder="Label (e.g. Medium)"
                      value={linkLabelDraft}
                      onChange={(e) => setLinkLabelDraft(e.target.value)}
                    />
                    <input
                      className={styles.input}
                      style={{ flex: 1, minWidth: 200 }}
                      type="url"
                      placeholder="https://..."
                      value={linkUrlDraft}
                      onChange={(e) => setLinkUrlDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addExternalLink();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={!linkLabelDraft.trim() || !linkUrlDraft.trim()}
                      onClick={addExternalLink}
                    >
                      Add Link
                    </button>
                  </div>
                  {externalLinks.length > 0 && (
                    <div className={styles.linksList}>
                      {externalLinks.map((item, idx) => (
                        <div key={`${item.url}-${idx}`} className={styles.linkItem}>
                          <PlatformIcon platform={detectPlatform(item.url, item.label)} size={14} />
                          <strong>{item.label}</strong>
                          <span className={styles.linkUrlPreview}>{item.url}</span>
                          <button
                            type="button"
                            className={styles.linkRemove}
                            aria-label={`Remove ${item.label}`}
                            onClick={() =>
                              setExternalLinks((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <CloseIcon size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Cover image */}
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>Cover Image (optional, used for cards &amp; OpenGraph social preview)</span>
                  <div className={styles.coverRow}>
                    <input
                      className={styles.input}
                      style={{ flex: 1, minWidth: 220 }}
                      type="url"
                      placeholder="https://… or upload PNG / JPG / WebP"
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
                    {coverImageUrl && (
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => setCoverImageUrl("")}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {coverImageUrl && isSafeHttpUrl(coverImageUrl) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={coverImageUrl} alt="Cover preview" className={styles.coverPreview} />
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Markdown + Preview Workspace */}
          <div className={styles.editorShell}>
            <div className={styles.toolbar}>
              <div className={styles.toolGroup}>
                <button type="button" className={styles.toolBtn} title="Heading 2" onClick={() => insertAtCursor("\n## ", "", "Section heading")}>
                  H2
                </button>
                <button type="button" className={styles.toolBtn} title="Heading 3" onClick={() => insertAtCursor("\n### ", "", "Subheading")}>
                  H3
                </button>
                <button type="button" className={styles.toolBtn} title="Bold (Ctrl+B)" onClick={() => insertAtCursor("**", "**", "bold")}>
                  <strong>B</strong>
                </button>
                <button type="button" className={styles.toolBtn} title="Italic (Ctrl+I)" onClick={() => insertAtCursor("*", "*", "italic")}>
                  <em>I</em>
                </button>
                <button type="button" className={styles.toolBtn} title="Link (Ctrl+K)" onClick={() => insertAtCursor("[", "](https://)", "link text")}>
                  Link
                </button>
                <button type="button" className={styles.toolBtn} title="Quote" onClick={() => insertAtCursor("\n> ", "", "Key takeaway")}>
                  Quote
                </button>
                <button type="button" className={styles.toolBtn} title="Code Block" onClick={() => insertAtCursor("\n```python\n", "\n```\n", "# code")}>
                  Code
                </button>
                <button type="button" className={styles.toolBtn} title="LaTeX Block" onClick={() => insertAtCursor("\n$$\n", "\n$$\n", "\\text{Softmax}(x_i) = \\frac{e^{x_i}}{\\sum_j e^{x_j}}")}>
                  Math $$
                </button>
                <button type="button" className={styles.toolBtn} title="Collapsible section" onClick={() => insertAtCursor("\n<details>\n<summary>Expand details</summary>\n\n", "\n\n</details>\n", "Hidden proof or appendix")}>
                  Details
                </button>
                <button
                  type="button"
                  className={`${styles.toolBtn} ${styles.toolBtnAccent}`}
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
                  onKeyDown={handleEditorKeyDown}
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
                    <p className={styles.previewEmpty}>
                      Live preview appears here as you write — try adding <code>$$E = mc^2$$</code> or an interactive HTML block.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
