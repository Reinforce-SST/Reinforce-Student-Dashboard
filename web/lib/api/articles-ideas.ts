/* eslint-disable @typescript-eslint/no-explicit-any */
import { appCache, request } from "./client";
import {
  type ArticleDetail,
  type ArticleKind,
  type ArticleSummary,
  type IdeaDetail,
  type IdeaSummary,
  type PaperDetails,
} from "./types";


export const articlesIdeasApi = {
  listArticles: (search = "", page = 1, kind?: ArticleKind, force?: boolean) => {
    const query = new URLSearchParams({ page: String(page), page_size: "20" });
    if (search.trim()) query.set("search", search.trim());
    if (kind) query.set("kind", kind);
    return appCache.fetch(
      `articles:list:${query.toString()}`,
      () => request<{ items: ArticleSummary[]; has_more: boolean; total: number }>(`/blogs?${query}`),
      { ttl: 2 * 60 * 1000, tags: ["articles"], force }
    );
  },
  getArticle: (slug: string, force?: boolean) =>
    appCache.fetch(
      `article:${slug}`,
      () => request<ArticleDetail>(`/blogs/${encodeURIComponent(slug)}`),
      { ttl: 5 * 60 * 1000, tags: ["articles", `article:${slug}`], force }
    ),
  publishArticle: async (
    token: string,
    body: { title: string; summary: string; content: string; tags: string[]; kind?: ArticleKind; paper?: PaperDetails | null },
  ) => {
    const res = await request<ArticleDetail>("/blogs", token, { method: "POST", body: JSON.stringify({ ...body, status: "published" }) });
    appCache.invalidateTags(["articles", "dashboard"]);
    return res;
  },
  upvoteArticle: async (token: string, id: string) => {
    const res = await request<{ upvoted: boolean; upvote_count: number }>(`/blogs/${encodeURIComponent(id)}/upvote`, token, { method: "POST" });
    appCache.invalidateTags(["articles"]);
    return res;
  },
  listIdeas: (
    search = "",
    page = 1,
    pageSize = 20,
    track?: string,
    difficulty?: string,
    sortBy?: string,
    force?: boolean
  ) => {
    const clampedSize = Math.min(Math.max(1, pageSize), 50);
    const query = new URLSearchParams({ page: String(page), page_size: String(clampedSize) });
    if (search.trim()) query.set("search", search.trim());
    if (track && track !== "all") query.set("track", track);
    if (difficulty && difficulty !== "all") query.set("difficulty", difficulty);
    if (sortBy) query.set("sort_by", sortBy);
    return appCache.fetch(
      `ideas:list:${query.toString()}`,
      () => request<{ items: IdeaSummary[]; has_more: boolean; total: number; page: number; page_size: number }>(`/ideas?${query}`),
      { ttl: 2 * 60 * 1000, tags: ["ideas"], force }
    );
  },
  getIdea: (id: string, token?: string, force?: boolean) =>
    appCache.fetch(
      `idea:${id}`,
      () => request<IdeaDetail>(`/ideas/${encodeURIComponent(id)}`, token),
      { ttl: 3 * 60 * 1000, tags: ["ideas", `idea:${id}`], force }
    ),
  myIdeas: (token: string, force?: boolean) =>
    appCache.fetch(
      "ideas:my",
      () => request<{ items: IdeaSummary[] }>("/ideas/my", token),
      { ttl: 60 * 1000, tags: ["ideas"], force }
    ),
  /** One approved idea, chosen by the server. 404 when the jar is empty. */
  randomIdea: (token?: string | null) => request<IdeaDetail>("/ideas/random", token),
  createIdea: async (token: string, body: { title: string; description: string; track: string }) => {
    const res = await request<IdeaDetail>("/ideas", token, { method: "POST", body: JSON.stringify(body) });
    appCache.invalidateTags(["ideas", "dashboard"]);
    return res;
  },
  upvoteIdea: async (token: string, id: string) => {
    const res = await request<{ upvoted: boolean; upvote_count: number }>(`/ideas/${encodeURIComponent(id)}/upvote`, token, { method: "POST" });
    appCache.invalidateTags(["ideas", `idea:${id}`]);
    return res;
  },
  pendingIdeas: (token: string) => request<{ items: IdeaSummary[] }>("/ideas/pending", token),
  adminListIdeas: (
    token: string,
    options?: {
      status?: string;
      search?: string;
      track?: string;
      difficulty?: string;
      page?: number;
      pageSize?: number;
    }
  ) => {
    const query = new URLSearchParams();
    if (options?.status && options.status !== "all") query.set("status", options.status);
    if (options?.search) query.set("search", options.search);
    if (options?.track && options.track !== "all") query.set("track", options.track);
    if (options?.difficulty && options.difficulty !== "all") query.set("difficulty", options.difficulty);
    if (options?.page) query.set("page", String(options.page));
    if (options?.pageSize) query.set("page_size", String(options.pageSize));
    return request<{ items: IdeaSummary[]; has_more: boolean; total: number; page: number; page_size: number }>(
      `/ideas/admin?${query}`,
      token
    );
  },
  updateIdea: async (
    token: string,
    id: string,
    body: Partial<{
      title: string;
      description: string;
      track: string;
      difficulty: string;
      prerequisites: string[];
      rough_roadmap: string[];
      learning_outcomes: string[];
    }>
  ) => {
    const res = await request<IdeaDetail>(`/ideas/${encodeURIComponent(id)}`, token, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    appCache.invalidateTags(["ideas", `idea:${id}`, "dashboard"]);
    return res;
  },
  approveIdea: async (token: string, id: string) => {
    const res = await request<IdeaDetail>(`/ideas/${encodeURIComponent(id)}/approve`, token, { method: "POST" });
    appCache.invalidateTags(["ideas", `idea:${id}`, "dashboard"]);
    return res;
  },
  rejectIdea: async (token: string, id: string) => {
    const res = await request<{ message: string; id: string }>(`/ideas/${encodeURIComponent(id)}`, token, { method: "DELETE" });
    appCache.invalidateTags(["ideas", `idea:${id}`, "dashboard"]);
    return res;
  },

};
