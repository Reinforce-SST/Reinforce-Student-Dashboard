"""Blogs, Upvotes, and Comments API endpoints."""

from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from google.cloud import firestore

from app.api.security import get_current_user, get_optional_current_user
from app.utils import is_admin_user, iso_str, now_iso, slugify
from app.services.firebase import db, upload_file_to_storage
from app.services import contributions as contribution_service
from app.schemas.blogs import (
    paper_matches_kind,
    BlogCreate,
    BlogDetail,
    BlogListResponse,
    BlogStats,
    PaperDetails,
    BlogKind,
    BlogStatus,
    BlogSummary,
    BlogUpdate,
    CommentCreate,
    CommentResponse,
    CommentTreeResponse,
    UpvoteToggleResponse,
    calculate_reading_time,
)

router = APIRouter(prefix="/blogs", tags=["Blogs"])

BLOGS_COLLECTION = "blogs"
COMMENTS_SUBCOLLECTION = "comments"
UPVOTES_SUBCOLLECTION = "upvotes"


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _to_blog_summary(doc_id: str, data: Dict[str, Any]) -> BlogSummary:
    stats_raw = data.get("stats") or {}
    stats = BlogStats(
        upvote_count=int(stats_raw.get("upvote_count", 0)),
        comment_count=int(stats_raw.get("comment_count", 0)),
        view_count=int(stats_raw.get("view_count", 0)),
    )

    return BlogSummary(
        id=doc_id,
        slug=data.get("slug") or doc_id,
        title=data.get("title") or "Untitled",
        summary=data.get("summary") or "",
        cover_image_url=data.get("cover_image_url"),
        author_uid=data.get("author_uid") or "",
        tags=data.get("tags") or [],
        reading_time_minutes=int(data.get("reading_time_minutes") or 1),
        status=data.get("status") or BlogStatus.DRAFT,
        created_at=iso_str(data.get("created_at")),
        published_at=iso_str(data.get("published_at")),
        stats=stats,
        kind=data.get("kind") or BlogKind.ARTICLE,
        paper=_stored_paper(data.get("paper")),
    )


def _stored_paper(raw: Any) -> Optional[PaperDetails]:
    """Paper details as stored. Only validated writes store them, but one bad
    document must not take the whole feed down, so an invalid one reads as none."""
    if not raw:
        return None
    try:
        return PaperDetails.model_validate(raw)
    except Exception:
        return None


def _to_blog_detail(doc_id: str, data: Dict[str, Any]) -> BlogDetail:
    summary = _to_blog_summary(doc_id, data)
    return BlogDetail(
        **summary.model_dump(),
        content=data.get("content") or "",
        updated_at=iso_str(data.get("updated_at")),
    )


def _find_blog_doc(id_or_slug: str):
    """Retrieve blog document by ID or slug."""
    # 1. Try direct lookup by document ID
    doc_ref = db.collection(BLOGS_COLLECTION).document(id_or_slug)
    doc = doc_ref.get()
    if doc.exists:
        return doc_ref, doc

    # 2. Try lookup by slug
    query = (
        db.collection(BLOGS_COLLECTION)
        .where("slug", "==", id_or_slug)
        .limit(1)
        .stream()
    )
    for match in query:
        return match.reference, match

    return None, None


# ---------------------------------------------------------------------------
# Blog Upload & Management Endpoints
# ---------------------------------------------------------------------------

MAX_BLOG_UPLOAD_BYTES = 2 * 1024 * 1024  # 2 MiB


