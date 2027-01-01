/**
 * Publications (Articles & Research Papers) API client and shared types.
 *
 * Works in both Server Components (SSR/ISR with track_view=false) and Client Components.
 */

export type ArticleKind = "article" | "research_paper";
export type PaperCategory = "paper" | "preprint";
export type BlogStatus =
  | "draft"
  | "pending_review"
  | "published"
  | "rejected"
  | "archived"
  | "unlisted";

export type ExternalLink = {
  label: string;
  url: string;
};

export type PaperDetails = {
  paper_type: PaperCategory;
  authors: string[];
  venue?: string | null;
  paper_url: string;
};

export type PublicationStats = {
  upvote_count: number;
  comment_count: number;
  view_count: number;
};

export type PublicationSummary = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_image_url?: string | null;
  author_uid: string;
  author_name?: string | null;
  author_avatar?: string | null;
  tags: string[];
  external_links?: ExternalLink[];
  reading_time_minutes: number;
  status: BlogStatus;
  rejection_reason?: string | null;
  reviewed_by_uid?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
  published_at?: string | null;
  stats: PublicationStats;
  is_upvoted?: boolean | null;
  kind: ArticleKind;
  paper?: PaperDetails | null;
};

export type PublicationDetail = PublicationSummary & {
  content: string;
  updated_at?: string | null;
};

