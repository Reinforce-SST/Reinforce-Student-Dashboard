"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  isSafeHttpUrl,
  publicationsApi,
  type ArticleKind,
  type BlogStatus,
  type PublicationDetail,
  type PublicationSummary,
} from "@/lib/publications";
import AuthorChip from "@/components/articles/AuthorChip";
import RichArticleRenderer from "@/components/articles/RichArticleRenderer";
import styles from "./AdminPublicationsPanel.module.css";

export default function AdminPublicationsPanel({ token }: { token: string }) {
  const [subTab, setSubTab] = useState<"queue" | "manage">("queue");
  const [pendingItems, setPendingItems] = useState<PublicationSummary[]>([]);
  const [items, setItems] = useState<PublicationSummary[]>([]);
  const [kindFilter, setKindFilter] = useState<ArticleKind | "all">("all");
  const [statusFilter, setStatusFilter] = useState<BlogStatus>("published");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Rejection modal/inline state
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Preview modal state
  const [previewPost, setPreviewPost] = useState<PublicationDetail | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const loadPending = useCallback(async () => {
    try {
      const res = await publicationsApi.list({
        status: "pending_review",
        pageSize: 50,
        token,
      });
      setPendingItems(res.items);
    } catch {
      // ignore
    }
  }, [token]);

  const loadManaged = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await publicationsApi.list({
        kind: kindFilter === "all" ? undefined : kindFilter,
        status: statusFilter,
        search: search.trim() || undefined,
        pageSize: 50,
        token,
      });
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load publications.");
    } finally {
      setLoading(false);
    }
  }, [kindFilter, statusFilter, search, token]);

  useEffect(() => {
    void loadPending();
  }, [loadPending]);

  useEffect(() => {
    if (subTab === "manage") {
      void loadManaged();
    } else {
      setLoading(false);
    }
  }, [subTab, loadManaged]);

  async function openPreview(id: string) {
    setLoadingPreview(true);
    setError("");
    try {
      const detail = await publicationsApi.get(id, { token, trackView: false });
      setPreviewPost(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load preview.");
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleReview(
    id: string,
    action: "approve" | "reject" | "archive" | "publish",
    reason?: string,
  ) {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await publicationsApi.review(token, id, { action, reason });
      setRejectingId(null);
      setRejectReason("");
      if (previewPost?.id === id) setPreviewPost(null);
      setNotice(
        action === "approve" || action === "publish"
          ? "Post approved and published."
          : action === "reject"
            ? "Submission rejected with feedback."
            : "Post archived.",
      );
      await Promise.all([loadPending(), subTab === "manage" ? loadManaged() : Promise.resolve()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Moderation action failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string, title: string) {
    if (typeof window !== "undefined" && !window.confirm(`Permanently delete “${title}”?`)) {
      return;
    }
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await publicationsApi.delete(token, id);
      if (previewPost?.id === id) setPreviewPost(null);
      setNotice(`Deleted “${title}”.`);
      await Promise.all([loadPending(), subTab === "manage" ? loadManaged() : Promise.resolve()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusyId(null);
    }
  }

  const activeList = subTab === "queue" ? pendingItems : items;

  return (
    <section className={styles.panel}>
      <div className={styles.header}>
        <div>
          <h2>Articles &amp; Research Moderation</h2>
          <p className={styles.subtext}>
            Approve or reject research submissions and moderate all public articles &amp; papers.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link href="/write?kind=article" className={styles.secondaryBtn}>
            + Write Article
          </Link>
          <Link href="/write?kind=research_paper" className={styles.primaryBtn}>
            + Publish Research
          </Link>
        </div>
      </div>

      <div className={styles.tabs}>
        <button
          type="button"
          className={`${styles.tabBtn} ${subTab === "queue" ? styles.tabBtnActive : ""}`}
          onClick={() => setSubTab("queue")}
        >
          Research Review Queue ({pendingItems.length})
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${subTab === "manage" ? styles.tabBtnActive : ""}`}
          onClick={() => setSubTab("manage")}
        >
          All Articles &amp; Research
        </button>
      </div>

      {error && <div role="alert" className={styles.error}>{error}</div>}
      {notice && <div className={styles.notice}>{notice}</div>}

      {subTab === "manage" && (
        <div className={styles.filters}>
          <div className={styles.selectWrap}>
            <select
              className={styles.select}
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as ArticleKind | "all")}
              aria-label="Filter by publication kind"
            >
              <option value="all">All kinds</option>
              <option value="article">Articles</option>
              <option value="research_paper">Research (Papers &amp; Preprints)</option>
            </select>
          </div>
          <div className={styles.selectWrap}>
            <select
              className={styles.select}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as BlogStatus)}
              aria-label="Filter by status"
            >
              <option value="published">Published</option>
              <option value="pending_review">Pending Review</option>
              <option value="draft">Drafts</option>
              <option value="rejected">Rejected</option>
              <option value="archived">Archived</option>
            </select>
          </div>
          <input
            type="search"
            className={styles.search}
            placeholder="Search title, author, tags…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {loading ? (
        <p className={styles.muted}>Loading…</p>
      ) : activeList.length === 0 ? (
        <p className={styles.muted}>
          {subTab === "queue"
            ? "No pending research submissions right now."
            : "No publications match this filter."}
        </p>
      ) : (
        <div className={styles.list}>
          {activeList.map((post) => {
            const isResearch = post.kind === "research_paper";
            const publicHref = isResearch ? `/research/${post.slug}` : `/articles/${post.slug}`;
            const isBusy = busyId === post.id;

            return (
              <div key={post.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <div className={styles.badges}>
                    <span className={styles.kindBadge}>
                      {isResearch
                        ? post.paper?.paper_type === "preprint"
                          ? "Preprint"
                          : "Paper"
                        : "Article"}
                    </span>
                    <span className={styles.statusBadge}>{post.status.replace("_", " ")}</span>
                  </div>
                  <AuthorChip
                    uid={post.author_uid}
                    name={post.author_name}
                    avatar={post.author_avatar}
                    isSst
                    className={styles.authorChip}
                  />
                </div>

                <h3 className={styles.title}>{post.title}</h3>
                <p className={styles.summary}>{post.summary}</p>

                {isResearch && post.paper && (
                  <div className={styles.paperMeta}>
                    <span>Authors: {post.paper.authors.join(", ")}</span>
                    {post.paper.venue && <span>· Venue: {post.paper.venue}</span>}
                    {isSafeHttpUrl(post.paper.paper_url) && (
                      <a
                        href={post.paper.paper_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.paperLink}
                      >
                        Paper URL ↗
                      </a>
                    )}
                  </div>
                )}

                {post.tags.length > 0 && (
                  <div className={styles.tags}>
                    {post.tags.map((tag) => (
                      <span key={tag} className={styles.tag}>
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                {rejectingId === post.id && (
                  <div className={styles.rejectBox}>
                    <textarea
                      className={styles.rejectInput}
                      rows={2}
                      placeholder="Explain what needs to be updated before approval…"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                    />
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.dangerBtn}
                        disabled={isBusy || !rejectReason.trim()}
                        onClick={() => void handleReview(post.id, "reject", rejectReason.trim())}
                      >
                        Confirm Reject
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => {
                          setRejectingId(null);
                          setRejectReason("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={loadingPreview}
                    onClick={() => void openPreview(post.id)}
                  >
                    Preview
                  </button>
                  {post.status === "published" && (
                    <Link href={publicHref} className={styles.secondaryBtn} target="_blank">
                      Open Public ↗
                    </Link>
                  )}
                  <Link href={`/write/${post.id}`} className={styles.secondaryBtn}>
                    Edit
                  </Link>
                  {(post.status === "pending_review" || post.status === "rejected" || post.status === "archived" || post.status === "draft") && (
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={isBusy}
                      onClick={() => void handleReview(post.id, "approve")}
                    >
                      {post.status === "pending_review" ? "Approve & Publish" : "Publish"}
                    </button>
                  )}
                  {post.status === "pending_review" && rejectingId !== post.id && (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      disabled={isBusy}
                      onClick={() => {
                        setRejectingId(post.id);
                        setRejectReason("");
                      }}
                    >
                      Reject
                    </button>
                  )}
                  {post.status === "published" && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={isBusy}
                      onClick={() => void handleReview(post.id, "archive")}
                    >
                      Unpublish / Archive
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    disabled={isBusy}
                    onClick={() => void handleDelete(post.id, post.title)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewPost && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewPost.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewPost(null);
          }}
        >
          <div className={styles.modal}>
            <div className={styles.modalHead}>
              <h3>{previewPost.title}</h3>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setPreviewPost(null)}
              >
                Close
              </button>
            </div>
            <div className={styles.modalBody}>
              <RichArticleRenderer content={previewPost.content} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
