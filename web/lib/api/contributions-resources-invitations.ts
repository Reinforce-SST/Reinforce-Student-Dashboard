/* eslint-disable @typescript-eslint/no-explicit-any */
import { appCache, request } from "./client";
import {
  type ContributionPage,
  type ContributionRecord,
  type CreateInvitationPayload,
  type PublicContributionRecord,
  type EventLearningResourceList,
  type EventResourceImport,
  type InvitationItem,
  type LearningResource,
  type LearningResourceFilters,
  type LearningResourceInput,
} from "./types";


export const contributionsResourcesInvitationsApi = {
  getMyContributions: <T = ContributionRecord>(token: string, limit: number = 50, cursor?: string | null, force?: boolean) => {
    const qs = new URLSearchParams();
    if (limit) qs.set("limit", String(limit));
    if (cursor) qs.set("cursor", cursor);
    const query = qs.toString();
    return appCache.fetch(
      `contributions:me:${query}`,
      () =>
        request<{ items: T[]; next_cursor?: string | null }>(
          `/contributions/me${query ? `?${query}` : ""}`,
          token
        ),
      { ttl: 45 * 1000, tags: ["contributions"], force }
    );
  },

  getUserContributions: <T = ContributionRecord>(
    token: string,
    userId: string,
    limit: number = 50,
    cursor?: string | null,
    statusFilter: string = "approved"
  ) => {
    const qs = new URLSearchParams();
    if (limit) qs.set("limit", String(limit));
    if (cursor) qs.set("cursor", cursor);
    if (statusFilter) qs.set("status", statusFilter);
    const query = qs.toString();
    return request<{ items: T[]; next_cursor?: string | null }>(
      `/contributions/user/${encodeURIComponent(userId)}${query ? `?${query}` : ""}`,
      token
    );
  },

  getPublicUserContributions: (token: string, userId: string, limit: number = 50, cursor?: string | null) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(limit));
    if (cursor) qs.set("cursor", cursor);
    return request<{ items: PublicContributionRecord[]; next_cursor?: string | null }>(
      `/contributions/public/user/${encodeURIComponent(userId)}?${qs}`,
      token
    );
  },

  getContribution: <T = ContributionRecord>(token: string, recordId: string) =>
    request<T>(`/contributions/${encodeURIComponent(recordId)}`, token),

  getContributionLeaderboard: (token: string, limit: number = 50) =>
    request<{ user_id: string; points: number; contribution_count: number }[]>(
      `/contributions/leaderboard?limit=${limit}`,
      token
    ),

  adminAwardContribution: async (token: string, userId: string, payload: Record<string, unknown>) => {
    const res = await request<Record<string, unknown>>(`/contributions/award/user/${encodeURIComponent(userId)}`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  adminRecalculateUserPoints: async (token: string, userId: string) => {
    const res = await request<Record<string, unknown>>(`/contributions/recalculate/${encodeURIComponent(userId)}`, token, { method: "POST" });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  /** The admin ledger. `status: "pending"` is the review queue that actions fill. */
  adminListContributions: (
    token: string,
    params: {
      status?: string;
      user_id?: string;
      track?: string;
      category?: string;
      spg_id?: string;
      event_id?: string;
      limit?: number;
      cursor?: string;
    } = {}
  ) => {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.user_id) query.set("user_id", params.user_id);
    if (params.track && params.track !== "all") query.set("track", params.track);
    if (params.category && params.category !== "all") query.set("category", params.category);
    if (params.spg_id) query.set("spg_id", params.spg_id);
    if (params.event_id) query.set("event_id", params.event_id);
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return request<ContributionPage>(`/contributions${qs ? `?${qs}` : ""}`, token);
  },

  adminUpdateContribution: async (
    token: string,
    recordId: string,
    payload: {
      points?: number;
      title?: string;
      description?: string | null;
      category?: string;
      track?: string;
      occurred_at?: string;
    }
  ) => {
    const res = await request<ContributionRecord>(`/contributions/${encodeURIComponent(recordId)}`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  adminBatchUpdateContributions: async (
    token: string,
    updates: Array<{
      record_id: string;
      update_data: {
        points?: number;
        title?: string;
        description?: string | null;
        category?: string;
        track?: string;
        occurred_at?: string;
      };
    }>
  ) => {
    const res = await request<ContributionRecord[]>("/contributions/batch-update", token, {
      method: "POST",
      body: JSON.stringify({ updates }),
    });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  adminRevokeContribution: async (
    token: string,
    recordId: string,
    reason: string
  ) => {
    const res = await request<ContributionRecord>(`/contributions/${encodeURIComponent(recordId)}/revoke`, token, {
      method: "PATCH",
      body: JSON.stringify({ status_reason: reason }),
    });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  /**
   * Settle a pending contribution. Approving sets the points the admin chose;
   * rejecting needs a reason. An approved record is corrected by revocation.
   */
  adminReviewContribution: async (
    token: string,
    contribId: string,
    review: { action: "approve"; points: number } | { action: "reject"; reason: string },
  ) => {
    const res = await request<ContributionRecord>(`/contributions/${encodeURIComponent(contribId)}/review`, token, {
      method: "PATCH",
      body: JSON.stringify(review),
    });
    appCache.invalidateTags(["contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  listLearningResources: (filters: LearningResourceFilters = {}, token?: string | null, force?: boolean) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) qs.set(key, value);
    }
    const query = qs.toString();
    const scope = token ? "admin" : "public";
    return appCache.fetch(
      `resources:list:${scope}:${query || "all"}`,
      () =>
        request<{ resources: LearningResource[]; total: number }>(
          `/learning-resources${query ? `?${query}` : ""}`,
          token || undefined,
        ),
      { ttl: 3 * 60 * 1000, tags: ["resources"], force }
    );
  },
  adminCreateLearningResource: async (token: string, payload: LearningResourceInput) => {
    const res = await request<LearningResource>("/learning-resources", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["resources", "dashboard"]);
    return res;
  },
  getEventLearningResources: (eventId: string, token?: string | null) =>
    appCache.fetch(
      `resources:event:${eventId}`,
      () => request<EventLearningResourceList>(`/learning-resources/for-event/${encodeURIComponent(eventId)}`, token),
      { ttl: 3 * 60 * 1000, tags: ["resources", `event:${eventId}`] }
    ),
  adminUpdateLearningResource: async (token: string, resourceId: string, payload: Partial<LearningResourceInput>) => {
    const res = await request<LearningResource>(`/learning-resources/${encodeURIComponent(resourceId)}`, token, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["resources", "dashboard"]);
    return res;
  },
  adminDeleteLearningResource: async (token: string, resourceId: string) => {
    const res = await request<{ message: string }>(`/learning-resources/${encodeURIComponent(resourceId)}`, token, {
      method: "DELETE",
    });
    appCache.invalidateTags(["resources", "dashboard"]);
    return res;
  },
  /** Save an event's recording, slides and write-up links as resources. Safe to repeat. */
  adminSaveEventResources: async (token: string, eventId: string) => {
    const res = await request<EventResourceImport>(`/learning-resources/from-event/${encodeURIComponent(eventId)}`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["resources", "dashboard"]);
    return res;
  },

  /** List invitations received by current logged-in user. */
  listMyInvitations: async (token: string, status = "pending", type?: string, force?: boolean) => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (type) q.set("type", type);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return appCache.fetch(
      `invitations:me:${qs}`,
      () => request<InvitationItem[]>(`/invitations/me${qs}`, token),
      { ttl: 45 * 1000, tags: ["invitations"], force }
    );
  },

  /** List invitations sent for a specific SPG or Event target. */
  listTargetInvitations: async (token: string, targetId: string, status?: string) => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return request<InvitationItem[]>(`/invitations/target/${encodeURIComponent(targetId)}${qs}`, token);
  },

  /** Send an invitation to a student to join an SPG or Event team. */
  createInvitation: async (token: string, payload: CreateInvitationPayload) => {
    const res = await request<InvitationItem>("/invitations", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["invitations", "spgs", "events", "dashboard"]);
    return res;
  },

  /** Accept an invitation. */
  acceptInvitation: async (token: string, id: string) => {
    const res = await request<InvitationItem>(`/invitations/${encodeURIComponent(id)}/accept`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["invitations", "spgs", "events", "dashboard"]);
    return res;
  },

  /** Decline an invitation. */
  declineInvitation: async (token: string, id: string) => {
    const res = await request<InvitationItem>(`/invitations/${encodeURIComponent(id)}/decline`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["invitations", "spgs", "events", "dashboard"]);
    return res;
  },

  /** Cancel or revoke an outgoing invitation. */
  cancelInvitation: async (token: string, id: string) => {
    const res = await request<{ status: string; id: string }>(`/invitations/${encodeURIComponent(id)}`, token, {
      method: "DELETE",
    });
    appCache.invalidateTags(["invitations", "spgs", "events", "dashboard"]);
    return res;
  },

};
