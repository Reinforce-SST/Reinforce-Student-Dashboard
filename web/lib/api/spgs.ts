/* eslint-disable @typescript-eslint/no-explicit-any */
import { BASE, TIMEOUT_MS, ApiError, appCache, request } from "./client";
import {
  type SPGMilestone,
  type SPGMilestoneCreate,
  type SPGMilestoneUpdate,
  type SPGRecord,
  type SPGReportRecord,
  type SPGSubmilestoneCreate,
} from "./types";


export const spgsApi = {
  listSpgs: async <T = SPGRecord>(
    token: string,
    params?: {
      status?: string;
      type?: string;
      track?: string;
      event_id?: string;
      idea_id?: string;
      member_id?: string;
      recruiting?: boolean;
      limit?: number;
      cursor?: string;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.status) query.set("status", params.status);
    if (params?.type) query.set("type", params.type);
    if (params?.track && params.track !== "all") query.set("track", params.track);
    if (params?.event_id) query.set("event_id", params.event_id);
    if (params?.idea_id) query.set("idea_id", params.idea_id);
    if (params?.member_id) query.set("member_id", params.member_id);
    if (params?.recruiting !== undefined) query.set("recruiting", String(params.recruiting));
    if (params?.limit) query.set("limit", String(params.limit));
    if (params?.cursor) query.set("cursor", params.cursor);

    const qs = query.toString();
    return request<{ items: T[]; next_cursor?: string | null }>(
      `/spgs${qs ? `?${qs}` : ""}`,
      token
    );
  },

  getSpg: <T = SPGRecord>(token: string, spgId: string, force?: boolean) =>
    appCache.fetch(
      `spgs:detail:${spgId}`,
      () => request<T>(`/spgs/${encodeURIComponent(spgId)}`, token),
      { ttl: 2 * 60 * 1000, tags: ["spgs", `spg:${spgId}`], force }
    ),

  updateSpg: async <T = SPGRecord>(token: string, spgId: string, payload: Partial<SPGRecord> & Record<string, unknown>) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  attachSpgIdea: async <T = SPGRecord>(token: string, spgId: string, ideaId: string | null) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/idea`, token, {
      method: "PATCH",
      body: JSON.stringify({ idea_id: ideaId }),
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`, "events"]);
    return res;
  },

  adminPauseSpg: async <T = SPGRecord>(token: string, spgId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/pause`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  adminResumeSpg: async <T = SPGRecord>(token: string, spgId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/resume`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  adminDisbandSpg: async <T = SPGRecord>(token: string, spgId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/disband`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  verifySpgReport: async <T = SPGReportRecord>(token: string, reportId: string) => {
    const res = await request<T>(`/spgs/reports/${encodeURIComponent(reportId)}/verify`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["spgs", "dashboard"]);
    return res;
  },

  addSpgMember: async <T = SPGRecord>(token: string, spgId: string, userId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/members/${encodeURIComponent(userId)}`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  removeSpgMember: async <T = SPGRecord>(token: string, spgId: string, userId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/members/${encodeURIComponent(userId)}`, token, {
      method: "DELETE",
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  changeSpgLead: async <T = SPGRecord>(token: string, spgId: string, newLeadId: string) => {
    const res = await request<T>(`/spgs/${encodeURIComponent(spgId)}/lead`, token, {
      method: "PATCH",
      body: JSON.stringify({ new_lead_id: newLeadId }),
    });
    appCache.invalidateTags(["spgs", "dashboard", `spg:${spgId}`]);
    return res;
  },

  listMilestones: (token: string, spgId: string) =>
    request<SPGMilestone[]>(`/spgs/${encodeURIComponent(spgId)}/milestones`, token),

  createMilestone: (token: string, spgId: string, payload: SPGMilestoneCreate) =>
    request<SPGMilestone>(`/spgs/${encodeURIComponent(spgId)}/milestones`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateMilestone: (token: string, spgId: string, milestoneId: string, payload: SPGMilestoneUpdate) =>
    request<SPGMilestone>(`/spgs/${encodeURIComponent(spgId)}/milestones/${encodeURIComponent(milestoneId)}`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteMilestone: (token: string, spgId: string, milestoneId: string) =>
    request<void>(`/spgs/${encodeURIComponent(spgId)}/milestones/${encodeURIComponent(milestoneId)}`, token, {
      method: "DELETE",
    }),

  addSubmilestone: (token: string, spgId: string, milestoneId: string, payload: SPGSubmilestoneCreate) =>
    request<SPGMilestone>(`/spgs/${encodeURIComponent(spgId)}/milestones/${encodeURIComponent(milestoneId)}/submilestones`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleSubmilestone: (token: string, spgId: string, milestoneId: string, subId: string, isCompleted: boolean) =>
    request<SPGMilestone>(
      `/spgs/${encodeURIComponent(spgId)}/milestones/${encodeURIComponent(milestoneId)}/submilestones/${encodeURIComponent(subId)}`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ is_completed: isCompleted }),
      }
    ),

  deleteSubmilestone: (token: string, spgId: string, milestoneId: string, subId: string) =>
    request<SPGMilestone>(
      `/spgs/${encodeURIComponent(spgId)}/milestones/${encodeURIComponent(milestoneId)}/submilestones/${encodeURIComponent(subId)}`,
      token,
      {
        method: "DELETE",
      }
    ),

  listSpgReports: <T = SPGReportRecord>(
    token: string,
    spgId: string,
    params?: { report_type?: string; limit?: number; cursor?: string }
  ) => {
    const query = new URLSearchParams();
    if (params?.report_type) query.set("report_type", params.report_type);
    if (params?.limit) query.set("limit", String(params.limit));
    if (params?.cursor) query.set("cursor", params.cursor);

    const qs = query.toString();
    return request<{ items: T[]; next_cursor?: string | null }>(
      `/spgs/${encodeURIComponent(spgId)}/reports${qs ? `?${qs}` : ""}`,
      token
    );
  },

  submitFormReport: <T = SPGReportRecord>(
    token: string,
    spgId: string,
    submission: {
      heading: string;
      short_description: string;
      report_type?: "progress" | "final";
      summary: string;
      milestones?: string[];
      blockers?: string;
      next_steps?: string;
    }
  ) =>
    request<T>(`/spgs/${encodeURIComponent(spgId)}/reports/form`, token, {
      method: "POST",
      body: JSON.stringify(submission),
    }),

  submitPdfReport: async <T = SPGReportRecord>(
    token: string,
    spgId: string,
    formData: FormData
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
      const res = await fetch(`${BASE}/spgs/${encodeURIComponent(spgId)}/reports/pdf`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = `Upload failed with status ${res.status}`;
        try {
          const body = await res.json();
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {}
        throw new ApiError(detail, res.status);
      }

      return res.json() as Promise<T>;
    } finally {
      clearTimeout(timer);
    }
  },


};