@router.post("/upload", summary="Upload a markdown file asset to storage")
def upload_blog_markdown(
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    filename = (file.filename or "").strip()
    is_md_name = filename.lower().endswith(".md")
    if file.content_type not in ["text/markdown", "text/x-markdown"]:
        if not is_md_name:
            raise HTTPException(status_code=400, detail="Only .md files are allowed.")

    raw_bytes = file.file.read(MAX_BLOG_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_BLOG_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Markdown file exceeds the 2 MB upload limit.",
        )
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded markdown file is empty.")
    try:
        raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="Markdown file must be valid UTF-8 text.")

    import io as _io
    safe_filename = f"{uuid.uuid4()}.md"
    destination_path = f"blogs/{user['uid']}/{safe_filename}"

    try:
        public_url = upload_file_to_storage(
            file_obj=_io.BytesIO(raw_bytes),
            destination_path=destination_path,
            content_type="text/markdown",
            shareable=True,
        )
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Failed to store uploaded markdown file.",
        )
    return {"message": "Blog uploaded", "url": public_url}


# Only these are public. A draft or archived article belongs to its author and
# the admins; an unlisted one is reachable by link but never listed to others.
PUBLIC_STATUSES = {BlogStatus.PUBLISHED.value, BlogStatus.UNLISTED.value}


def _may_read(data: Dict[str, Any], viewer: Optional[dict]) -> bool:
    if data.get("status") in PUBLIC_STATUSES:
        return True
    return bool(viewer) and (is_admin_user(viewer) or data.get("author_uid") == viewer.get("uid"))


@router.get("", response_model=BlogListResponse, summary="List published blogs")
def list_blogs(
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(10, ge=1, le=50, description="Items per page"),
    tag: Optional[str] = Query(None, description="Filter by tag"),
    search: Optional[str] = Query(None, description="Search term in title or summary"),
    status_filter: BlogStatus = Query(BlogStatus.PUBLISHED, alias="status", description="Status filter"),
    kind: Optional[BlogKind] = Query(None, description="article or research_paper"),
    viewer: Optional[dict] = Depends(get_optional_current_user),
) -> BlogListResponse:
    """Fetch published blogs feed with pagination, tag filter, and search.

    Anything but the published feed is private: a member sees only their own
    drafts, archived or unlisted articles, and an admin sees everyone's.
    """
    if status_filter is not BlogStatus.PUBLISHED and not viewer:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to see unpublished articles.")
    query = db.collection(BLOGS_COLLECTION).where("status", "==", status_filter.value)
    if status_filter is not BlogStatus.PUBLISHED and not is_admin_user(viewer):
        query = query.where("author_uid", "==", viewer["uid"])

    if tag:
        query = query.where("tags", "array_contains", tag.strip().lower())

    docs = query.stream()
    all_blogs: List[BlogSummary] = []

    for doc in docs:
        data = doc.to_dict() or {}
        summary = _to_blog_summary(doc.id, data)
        # Filtered here, not in the query: articles written before kinds
        # existed have no kind field, and still count as articles.
        if kind is not None and summary.kind is not kind:
            continue

        if search:
            s = search.strip().lower()
            title_match = s in summary.title.lower()
            summary_match = s in summary.summary.lower()
            tag_match = any(s in t.lower() for t in summary.tags)
            if not (title_match or summary_match or tag_match):
                continue

        all_blogs.append(summary)

    all_blogs.sort(key=lambda b: b.published_at or b.created_at or "", reverse=True)

    total = len(all_blogs)
    start = (page - 1) * page_size
    end = start + page_size
    items = all_blogs[start:end]
    has_more = end < total

    return BlogListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        has_more=has_more,
    )


@router.get("/{id_or_slug}", response_model=BlogDetail, summary="Get single blog content")
def get_blog(
    id_or_slug: str,
    viewer: Optional[dict] = Depends(get_optional_current_user),
) -> BlogDetail:
    """Fetch blog details by document ID or slug and increment view count.

    A draft or archived article answers 404 to anyone but its author and the
    admins — not 403, which would confirm it exists. A refused read counts no
    view.
    """
    doc_ref, doc = _find_blog_doc(id_or_slug)
    if not doc or not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    data = doc.to_dict() or {}
    if not _may_read(data, viewer):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    # Atomically increment view count
    try:
        doc_ref.update({"stats.view_count": firestore.Increment(1)})
        data_stats = data.get("stats") or {}
        data_stats["view_count"] = int(data_stats.get("view_count", 0)) + 1
        data["stats"] = data_stats
    except Exception:
        pass

    return _to_blog_detail(doc.id, data)


