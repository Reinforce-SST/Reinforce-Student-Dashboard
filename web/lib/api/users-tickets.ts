/* eslint-disable @typescript-eslint/no-explicit-any */
import { BASE, TIMEOUT_MS, ApiError, appCache, request } from "./client";
import {
  type ApiTicketDetail,
  type ApiTicketMessage,
  type AdminTicketFilters,
  type MemberTier,
  type ProfileUpdate,
  type StudentProfile,
  type TicketCreateRequest,
  type TicketStatus,
  type TicketSummary,
  type TicketThread,
  type VerifyDiscordResponse,
  ticketFields,
} from "./types";


export const usersTicketsApi = {
  syncUser: (token: string) =>
    request<StudentProfile>("/users/sync", token, {
      method: "POST",
    }),

  me: (token: string) =>
    request<StudentProfile>("/users/me", token),

  verifyDiscord: (token: string, linkToken: string) =>
    request<VerifyDiscordResponse>("/users/verify-discord", token, {
      method: "POST",
      body: JSON.stringify({ link_token: linkToken }),
    }),

  createTicket: async (token: string, body: TicketCreateRequest) => {
    const res = await request<ApiTicketDetail>("/tickets", token, { method: "POST", body: JSON.stringify(body) });
    appCache.invalidateTags(["tickets", "dashboard"]);
    return res;
  },

  ticketDetail: (token: string, id: string, force?: boolean) =>
    appCache.fetch(
      `ticket:detail:${id}`,
      () => request<ApiTicketDetail>(`/tickets/${encodeURIComponent(id)}`, token),
      { ttl: 60 * 1000, tags: ["tickets", `ticket:${id}`], force }
    ),

  ticket: async (token: string, id: string): Promise<TicketThread> => {
    const path = `/tickets/${encodeURIComponent(id)}`;
    const [detail, messages] = await Promise.all([
      request<ApiTicketDetail>(path, token),
      request<ApiTicketMessage[]>(`${path}/messages`, token),
    ]);
    return {
      ticket: {
        ...detail,
        description: detail.description ?? "",
        fields: ticketFields(detail.category, detail.fields ?? {}),
        created_by_name: detail.created_by_name ?? null,
        created_by_email: detail.created_by_email ?? null,
        created_by_avatar: detail.created_by_avatar ?? null,
        assigned_to_name: detail.assigned_to_name ?? null,
        assigned_to_email: detail.assigned_to_email ?? null,
        assigned_to_avatar: detail.assigned_to_avatar ?? null,
      },
      messages: messages
        .map((message) => ({
          ...message,
          sender_name:
            message.sender_name?.trim() ||
            (message.sender_role === "admin" || message.sender_role === "lead" ? "Club team" : "Member"),
        }))
        .sort((a, b) => {
          const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
          const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
          return tA - tB;
        }),
    };
  },

  myTickets: async (token: string, force?: boolean) => {
    const data = await appCache.fetch(
      "tickets:my",
      () => request<{ total: number; items: TicketSummary[] }>("/tickets/my", token),
      { ttl: 45 * 1000, tags: ["tickets"], force }
    );
    return data.items.slice(0, 100);
  },

  updateProfile: (token: string, body: ProfileUpdate) =>
    request<StudentProfile>(
      "/users/me",
      token,
      { method: "PATCH", body: JSON.stringify(body) },
    ),

  uploadAvatar: async (token: string, file: File) => {
    const formData = new FormData();
    formData.append("file", file);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
      const res = await fetch(`${BASE}/users/me/avatar`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = `Avatar upload failed with status ${res.status}`;
        try {
          const body = await res.json();
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {}
        throw new ApiError(detail, res.status);
      }

      return res.json() as Promise<{ message: string; avatar_url: string }>;
    } finally {
      clearTimeout(timer);
    }
  },

  unlinkDiscord: (token: string) =>
    request<{ success: boolean; message?: string; user: StudentProfile }>(
      "/users/unlink-discord",
      token,
      { method: "POST" },
    ),

  leaderboard: (token: string, track: string = "total", limit: number = 50) =>
    request<{ track: string; total: number; entries: Record<string, unknown>[] }>(
      `/users/leaderboard?track=${encodeURIComponent(track)}&limit=${limit}`,
      token
    ),

  browseUsers: async (
    token: string,
    params?: {
      search?: string;
      track?: string;
      tier?: string;
      is_member?: boolean;
      page?: number;
      page_size?: number;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.search) query.set("search", params.search);
    if (params?.track && params.track !== "all") query.set("track", params.track);
    if (params?.tier && params.tier !== "all") query.set("tier", params.tier);
    if (params?.is_member !== undefined) query.set("is_member", String(params.is_member));
    if (params?.page) query.set("page", String(params.page));
    if (params?.page_size) query.set("page_size", String(Math.min(params.page_size, 50)));

    const qs = query.toString();
    return request<{ items: StudentProfile[]; total: number; page: number; page_size: number; has_more: boolean }>(
      `/users${qs ? `?${qs}` : ""}`,
      token
    );
  },

  getUserProfile: (token: string, idOrEmail: string) =>
    appCache.fetch(
      `user:profile:${idOrEmail}`,
      () => request<StudentProfile>(`/users/${encodeURIComponent(idOrEmail)}`, token),
      { ttl: 5 * 60 * 1000, tags: ["users", `user:${idOrEmail}`] }
    ),

  getUserProfilesBatch: async (token: string, ids: string[]): Promise<Record<string, StudentProfile>> => {
    const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    const resolved: Record<string, StudentProfile> = {};
    const missing: string[] = [];

    for (const uid of uniqueIds) {
      const cached = appCache.get<StudentProfile>(`user:profile:${uid}`);
      if (cached && !appCache.isStale(`user:profile:${uid}`)) {
        resolved[uid] = cached.data;
      } else {
        missing.push(uid);
      }
    }

    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      try {
        const res = await request<{ profiles: Record<string, StudentProfile> }>("/users/batch", token, {
          method: "POST",
          body: JSON.stringify({ ids: chunk }),
        });
        for (const [uid, prof] of Object.entries(res.profiles || {})) {
          resolved[uid] = prof;
          appCache.set(`user:profile:${uid}`, prof, {
            ttl: 5 * 60 * 1000,
            tags: ["users", `user:${uid}`],
          });
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          const fallback = await Promise.allSettled(chunk.map((uid) => usersTicketsApi.getUserProfile(token, uid)));
          fallback.forEach((result, index) => {
            if (result.status === "fulfilled") {
              resolved[chunk[index]] = result.value;
            }
          });
        } else {
          throw err;
        }
      }
    }

    return resolved;
  },

  adminUpdateUserStatus: async (
    token: string,
    userId: string,
    payload: { is_admin?: boolean; is_member?: boolean; tier?: MemberTier; role_label?: string | null }
  ) => {
    const res = await request<StudentProfile>(`/users/${encodeURIComponent(userId)}/status`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["users", "profile", "leaderboard", "dashboard"]);
    return res;
  },

  adminBulkUpdateUserStatus: async (
    token: string,
    payload: { emails: string[]; is_admin?: boolean; is_member?: boolean; tier?: MemberTier }
  ) => {
    const res = await request<{
      updated_count: number;
      updated_emails: string[];
      not_found_emails: string[];
      skipped: Array<{ email: string; reason: string }>;
    }>("/users/bulk-status", token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["users", "profile", "leaderboard", "dashboard"]);
    return res;
  },

  adminBulkResolveUsersByEmail: async (token: string, emails: string[]) =>
    request<{
      users: StudentProfile[];
      not_found_emails: string[];
    }>("/users/bulk-resolve", token, {
      method: "POST",
      body: JSON.stringify({ emails }),
    }),

  adminDirectory: async (
    token: string,
    params: {
      search?: string;
      is_member?: boolean;
      is_admin?: boolean;
      tier?: MemberTier;
      is_verified?: boolean;
      batch_year?: number;
      track?: string;
      min_points?: number;
      max_points?: number;
      skill?: string;
      has_github?: boolean;
      has_linkedin?: boolean;
      has_kaggle?: boolean;
      sort_by?: string;
      page?: number;
      page_size?: number;
    } = {},
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams();
    if (params.search) query.set("search", params.search);
    if (params.is_member !== undefined) query.set("is_member", String(params.is_member));
    if (params.is_admin !== undefined) query.set("is_admin", String(params.is_admin));
    if (params.tier) query.set("tier", params.tier);
    if (params.is_verified !== undefined) query.set("is_verified", String(params.is_verified));
    if (params.batch_year !== undefined) query.set("batch_year", String(params.batch_year));
    if (params.track) query.set("track", params.track);
    if (params.min_points !== undefined) query.set("min_points", String(params.min_points));
    if (params.max_points !== undefined) query.set("max_points", String(params.max_points));
    if (params.skill) query.set("skill", params.skill);
    if (params.has_github !== undefined) query.set("has_github", String(params.has_github));
    if (params.has_linkedin !== undefined) query.set("has_linkedin", String(params.has_linkedin));
    if (params.has_kaggle !== undefined) query.set("has_kaggle", String(params.has_kaggle));
    if (params.sort_by) query.set("sort_by", params.sort_by);
    if (params.page) query.set("page", String(params.page));
    if (params.page_size) query.set("page_size", String(params.page_size));
    const qs = query.toString();
    try {
      return await request<{
        items: StudentProfile[];
        total: number;
        page: number;
        page_size: number;
        has_more: boolean;
        available_batches?: number[];
      }>(`/users/admin-directory${qs ? `?${qs}` : ""}`, token, signal ? { signal } : {});
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return usersTicketsApi.browseUsers(token, { search: params.search, page: params.page, page_size: params.page_size });
      }
      throw err;
    }
  },

  adminExportDirectoryCsv: async (
    token: string,
    params: {
      search?: string;
      is_member?: boolean;
      is_admin?: boolean;
      tier?: MemberTier;
      is_verified?: boolean;
      batch_year?: number;
      track?: string;
      min_points?: number;
      max_points?: number;
      skill?: string;
      has_github?: boolean;
      has_linkedin?: boolean;
      has_kaggle?: boolean;
      sort_by?: string;
    } = {}
  ): Promise<Blob> => {
    const query = new URLSearchParams();
    if (params.search) query.set("search", params.search);
    if (params.is_member !== undefined) query.set("is_member", String(params.is_member));
    if (params.is_admin !== undefined) query.set("is_admin", String(params.is_admin));
    if (params.tier) query.set("tier", params.tier);
    if (params.is_verified !== undefined) query.set("is_verified", String(params.is_verified));
    if (params.batch_year !== undefined) query.set("batch_year", String(params.batch_year));
    if (params.track) query.set("track", params.track);
    if (params.min_points !== undefined) query.set("min_points", String(params.min_points));
    if (params.max_points !== undefined) query.set("max_points", String(params.max_points));
    if (params.skill) query.set("skill", params.skill);
    if (params.has_github !== undefined) query.set("has_github", String(params.has_github));
    if (params.has_linkedin !== undefined) query.set("has_linkedin", String(params.has_linkedin));
    if (params.has_kaggle !== undefined) query.set("has_kaggle", String(params.has_kaggle));
    if (params.sort_by) query.set("sort_by", params.sort_by);
    const qs = query.toString();
    const res = await fetch(`${BASE}/users/admin-directory/export${qs ? `?${qs}` : ""}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      let detail = `Failed to export members CSV (${res.status})`;
      try {
        const err = await res.json();
        if (err.detail) detail = err.detail;
      } catch {}
      throw new ApiError(detail, res.status);
    }
    return res.blob();
  },

  /** Every filter maps to an equality filter in list_all_tickets. Unset means "any". */
  adminGetAllTickets: (token: string, page = 1, filters: AdminTicketFilters = {}) => {
    const query = new URLSearchParams({ page: String(page), page_size: "20" });
    if (filters.category) query.set("category", filters.category);
    if (filters.status) query.set("status", filters.status);
    if (filters.priority) query.set("priority", filters.priority);
    if (filters.assignedTo) query.set("assigned_to_uid", filters.assignedTo);
    return request<{ total: number; items: TicketSummary[] }>(`/tickets?${query}`, token);
  },
  adminUpdateTicketStatus: async (token: string, ticketId: string, nextStatus: TicketStatus, closeReason?: string) => {
    const res = await request<TicketSummary>(`/tickets/${encodeURIComponent(ticketId)}/status`, token, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus, ...(closeReason ? { close_reason: closeReason } : {}) }),
    });
    appCache.invalidateTags(["tickets", "dashboard", `ticket:${ticketId}`]);
    return res;
  },
  adminApproveSpgTicket: async (token: string, ticketId: string, approval: { type: string; track: string; visibility: string; proposition?: File | null }) => {
    const body = new FormData();
    body.set("spg_type", approval.type);
    body.set("track", approval.track);
    body.set("visibility", approval.visibility);
    if (approval.proposition) body.set("proposition", approval.proposition);
    const res = await request<ApiTicketDetail>(`/tickets/${encodeURIComponent(ticketId)}/approve-spg`, token, { method: "POST", body });
    appCache.invalidateTags(["tickets", "spgs", "dashboard", `ticket:${ticketId}`]);
    return res;
  },
  postTicketMessage: async (token: string, ticketId: string, content: string, attachments: string[] = []) => {
    const res = await request<ApiTicketMessage>(`/tickets/${encodeURIComponent(ticketId)}/messages`, token, {
      method: "POST",
      body: JSON.stringify({ content, attachments }),
    });
    appCache.invalidateTags(["tickets", `ticket:${ticketId}`]);
    return res;
  },
  adminAssignTicket: async (token: string, ticketId: string, assignedToUid: string) => {
    const res = await request<ApiTicketDetail>(`/tickets/${encodeURIComponent(ticketId)}/assign`, token, {
      method: "PATCH",
      body: JSON.stringify({ assigned_to_uid: assignedToUid }),
    });
    appCache.invalidateTags(["tickets", `ticket:${ticketId}`]);
    return res;
  },
  closeTicket: async (token: string, ticketId: string, closeReason?: string) => {
    const res = await request<ApiTicketDetail>(`/tickets/${encodeURIComponent(ticketId)}/close`, token, {
      method: "POST",
      body: JSON.stringify({ close_reason: closeReason || null }),
    });
    appCache.invalidateTags(["tickets", "dashboard", `ticket:${ticketId}`]);
    return res;
  },

  /* ------------------------------------------------ Learning Resources APIs */

};
