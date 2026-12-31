/* eslint-disable @typescript-eslint/no-explicit-any */
import { BASE, TIMEOUT_MS, ApiError, appCache, request } from "./client";
import {
  type BannerDocument,
  type EventDocument,
  type EventMatrixResponse,
  type EventRegistration,
  type EventSummaryItem,
  type MatrixAttendanceUpdatePayload,
  type MatrixColumnDef,
  type TeamPoolMemberSummary,
} from "./types";


export const eventsBannersApi = {
  listEvents: (
    token?: string | null,
    params?: {
      status?: string;
      track?: string;
      event_type?: string;
      timeline?: "upcoming" | "past";
      search?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.track) qs.set("track", params.track);
    if (params?.event_type) qs.set("event_type", params.event_type);
    if (params?.timeline) qs.set("timeline", params.timeline);
    if (params?.search) qs.set("search", params.search);
    if (params?.page) qs.set("page", String(params.page));
    if (params?.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return appCache.fetch(
      `events:list:${token ? "auth" : "anon"}:${query}`,
      () =>
        request<{ events: EventSummaryItem[]; total: number }>(
          `/events${query ? `?${query}` : ""}`,
          token || undefined
        ),
      { ttl: 45 * 1000, tags: ["events"] }
    );
  },

  getEvent: (idOrSlug: string, token?: string | null) =>
    request<EventDocument>(`/events/${encodeURIComponent(idOrSlug)}`, token || undefined),

  myEventRegistration: (token: string, id: string) =>
    request<{ is_registered: boolean; registration: EventRegistration | null }>(
      `/events/${encodeURIComponent(id)}/my-registration`, token),

  registerForEvent: async (
    token: string,
    id: string,
    payload: {
      team_name?: string;
      member_uids?: string[];
      custom_responses?: Record<string, any>;
      member_responses?: Record<string, Record<string, any>>;
      selected_track_id?: string;
    }
  ) => {
    const res = await request<{ status: string }>(`/events/${encodeURIComponent(id)}/register`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["events", "dashboard", `event:${id}`]);
    return res;
  },

  getTeamPool: (token: string, eventId: string, q?: string, onlyLooking?: boolean) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (onlyLooking) params.set("only_looking", "true");
    const qs = params.toString();
    return request<{ members: TeamPoolMemberSummary[]; total: number }>(
      `/events/${encodeURIComponent(eventId)}/team-pool${qs ? `?${qs}` : ""}`,
      token
    );
  },

  createOrUpdateTeam: (
    token: string,
    eventId: string,
    payload: {
      team_name: string;
      selected_track_id?: string | null;
      team_custom_responses?: Record<string, any>;
      looking_for_team?: boolean;
    }
  ) =>
    request<EventRegistration>(`/events/${encodeURIComponent(eventId)}/team`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  inviteTeamMember: (token: string, eventId: string, targetUid: string) =>
    request<{ message: string; invite_id: string }>(
      `/events/${encodeURIComponent(eventId)}/team/invite`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ target_uid: targetUid }),
      }
    ),

  declineTeamInvite: (token: string, eventId: string, inviteId: string) =>
    request<{ message: string }>(
      `/events/${encodeURIComponent(eventId)}/team/invite/${encodeURIComponent(inviteId)}`,
      token,
      {
        method: "DELETE",
      }
    ),

  mergeTeam: (
    token: string,
    eventId: string,
    payload: { invite_code?: string; invite_id?: string }
  ) =>
    request<EventRegistration>(`/events/${encodeURIComponent(eventId)}/team/merge`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  leaveTeam: (token: string, eventId: string) =>
    request<EventRegistration>(`/events/${encodeURIComponent(eventId)}/team/leave`, token, {
      method: "POST",
    }),

  lockTeamRoster: (token: string, eventId: string) =>
    request<EventRegistration>(`/events/${encodeURIComponent(eventId)}/team/lock`, token, {
      method: "POST",
    }),

  unlockTeamRoster: (token: string, eventId: string) =>
    request<EventRegistration>(`/events/${encodeURIComponent(eventId)}/team/unlock`, token, {
      method: "POST",
    }),

  adminUpdateTeamRoster: (
    token: string,
    eventId: string,
    teamId: string,
    payload: {
      team_name?: string;
      member_uids: string[];
      leader_uid: string;
    }
  ) =>
    request<{ success: boolean; message: string; team_id: string; spg_id?: string | null }>(
      `/events/${encodeURIComponent(eventId)}/teams/${encodeURIComponent(teamId)}/roster`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  updateRegistrationTrack: (
    token: string,
    eventId: string,
    regId: string,
    selectedTrackId: string
  ) =>
    request<{ success: boolean; selected_track_id: string }>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(regId)}/track`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ selected_track_id: selectedTrackId }),
      }
    ),

  submitEventProject: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").EventSubmissionPayload
  ) =>
    request<{ success: boolean; submission: any }>(
      `/events/${encodeURIComponent(eventId)}/my-registration/submission`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  attachEventIdea: (
    token: string,
    eventId: string,
    ideaId: string | null
  ) =>
    request<{ success: boolean; idea_id: string | null; idea?: any }>(
      `/events/${encodeURIComponent(eventId)}/my-registration/idea`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ idea_id: ideaId }),
      }
    ),

  updateMemberCustomResponses: (
    token: string,
    eventId: string,
    responses: Record<string, any>
  ) =>
    request<{ success: boolean; responses: Record<string, any> }>(
      `/events/${encodeURIComponent(eventId)}/my-registration/custom-responses`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ responses }),
      }
    ),

  downloadComprehensiveExportCsv: async (
    token: string,
    eventId: string,
    onlyCheckedIn = false
  ): Promise<Blob> => {
    const query = onlyCheckedIn ? "?format=csv&only_checked_in=true" : "?format=csv";
    const res = await fetch(`${BASE}/events/${encodeURIComponent(eventId)}/export/comprehensive${query}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      let detail = `Failed to download CSV (${res.status})`;
      try {
        const err = await res.json();
        if (err.detail) detail = err.detail;
      } catch {}
      throw new ApiError(detail, res.status);
    }
    return res.blob();
  },

  getComprehensiveExportJson: (
    token: string,
    eventId: string,
    onlyCheckedIn = false
  ) => {
    const query = onlyCheckedIn ? "?format=json&only_checked_in=true" : "?format=json";
    return request<{ event_id: string; event_title: string; rows: any[]; total: number }>(
      `/events/${encodeURIComponent(eventId)}/export/comprehensive${query}`,
      token
    );
  },

  cancelEventRegistration: async (token: string, id: string) => {
    const res = await request<unknown>(`/events/${encodeURIComponent(id)}/register`, token, { method: "DELETE" });
    appCache.invalidateTags(["events", "dashboard", `event:${id}`]);
    return res;
  },

  submitEventFeedback: (token: string, id: string, payload: {
    rating_content: number; rating_organization: number; rating_overall: number;
    takeaways?: string; improvements?: string; is_anonymous: boolean;
  }) => request<unknown>(`/events/${encodeURIComponent(id)}/feedback`, token, {
    method: "POST", body: JSON.stringify(payload),
  }),

  /* ----------------------------------------------------------- Event Matrix APIs */
  getEventMatrix: (token: string, eventId: string) =>
    request<import("../../types/event-matrix").EventMatrixResponse>(
      `/events/${encodeURIComponent(eventId)}/matrix`,
      token
    ),

  createMatrixColumn: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").CreateMatrixColumnPayload
  ) =>
    request<import("../../types/event-matrix").MatrixColumnDef>(
      `/events/${encodeURIComponent(eventId)}/matrix/columns`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  deleteMatrixColumn: (token: string, eventId: string, columnId: string) =>
    request<{ success: boolean; deleted_column_id: string }>(
      `/events/${encodeURIComponent(eventId)}/matrix/columns/${encodeURIComponent(columnId)}`,
      token,
      {
        method: "DELETE",
      }
    ),

  updateMatrixCell: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").UpdateMatrixCellPayload
  ) =>
    request<{ success: boolean; user_id: string; column_id: string; value: unknown }>(
      `/events/${encodeURIComponent(eventId)}/matrix/cell`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  updateMatrixAttendance: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").MatrixAttendanceUpdatePayload
  ) =>
    request<{ success: boolean; user_id: string; status: string }>(
      `/events/${encodeURIComponent(eventId)}/matrix/attendance`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  batchUpdateMatrix: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").BatchUpdateMatrixPayload
  ) =>
    request<{ success: boolean; updated_cells: number; updated_attendance: number }>(
      `/events/${encodeURIComponent(eventId)}/matrix/batch`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  assignAllToColumn: (
    token: string,
    eventId: string,
    columnId: string,
    value: unknown
  ) =>
    request<{ success: boolean; column_id: string; updated_count: number; value: unknown }>(
      `/events/${encodeURIComponent(eventId)}/matrix/columns/${encodeURIComponent(columnId)}/assign-all`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ value }),
      }
    ),

  updateMatrixSettings: (
    token: string,
    eventId: string,
    payload: import("../../types/event-matrix").MatrixSettingsUpdatePayload
  ) =>
    request<{ success: boolean; matrix_is_public: boolean; matrix_is_pinned: boolean }>(
      `/events/${encodeURIComponent(eventId)}/matrix/settings`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  updateMatrixAccess: (token: string, eventId: string, volunteerUids: string[]) =>
    request<{ success: boolean; volunteer_uids: string[] }>(
      `/events/${encodeURIComponent(eventId)}/matrix/access`,
      token,
      {
        method: "PUT",
        body: JSON.stringify({ volunteer_uids: volunteerUids }),
      }
    ),

  /* ----------------------------------------------------------- Banner APIs */
  listBanners: (token?: string | null, params?: { status?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return request<{ banners: BannerDocument[]; total: number }>(
      `/banners${query ? `?${query}` : ""}`,
      token || undefined
    );
  },

  getBanner: (id: string, token?: string | null, force?: boolean) =>
    appCache.fetch(
      `banners:detail:${id}`,
      () => request<BannerDocument>(`/banners/${encodeURIComponent(id)}`, token || undefined),
      { ttl: 3 * 60 * 1000, tags: ["banners", `banner:${id}`], force }
    ),

  adminCreateBanner: async (token: string, payload: Record<string, unknown>) => {
    const res = await request<BannerDocument>("/banners", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["banners", "dashboard"]);
    return res;
  },

  adminUpdateBanner: async (token: string, bannerId: string, payload: Record<string, unknown>) => {
    const res = await request<BannerDocument>(`/banners/${encodeURIComponent(bannerId)}`, token, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["banners", "dashboard", `banner:${bannerId}`]);
    return res;
  },

  adminDeleteBanner: async (token: string, bannerId: string) => {
    const res = await request<{ message: string }>(`/banners/${encodeURIComponent(bannerId)}`, token, {
      method: "DELETE",
    });
    appCache.invalidateTags(["banners", "dashboard", `banner:${bannerId}`]);
    return res;
  },

  adminUploadBannerMedia: async (token: string, file: File): Promise<{ url: string }> => {
    const formData = new FormData();
    formData.append("file", file);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${BASE}/banners/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new ApiError(typeof body?.detail === "string" ? body.detail : `Image upload failed (${response.status}).`, response.status);
      }
      return response.json() as Promise<{ url: string }>;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ApiError("Image upload timed out. Try again.", 504);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },

  /* ----------------------------------------------------------- Admin APIs */
  adminUploadEventMedia: async (token: string, file: File): Promise<{ url: string }> => {
    const formData = new FormData();
    formData.append("file", file);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${BASE}/events/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new ApiError(typeof body?.detail === "string" ? body.detail : `Image upload failed (${response.status}).`, response.status);
      }
      return response.json() as Promise<{ url: string }>;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ApiError("Image upload timed out. Try again.", 504);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },

  adminCreateEvent: async (token: string, payload: Record<string, unknown>) => {
    const res = await request<EventSummaryItem>("/events", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["events", "dashboard"]);
    return res;
  },

  adminUpdateEvent: async (token: string, eventId: string, payload: Record<string, unknown>) => {
    const res = await request<EventSummaryItem>(`/events/${encodeURIComponent(eventId)}`, token, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["events", "dashboard", `event:${eventId}`]);
    return res;
  },

  adminUpdateEventStatus: async (token: string, eventId: string, status: string) => {
    const res = await request<EventSummaryItem>(`/events/${encodeURIComponent(eventId)}/status`, token, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    appCache.invalidateTags(["events", "dashboard", `event:${eventId}`]);
    return res;
  },

  getEventRegistrations: (token: string, eventId: string) =>
    request<EventRegistration[]>(`/events/${encodeURIComponent(eventId)}/registrations`, token),

  adminDownloadAttendanceCsv: async (
    token: string,
    eventId: string,
    status?: string
  ): Promise<Blob> => {
    const query = status && status !== "all" ? `?status=${encodeURIComponent(status)}` : "";
    const res = await fetch(`${BASE}/events/${encodeURIComponent(eventId)}/registrations/csv${query}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      let detail = `Failed to download CSV (${res.status})`;
      try {
        const err = await res.json();
        if (err.detail) detail = err.detail;
      } catch {}
      throw new ApiError(detail, res.status);
    }
    return res.blob();
  },

  adminGetEventRegistrations: (token: string, eventId: string) =>
    request<EventRegistration[]>(`/events/${encodeURIComponent(eventId)}/registrations`, token),

  adminUpdateRegistrationAttendance: (
    token: string,
    eventId: string,
    registrationId: string,
    payload: {
      status: "checked_in" | "absent" | "disqualified" | "excused" | "registered" | "waitlisted" | "cancelled";
      attendance_note?: string | null;
      award_points?: boolean;
      category?: string;
    }
  ) =>
    request<EventRegistration>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(registrationId)}/attendance`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  adminAddManualRegistration: (
    token: string,
    eventId: string,
    payload: {
      user_id: string;
      status: "checked_in" | "absent" | "disqualified" | "excused" | "registered" | "waitlisted" | "cancelled";
      attendance_note?: string | null;
      award_points?: boolean;
      category?: string;
    }
  ) =>
    request<EventRegistration>(
      `/events/${encodeURIComponent(eventId)}/registrations/manual`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  /** Only registered or already checked-in attendees can be checked in; the rest come back in failed_uids. */
  adminRollCall: async (token: string, eventId: string, attendeeUids: string[], awardPoints: boolean = true, category: string = "participation") => {
    const res = await request<{
      event_id: string;
      checked_in_count: number;
      points_awarded_per_user: number;
      awarded_uids: string[];
      failed_uids: string[];
    }>(`/events/${encodeURIComponent(eventId)}/attendance/roll-call`, token, {
      method: "POST",
      body: JSON.stringify({ attendee_uids: attendeeUids, award_points: awardPoints, category }),
    });
    appCache.invalidateTags(["events", "contributions", "leaderboard", "dashboard"]);
    return res;
  },


};