def _credit_publication(blog_id: str, author_uid: Optional[str], title: str, published_at: str) -> None:
    """Ask for points for a newly published article. Blogs have no editorial
    review, so this pending record is where Reinforce decides what it is worth."""
    contribution_service.credit_activity(
        db,
        user_id=author_uid,
        activity=f"blog:{blog_id}",
        details={
            "category": "content",
            "title": f"Published an article: {title}"[:200],
            "source": {"type": "blog", "id": blog_id},
            "occurred_at": published_at,
        },
    )


@router.post("", response_model=BlogDetail, status_code=status.HTTP_201_CREATED, summary="Create a new blog post")
def create_blog(
    blog_in: BlogCreate,
    user: dict = Depends(get_current_user),
) -> BlogDetail:
    """Create a new blog post (draft or published)."""
    now = now_iso()

    base_slug = blog_in.slug or slugify(blog_in.title)
    slug = base_slug

    existing = list(db.collection(BLOGS_COLLECTION).where("slug", "==", slug).limit(1).stream())
    if existing:
        slug = f"{base_slug}-{uuid.uuid4().hex[:6]}"

    reading_time = calculate_reading_time(blog_in.content)
    published_at = now if blog_in.status == BlogStatus.PUBLISHED else None

    doc_ref = db.collection(BLOGS_COLLECTION).document()
    blog_doc = {
        "id": doc_ref.id,
        "slug": slug,
        "title": blog_in.title,
        "summary": blog_in.summary,
        "content": blog_in.content,
        "cover_image_url": blog_in.cover_image_url,
        "author_uid": user["uid"],
        "tags": [t.lower().strip() for t in blog_in.tags],
        "reading_time_minutes": reading_time,
        "status": blog_in.status.value,
        "created_at": now,
        "updated_at": now,
        "published_at": published_at,
        "stats": {
            "upvote_count": 0,
            "comment_count": 0,
            "view_count": 0,
        },
        "kind": blog_in.kind.value,
        "paper": blog_in.paper.model_dump() if blog_in.paper else None,
    }

    doc_ref.set(blog_doc)
    if published_at:
        _credit_publication(doc_ref.id, user["uid"], blog_in.title, published_at)
    return _to_blog_detail(doc_ref.id, blog_doc)