export type PublicationListResponse = {
  items: PublicationSummary[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
};

export type PublicationComment = {
  id: string;
  blog_id: string;
  parent_id?: string | null;
  reply_to_user?: string | null;
  content: string;
  author_uid?: string | null;
  author_name?: string | null;
  author_avatar?: string | null;
  author_is_sst: boolean;
  reply_count: number;
  is_edited: boolean;
  is_deleted: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  replies: PublicationComment[];
};

export type CommentTreeResponse = {
  blog_id: string;
  total_comments: number;
  comments: PublicationComment[];
};

export type PublicMemberProfile = {
  id: string;
  full_name: string;
  avatar_url?: string | null;
  bio?: string | null;
  is_member: boolean;
  tier: string;
  role_label?: string | null;
  batch_year?: number | null;
  is_verified: boolean;
  skills: string[];
  social_links: {
    github?: string | null;
    kaggle?: string | null;
    linkedin?: string | null;
    discord?: string | null;
  };
  points?: {
    total: number;
    kaggle: number;
    product: number;
    research: number;
    misc: number;
  };
};

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080/api/v1";

export function isSafeHttpUrl(url?: string | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const merged = new Headers(headers);
  if (!(rest.body instanceof FormData) && !merged.has("Content-Type")) {
    merged.set("Content-Type", "application/json");
  }
  if (token) {
    merged.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...rest, headers: merged });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: unknown };
      if (typeof data?.detail === "string") message = data.detail;
      else if (Array.isArray(data?.detail) && data.detail[0]?.msg) {
        message = String(data.detail[0].msg);
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

/* --------------------------------------------------------------- Server SSR */

export async function fetchPublicPublications(params: {
  kind?: ArticleKind;
  paperType?: PaperCategory;
  tag?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  revalidate?: number;
}): Promise<PublicationListResponse> {
  const qs = new URLSearchParams();
  qs.set("page", String(params.page ?? 1));
  qs.set("page_size", String(params.pageSize ?? 20));
  if (params.kind) qs.set("kind", params.kind);
  if (params.paperType) qs.set("paper_type", params.paperType);
  if (params.tag) qs.set("tag", params.tag);
  if (params.search) qs.set("search", params.search);

  try {
    const res = await fetch(`${API_BASE}/blogs?${qs.toString()}`, {
      next: { revalidate: params.revalidate ?? 60 },
    });
    if (!res.ok) {
      return { items: [], total: 0, page: 1, page_size: params.pageSize ?? 20, has_more: false };
    }
    return (await res.json()) as PublicationListResponse;
  } catch {
    return { items: [], total: 0, page: 1, page_size: params.pageSize ?? 20, has_more: false };
  }
}

export async function fetchPublicPublication(
  idOrSlug: string,
): Promise<PublicationDetail | null> {
  try {
    // Always fetch fresh so admin archive/reject/delete moderation takes effect immediately.
    const res = await fetch(
      `${API_BASE}/blogs/${encodeURIComponent(idOrSlug)}?track_view=false`,
      { cache: "no-store" },
    );
    if (!res.ok) return null;
    return (await res.json()) as PublicationDetail;
  } catch {
    return null;
  }
}

/* --------------------------------------------------------------- Client API */

export const publicationsApi = {
  list(params: {
    kind?: ArticleKind;
    paperType?: PaperCategory;
    tag?: string;
    search?: string;
    status?: BlogStatus;
    mine?: boolean;
    page?: number;
    pageSize?: number;
    token?: string | null;
  }) {
    const qs = new URLSearchParams();
    qs.set("page", String(params.page ?? 1));
    qs.set("page_size", String(params.pageSize ?? 20));
    if (params.kind) qs.set("kind", params.kind);
    if (params.paperType) qs.set("paper_type", params.paperType);
    if (params.tag) qs.set("tag", params.tag);
    if (params.search) qs.set("search", params.search);
    if (params.status) qs.set("status", params.status);
    if (params.mine) qs.set("mine", "true");
    return apiFetch<PublicationListResponse>(`/blogs?${qs.toString()}`, {
      token: params.token,
    });
  },

  get(idOrSlug: string, opts?: { token?: string | null; trackView?: boolean }) {
    const qs = opts?.trackView === false ? "?track_view=false" : "";
    return apiFetch<PublicationDetail>(`/blogs/${encodeURIComponent(idOrSlug)}${qs}`, {
      token: opts?.token,
    });
  },

  recordView(idOrSlug: string) {
    return apiFetch<{ ok: boolean }>(`/blogs/${encodeURIComponent(idOrSlug)}/view`, {
      method: "POST",
    }).catch(() => ({ ok: false }));
  },

  create(
    token: string,
    body: {
      title: string;
      summary: string;
      content: string;
      cover_image_url?: string | null;
      tags: string[];
      external_links?: ExternalLink[];
      status: BlogStatus;
      kind: ArticleKind;
      paper?: PaperDetails | null;
      slug?: string | null;
    },
  ) {
    return apiFetch<PublicationDetail>("/blogs", {
      method: "POST",
      token,
      body: JSON.stringify(body),
    });
  },

  update(
    token: string,
    id: string,
    body: Partial<{
      title: string;
      summary: string;
      content: string;
      cover_image_url: string | null;
      tags: string[];
      external_links: ExternalLink[];
      status: BlogStatus;
      kind: ArticleKind;
      paper: PaperDetails | null;
      slug: string;
    }>,
  ) {
    return apiFetch<PublicationDetail>(`/blogs/${encodeURIComponent(id)}`, {
      method: "PUT",
      token,
      body: JSON.stringify(body),
    });
  },

  delete(token: string, id: string) {
    return apiFetch<{ message: string; id: string }>(`/blogs/${encodeURIComponent(id)}`, {
      method: "DELETE",
      token,
    });
  },

  review(
    token: string,
    id: string,
    body: { action: "approve" | "reject" | "archive" | "publish"; reason?: string },
  ) {
    return apiFetch<PublicationDetail>(`/blogs/${encodeURIComponent(id)}/review`, {
      method: "POST",
      token,
      body: JSON.stringify(body),
    });
  },

  async uploadImage(token: string, file: File): Promise<{ url: string }> {
    const form = new FormData();
    form.append("file", file);
    return apiFetch<{ url: string }>("/blogs/upload-image", {
      method: "POST",
      token,
      body: form,
    });
  },

  toggleUpvote(token: string, id: string) {
    return apiFetch<{ upvoted: boolean; upvote_count: number }>(
      `/blogs/${encodeURIComponent(id)}/upvote`,
      { method: "POST", token },
    );
  },

  getComments(id: string, token?: string | null) {
    return apiFetch<CommentTreeResponse>(`/blogs/${encodeURIComponent(id)}/comments`, {
      token,
    });
  },

  createComment(
    token: string,
    blogId: string,
    body: { content: string; parent_id?: string | null; reply_to_user?: string | null },
  ) {
    return apiFetch<PublicationComment>(`/blogs/${encodeURIComponent(blogId)}/comments`, {
      method: "POST",
      token,
      body: JSON.stringify(body),
    });
  },

  updateComment(token: string, blogId: string, commentId: string, content: string) {
    return apiFetch<PublicationComment>(
      `/blogs/${encodeURIComponent(blogId)}/comments/${encodeURIComponent(commentId)}`,
      {
        method: "PUT",
        token,
        body: JSON.stringify({ content }),
      },
    );
  },

  deleteComment(token: string, blogId: string, commentId: string) {
    return apiFetch<{ message: string; id: string }>(
      `/blogs/${encodeURIComponent(blogId)}/comments/${encodeURIComponent(commentId)}`,
      { method: "DELETE", token },
    );
  },

  getPublicProfile(uid: string) {
    return apiFetch<PublicMemberProfile>(`/users/${encodeURIComponent(uid)}`);
  },
};
