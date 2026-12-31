"use client";

import { useCallback, useEffect, useState } from "react";
import { signInWithPopup } from "firebase/auth";
import { getFirebaseAuth, googleProvider } from "@/lib/firebase";
import { googleSignIn } from "@/lib/auth-flow";
import { useAuth } from "@/lib/useAuth";
import {
  publicationsApi,
  type PublicationComment,
} from "@/lib/publications";
import AuthorChip from "./AuthorChip";
import { CommentIcon, EyeIcon, HeartIcon } from "./PlatformIcons";
import styles from "./PublicationEngagement.module.css";

function formatRelative(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function PublicationEngagement({
  blogId,
  slug,
  initialUpvotes,
  initialCommentsCount,
  initialViews,
}: {
  blogId: string;
  slug: string;
  initialUpvotes: number;
  initialCommentsCount: number;
  initialViews: number;
}) {
  const { user, token, signOut } = useAuth();
  const [isAdmin, setIsAdmin] = useState(false);
  const [upvotes, setUpvotes] = useState(initialUpvotes);
  const [isUpvoted, setIsUpvoted] = useState(false);
  const [upvoting, setUpvoting] = useState(false);
  const [views, setViews] = useState(initialViews);

  const [comments, setComments] = useState<PublicationComment[]>([]);
  const [totalComments, setTotalComments] = useState(initialCommentsCount);
  const [loadingComments, setLoadingComments] = useState(true);

  const [newComment, setNewComment] = useState("");
  const [replyingTo, setReplyingTo] = useState<{ parentId: string; name: string } | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState("");
  const [actionError, setActionError] = useState("");

  // Track a single view per browser session so SSR doesn't inflate counts.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = `reinforce:viewed:${blogId}`;
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, "1");
    void publicationsApi.recordView(slug).then((res) => {
      if (res.ok) setViews((v) => v + 1);
    });
  }, [blogId, slug]);

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      return;
    }
    let active = true;
    user
      .getIdTokenResult()
      .then((res) => {
        if (active) setIsAdmin(res.claims?.admin === true);
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  // Fetch initial upvote state when signed in
  useEffect(() => {
    if (!token) {
      setIsUpvoted(false);
      return;
    }
    let active = true;
    publicationsApi
      .get(blogId, { token, trackView: false })
      .then((detail) => {
        if (!active) return;
        setUpvotes(detail.stats.upvote_count);
        setIsUpvoted(Boolean(detail.is_upvoted));
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [blogId, token]);

  const loadComments = useCallback(async () => {
    setLoadingComments(true);
    try {
      const res = await publicationsApi.getComments(blogId, token);
      setComments(res.comments);
      setTotalComments(res.total_comments);
    } catch {
      // ignore
    } finally {
      setLoadingComments(false);
    }
  }, [blogId, token]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  async function handleGoogleSignIn() {
    setAuthError("");
    const result = await googleSignIn(() =>
      signInWithPopup(getFirebaseAuth(), googleProvider()),
    );
    if (result.error) setAuthError(result.error);
  }

  async function handleToggleLike() {
    if (!token) {
      await handleGoogleSignIn();
      return;
    }
    if (upvoting) return;
    setUpvoting(true);
    setActionError("");
    try {
      const res = await publicationsApi.toggleUpvote(token, blogId);
      setIsUpvoted(res.upvoted);
      setUpvotes(res.upvote_count);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update like.");
    } finally {
      setUpvoting(false);
    }
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !newComment.trim() || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      await publicationsApi.createComment(token, blogId, {
        content: newComment.trim(),
      });
      setNewComment("");
      await loadComments();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not post comment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePostReply(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !replyingTo || !replyDraft.trim() || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      await publicationsApi.createComment(token, blogId, {
        content: replyDraft.trim(),
        parent_id: replyingTo.parentId,
        reply_to_user: replyingTo.name,
      });
      setReplyDraft("");
      setReplyingTo(null);
      await loadComments();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not post reply.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(commentId: string) {
    if (!token || !editDraft.trim() || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      await publicationsApi.updateComment(token, blogId, commentId, editDraft.trim());
      setEditingId(null);
      setEditDraft("");
      await loadComments();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update comment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!token || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      await publicationsApi.deleteComment(token, blogId, commentId);
      await loadComments();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete comment.");
    } finally {
      setSubmitting(false);
    }
  }

  function renderComment(comment: PublicationComment, isReply = false) {
    const isOwn = Boolean(user && comment.author_uid && user.uid === comment.author_uid);
    const canDelete = isOwn || isAdmin;
    const isEditing = editingId === comment.id;

    return (
      <div
        key={comment.id}
        className={`${styles.commentCard} ${isReply ? styles.replyCard : ""}`}
      >
        <div className={styles.commentHeader}>
          <div className={styles.commentAuthorRow}>
            <AuthorChip
              uid={comment.author_uid}
              name={comment.author_name}
              avatar={comment.author_avatar}
              isSst={comment.author_is_sst}
              className={styles.authorChip}
            />
            {comment.author_is_sst && !comment.is_deleted && (
              <span className={styles.sstBadge}>SST</span>
            )}
            <span className={styles.commentDate}>
              {formatRelative(comment.created_at)}
              {comment.is_edited && !comment.is_deleted ? " · edited" : ""}
            </span>
          </div>

          {!comment.is_deleted && (
            <div className={styles.commentActions}>
              {token && (
                <button
                  type="button"
                  className={styles.inlineBtn}
                  onClick={() => {
                    setReplyingTo({
                      parentId: comment.parent_id ?? comment.id,
                      name: comment.author_name ?? "Reader",
                    });
                    setReplyDraft("");
                  }}
                >
                  Reply
                </button>
              )}
              {isOwn && (
                <button
                  type="button"
                  className={styles.inlineBtn}
                  onClick={() => {
                    setEditingId(comment.id);
                    setEditDraft(comment.content);
                  }}
                >
                  Edit
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  className={styles.inlineBtnDanger}
                  onClick={() => void handleDeleteComment(comment.id)}
                >
                  Delete
                </button>
              )}
            </div>
          )}
        </div>

        {isEditing ? (
          <div className={styles.editBox}>
            <textarea
              className={styles.textarea}
              rows={3}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
            />
            <div className={styles.editActions}>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={submitting || !editDraft.trim()}
                onClick={() => void handleSaveEdit(comment.id)}
              >
                Save
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setEditingId(null);
                  setEditDraft("");
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <p className={comment.is_deleted ? styles.deletedText : styles.commentBody}>
            {comment.reply_to_user && isReply && !comment.is_deleted && (
              <span className={styles.mention}>@{comment.reply_to_user} </span>
            )}
            {comment.content}
          </p>
        )}

        {!isReply && replyingTo?.parentId === comment.id && (
          <form className={styles.replyForm} onSubmit={(e) => void handlePostReply(e)}>
            <textarea
              className={styles.textarea}
              rows={2}
              placeholder={`Reply to ${replyingTo.name}…`}
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
            />
            <div className={styles.editActions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={submitting || !replyDraft.trim()}
              >
                Post Reply
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setReplyingTo(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {!isReply && comment.replies.length > 0 && (
          <div className={styles.repliesList}>
            {comment.replies.map((reply) => renderComment(reply, true))}
          </div>
        )}
      </div>
    );
  }

  return (
    <section className={styles.wrap} aria-label="Likes and discussion">
      <div className={styles.statsBar}>
        <button
          type="button"
          className={`${styles.likeBtn} ${isUpvoted ? styles.likeBtnActive : ""}`}
          aria-pressed={isUpvoted}
          disabled={upvoting}
          onClick={() => void handleToggleLike()}
        >
          <HeartIcon filled={isUpvoted} size={16} />
          <span>{isUpvoted ? "Liked" : "Like"}</span>
          <span className={styles.count}>{upvotes}</span>
        </button>

        <div className={styles.metaStats}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
            <CommentIcon size={14} /> {totalComments} {totalComments === 1 ? "comment" : "comments"}
          </span>
          <span>·</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
            <EyeIcon size={14} /> {views} {views === 1 ? "view" : "views"}
          </span>
        </div>
      </div>

      {authError && <p role="alert" className={styles.error}>{authError}</p>}
      {actionError && <p role="alert" className={styles.error}>{actionError}</p>}

      <div className={styles.discussionHead}>
        <h2>Discussion</h2>
        {user ? (
          <div className={styles.signedInAs}>
            <span>Signed in as {user.displayName || user.email}</span>
            <button type="button" className={styles.inlineBtn} onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void handleGoogleSignIn()}
          >
            Sign in with Google to like &amp; comment
          </button>
        )}
      </div>

      {token && (
        <form className={styles.commentForm} onSubmit={(e) => void handlePostComment(e)}>
          <textarea
            className={styles.textarea}
            rows={3}
            maxLength={4000}
            placeholder="Share a thought, question, or feedback…"
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
          />
          <div className={styles.formFoot}>
            <button
              type="submit"
              className={styles.primaryBtn}
              disabled={submitting || !newComment.trim()}
            >
              {submitting ? "Posting…" : "Post Comment"}
            </button>
          </div>
        </form>
      )}

      {loadingComments ? (
        <p className={styles.muted}>Loading comments…</p>
      ) : comments.length === 0 ? (
        <p className={styles.muted}>No comments yet. Start the discussion!</p>
      ) : (
        <div className={styles.commentsList}>
          {comments.map((comment) => renderComment(comment))}
        </div>
      )}
    </section>
  );
}