@router.put("/{blog_id}", response_model=BlogDetail, summary="Edit an existing blog post")
def update_blog(
    blog_id: str,
    blog_in: BlogUpdate,
    user: dict = Depends(get_current_user),
) -> BlogDetail:
    """Edit an existing blog post. Only author can update."""
    doc_ref = db.collection(BLOGS_COLLECTION).document(blog_id)
    doc = doc_ref.get()

    if not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    data = doc.to_dict() or {}
    if data.get("author_uid") != user["uid"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only edit your own blogs")

    now = now_iso()
    updates: Dict[str, Any] = {"updated_at": now}

    if blog_in.title is not None:
        updates["title"] = blog_in.title
    if blog_in.summary is not None:
        updates["summary"] = blog_in.summary
    if blog_in.cover_image_url is not None:
        updates["cover_image_url"] = blog_in.cover_image_url
    if blog_in.content is not None:
        updates["content"] = blog_in.content
        updates["reading_time_minutes"] = calculate_reading_time(blog_in.content)
    if blog_in.tags is not None:
        updates["tags"] = [t.lower().strip() for t in blog_in.tags]
    if blog_in.slug is not None:
        updates["slug"] = slugify(blog_in.slug)
    if blog_in.status is not None:
        updates["status"] = blog_in.status.value
        if blog_in.status == BlogStatus.PUBLISHED and not data.get("published_at"):
            updates["published_at"] = now
    if blog_in.kind is not None or blog_in.paper is not None:
        kind = blog_in.kind or BlogKind(data.get("kind") or BlogKind.ARTICLE)
        # Turning a paper back into an article drops its details rather than
        # leaving them stale; otherwise a supplied paper replaces the stored one.
        paper = None if kind is BlogKind.ARTICLE and blog_in.paper is None else (blog_in.paper or _stored_paper(data.get("paper")))
        try:
            paper_matches_kind(kind, paper)
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from None
        updates["kind"] = kind.value
        updates["paper"] = paper.model_dump() if paper else None

    doc_ref.update(updates)
    updated_doc = doc_ref.get()
    updated = updated_doc.to_dict() or {}
    # Only the first publication is a new activity; re-saving does not repeat it.
    if "published_at" in updates:
        _credit_publication(blog_id, data.get("author_uid"), updated.get("title") or "", updates["published_at"])
    return _to_blog_detail(blog_id, updated)


@router.delete("/{blog_id}", summary="Delete a blog post")
def delete_blog(
    blog_id: str,
    user: dict = Depends(get_current_user),
):
    """Delete a blog post. Only the author can delete."""
    doc_ref = db.collection(BLOGS_COLLECTION).document(blog_id)
    doc = doc_ref.get()

    if not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    data = doc.to_dict() or {}
    if data.get("author_uid") != user["uid"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own blogs")

    doc_ref.delete()
    return {"message": "Blog deleted successfully", "id": blog_id}


# ---------------------------------------------------------------------------
# Upvote Endpoints
# ---------------------------------------------------------------------------

@router.post("/{blog_id}/upvote", response_model=UpvoteToggleResponse, summary="Toggle upvote on a blog")
def toggle_upvote(
    blog_id: str,
    user: dict = Depends(get_current_user),
) -> UpvoteToggleResponse:
    """Toggle upvote state for the calling user using Firestore transaction."""
    user_uid = user["uid"]
    blog_ref = db.collection(BLOGS_COLLECTION).document(blog_id)
    upvote_ref = blog_ref.collection(UPVOTES_SUBCOLLECTION).document(user_uid)

    transaction = db.transaction()

    @firestore.transactional
    def _toggle(txn: firestore.Transaction):
        blog_snap = blog_ref.get(transaction=txn)
        if not blog_snap.exists:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

        upvote_snap = upvote_ref.get(transaction=txn)
        blog_data = blog_snap.to_dict() or {}
        current_upvotes = int((blog_data.get("stats") or {}).get("upvote_count", 0))

        if upvote_snap.exists:
            txn.delete(upvote_ref)
            new_count = max(0, current_upvotes - 1)
            txn.update(blog_ref, {"stats.upvote_count": new_count})
            return False, new_count
        else:
            txn.set(upvote_ref, {
                "user_uid": user_uid,
                "created_at": now_iso(),
            })
            new_count = current_upvotes + 1
            txn.update(blog_ref, {"stats.upvote_count": new_count})
            return True, new_count

    upvoted, count = _toggle(transaction)
    return UpvoteToggleResponse(upvoted=upvoted, upvote_count=count)


# ---------------------------------------------------------------------------
# Comment Endpoints (1-Layer Hierarchy)
# ---------------------------------------------------------------------------

@router.get("/{blog_id}/comments", response_model=CommentTreeResponse, summary="Fetch comments tree for a blog")
def get_comments(
    blog_id: str,
    viewer: Optional[dict] = Depends(get_optional_current_user),
) -> CommentTreeResponse:
    """Fetch all comments for a blog structured as a 1-layer reply tree."""
    blog_doc = db.collection(BLOGS_COLLECTION).document(blog_id).get()
    if not blog_doc.exists or not _may_read(blog_doc.to_dict() or {}, viewer):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    docs = (
        db.collection(BLOGS_COLLECTION)
        .document(blog_id)
        .collection(COMMENTS_SUBCOLLECTION)
        .order_by("created_at")
        .stream()
    )

    root_comments: Dict[str, CommentResponse] = {}
    child_replies: List[CommentResponse] = []
    total_count = 0

    for doc in docs:
        total_count += 1
        data = doc.to_dict() or {}

        comment = CommentResponse(
            id=doc.id,
            blog_id=blog_id,
            parent_id=data.get("parent_id"),
            reply_to_user=data.get("reply_to_user"),
            content=data.get("content") or "",
            author_uid=data.get("author_uid"),
            reply_count=int(data.get("reply_count", 0)),
            is_edited=bool(data.get("is_edited", False)),
            is_deleted=bool(data.get("is_deleted", False)),
            created_at=iso_str(data.get("created_at")),
            updated_at=iso_str(data.get("updated_at")),
            replies=[],
        )

        if not comment.parent_id:
            root_comments[comment.id] = comment
        else:
            child_replies.append(comment)

    for reply in child_replies:
        parent = root_comments.get(reply.parent_id or "")
        if parent:
            parent.replies.append(reply)

    return CommentTreeResponse(
        blog_id=blog_id,
        total_comments=total_count,
        comments=list(root_comments.values()),
    )


@router.post("/{blog_id}/comments", response_model=CommentResponse, status_code=status.HTTP_201_CREATED, summary="Add a comment or reply")
def create_comment(
    blog_id: str,
    comment_in: CommentCreate,
    user: dict = Depends(get_current_user),
) -> CommentResponse:
    """Post a top-level comment or reply (enforces 1-layer depth)."""
    blog_ref = db.collection(BLOGS_COLLECTION).document(blog_id)
    blog_doc = blog_ref.get()
    if not blog_doc.exists or not _may_read(blog_doc.to_dict() or {}, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blog not found")

    now = now_iso()
    target_parent_id: Optional[str] = None
    reply_to_user: Optional[str] = comment_in.reply_to_user

    if comment_in.parent_id:
        parent_doc_ref = blog_ref.collection(COMMENTS_SUBCOLLECTION).document(comment_in.parent_id)
        parent_doc = parent_doc_ref.get()
        if not parent_doc.exists:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent comment not found")

        parent_data = parent_doc.to_dict() or {}
        grandparent_id = parent_data.get("parent_id")

        if grandparent_id:
            target_parent_id = grandparent_id
        else:
            target_parent_id = comment_in.parent_id

        try:
            blog_ref.collection(COMMENTS_SUBCOLLECTION).document(target_parent_id).update({
                "reply_count": firestore.Increment(1)
            })
        except Exception:
            pass

    comment_ref = blog_ref.collection(COMMENTS_SUBCOLLECTION).document()
    comment_data = {
        "id": comment_ref.id,
        "blog_id": blog_id,
        "parent_id": target_parent_id,
        "reply_to_user": reply_to_user,
        "content": comment_in.content,
        "author_uid": user["uid"],
        "reply_count": 0,
        "is_edited": False,
        "is_deleted": False,
        "created_at": now,
        "updated_at": now,
    }

    comment_ref.set(comment_data)

    try:
        blog_ref.update({"stats.comment_count": firestore.Increment(1)})
    except Exception:
        pass

    return CommentResponse(
        id=comment_ref.id,
        blog_id=blog_id,
        parent_id=target_parent_id,
        reply_to_user=reply_to_user,
        content=comment_in.content,
        author_uid=user["uid"],
        reply_count=0,
        is_edited=False,
        is_deleted=False,
        created_at=now,
        updated_at=now,
        replies=[],
    )


@router.delete("/{blog_id}/comments/{comment_id}", summary="Soft delete a comment")
def delete_comment(
    blog_id: str,
    comment_id: str,
    user: dict = Depends(get_current_user),
):
    """Soft delete a comment. Only the author can delete."""
    blog_ref = db.collection(BLOGS_COLLECTION).document(blog_id)
    comment_ref = blog_ref.collection(COMMENTS_SUBCOLLECTION).document(comment_id)
    comment_doc = comment_ref.get()

    if not comment_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found")

    data = comment_doc.to_dict() or {}
    if data.get("author_uid") != user["uid"] and not is_admin_user(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own comments")

    now = now_iso()
    comment_ref.update({
        "is_deleted": True,
        "updated_at": now,
    })

    return {"message": "Comment deleted successfully", "id": comment_id}
