/**
 * Client for the Reinforce API.
 *
 * Member and admin calls use the caller's Firebase ID token. Public reads do
 * not require one. The browser never talks to Firestore directly.
 */

import type {
  SPGRecord,
  SPGReportRecord,
  SPGMilestone,
  SPGMilestoneCreate,
  SPGMilestoneUpdate,
  SPGSubmilestoneCreate,
} from "./spgData";
export type {
  SPGRecord,
  SPGReportRecord,
  SPGMilestone,
  SPGMilestoneCreate,
  SPGMilestoneUpdate,
  SPGSubmilestone,
  SPGSubmilestoneCreate,
} from "./spgData";
import type { ContributionPage, ContributionRecord, PublicContributionRecord } from "./contributionData";
import { appCache } from "./cache";
export { appCache };

const BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080/api/v1";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export type ArticleKind = "article" | "research_paper";
/** Present exactly when kind is "research_paper". paper_url is always http(s). */
export type PaperDetails = { authors: string[]; venue?: string | null; paper_url: string };
export type ArticleSummary = {
  id: string; slug: string; title: string; summary: string;
  cover_image_url?: string | null; tags: string[];
  reading_time_minutes: number; published_at?: string | null;
  stats: { upvote_count: number; comment_count: number; view_count: number };
  /** Older articles predate kinds; the API reads them as "article". */
  kind?: ArticleKind;
  paper?: PaperDetails | null;
};
export type ArticleDetail = ArticleSummary & { content: string };
export type CreatorProfile = {
  uid: string;
  full_name: string;
  display_name?: string | null;
  avatar_url?: string | null;
  email?: string | null;
  batch?: string | null;
  track?: string | null;
};
export type IdeaSummary = {
  id: string; title: string; description: string;
  track: string; difficulty?: string | null; is_verified: boolean;
  is_featured?: boolean;
  spg_creation_type?: string | null;
  created_by_uid?: string;
  creator_profile?: CreatorProfile | null;
  stats: { upvote_count: number; views_count: number; claims_count: number };
  created_at?: string | null;
  approved_at?: string | null;
  status?: string | null;
};
export type IdeaDetail = IdeaSummary & {
  prerequisites: string[]; rough_roadmap: string[]; learning_outcomes: string[];
  updated_at?: string | null;
};

export type ResourceTrack = "research" | "product" | "kaggle" | "general";
/** Slash-separated category path in the shared resource pool; null is its root. */
export type ResourceCategoryId = string;
export type ResourceType = "article" | "video" | "course" | "docs" | "repo" | "slides" | "recording" | "other";
export type ResourceStatus = "published" | "hidden";
/** An admin-curated link. url is always http(s); the API refuses anything else. */
export type LearningResource = {
  id: string; title: string; url: string; description: string;
  track: ResourceTrack; type: ResourceType; tags: string[];
  /** Nested folder path in the shared resource pool; null means the pool root. */
  category_id?: ResourceCategoryId | null;
  /** Set when the resource came from, or was linked to, an event. */
  event_id?: string | null; event_title?: string | null;
  status: ResourceStatus;
  created_by?: string | null; created_at?: string | null; updated_at?: string | null;
};
export type LearningResourceInput = {
  title: string; url: string; description?: string;
  track?: ResourceTrack; category_id?: ResourceCategoryId | null; type?: ResourceType; tags?: string[];
  event_id?: string | null; status?: ResourceStatus;
};
export type EventLearningResourceList = { resources: LearningResource[]; total: number };
export type LearningResourceFilters = {
  track?: ResourceTrack; type?: ResourceType; event_id?: string; q?: string; status?: ResourceStatus;
};
/** Per event link: created, already saved earlier, or skipped as not a web address. */
export type EventResourceImport = {
  created: LearningResource[]; already_saved: string[]; skipped: string[];
};

export function formatApiErrorMessage(message: string): string {
  if (!message) return "An unexpected error occurred. Please try again.";
  let cleaned = message.replace(/^\d{3}:\s*/, "").trim();
  // Strip internal field IDs in parentheses like "(custom_mvzggy2b)" or "(uid_123)"
  cleaned = cleaned.replace(/\s*\([a-zA-Z0-9_-]+\)/g, "");
  // Format "Field 'X' is required." -> "'X' is required. Please provide a value."
  cleaned = cleaned.replace(/^Field\s+('[^']+'|"[^"]+")\s+is\s+required\.?/i, "$1 is required. Please provide a value.");
  // Format "Team field 'X' is required." -> "'X' is required. Please provide a value."
  cleaned = cleaned.replace(/^Team\s+field\s+('[^']+'|"[^"]+")\s+is\s+required\.?/i, "$1 is required. Please provide a value.");
  // Format "Individual field 'X' is required for member Y." -> "'X' is required for Y."
  cleaned = cleaned.replace(/^Individual\s+field\s+('[^']+'|"[^"]+")\s+is\s+required/i, "$1 is required");
  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  return cleaned;
}

/** Nothing should hang the UI forever. Render cold starts are slow but finite. */
const TIMEOUT_MS = 20_000;

async function parseJsonOrEmpty<T>(res: Response): Promise<T> {
  if (res.status === 204 || res.status === 205) {
    return undefined as T;
  }
  if (typeof res.text === "function") {
    const text = await res.text();
    if (!text) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }
  return res.json() as Promise<T>;
}

function combineSignals(timeoutSignal: AbortSignal, callerSignal?: AbortSignal | null): { signal: AbortSignal; cleanup: () => void } {
  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: () => {} };
  }
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([timeoutSignal, callerSignal]), cleanup: () => {} };
  }
  const merged = new AbortController();
  const onAbort = () => merged.abort();
  if (timeoutSignal.aborted || callerSignal.aborted) {
    merged.abort();
  } else {
    timeoutSignal.addEventListener("abort", onAbort, { once: true });
    callerSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: merged.signal,
    cleanup: () => {
      timeoutSignal.removeEventListener("abort", onAbort);
      callerSignal.removeEventListener("abort", onAbort);
    },
  };
}

async function request<T>(path: string, token?: string | null, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const callerSignal = init?.signal;
  const { signal, cleanup } = combineSignals(controller.signal, callerSignal);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
      cache: "no-store",
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      if (callerSignal?.aborted) {
        throw err;
      }
      throw new ApiError("The club server took too long to respond. Try again.", 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    cleanup();
  }

  if (!res.ok) {
    // If the token expired (401), automatically force-refresh it via Firebase and retry the request once
    if (res.status === 401 && typeof window !== "undefined" && !callerSignal?.aborted) {
      try {
        const { getFirebaseAuth, isFirebaseConfigured } = await import("./firebase");
        if (isFirebaseConfigured) {
          const auth = getFirebaseAuth();
          if (auth.currentUser) {
            const freshToken = await auth.currentUser.getIdToken(true);
            if (freshToken && !callerSignal?.aborted) {
              const retryController = new AbortController();
              const retryTimer = setTimeout(() => retryController.abort(), TIMEOUT_MS);
              const retryCombined = combineSignals(retryController.signal, callerSignal);
              try {
                const retryRes = await fetch(`${BASE}${path}`, {
                  ...init,
                  headers: {
                    ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
                    Authorization: `Bearer ${freshToken}`,
                    ...init?.headers,
                  },
                  cache: "no-store",
                  signal: retryCombined.signal,
                });
                if (retryRes.ok) {
                  return parseJsonOrEmpty<T>(retryRes);
                }
                res = retryRes;
              } finally {
                clearTimeout(retryTimer);
                retryCombined.cleanup();
              }
            }
          }
        }
      } catch (retryErr) {
        if (retryErr instanceof DOMException && retryErr.name === "AbortError") {
          if (callerSignal?.aborted) throw retryErr;
          throw new ApiError("The club server took too long to respond. Try again.", 504);
        }
        // Fall through to error reporting
      }
    }

    let detail = `Request failed with status ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") {
        detail = formatApiErrorMessage(body.detail);
      } else if (Array.isArray(body?.detail)) {
        detail = formatApiErrorMessage(
          body.detail.map((d: any) => d.msg || d.detail || JSON.stringify(d)).join(". ")
        );
      }
    } catch {
      // Non-JSON error body. Keep the status-based message.
    }
    throw new ApiError(detail, res.status);
  }

  return parseJsonOrEmpty<T>(res);
}

/* ------------------------------------------------------------------ types */

export type EventSummaryItem = {
  id: string;
  slug: string;
  title: string;
  description: string;
  event_type: string;
  track: string;
  format: string;
  schedule: {
    start_time: string;
    end_time?: string | null;
    duration_minutes?: number | null;
    registration_deadline?: string | null;
  };
  venue_info?: {
    venue_name?: string | null;
    room?: string | null;
    meeting_url?: string | null;
  };
  stats?: {
    registered_count: number;
    checked_in_count: number;
    feedback_count: number;
    average_rating: number;
  };
  banner_url?: string | null;
  banner_badge_text?: string | null;
  banner_cta_text?: string | null;
  banner_cta_url?: string | null;
  custom_registration_fields?: import("../types/event-matrix").CustomFieldSchema[];
  event_tracks?: import("../types/event-matrix").EventTrackSchema[];
  allow_open_track_change?: boolean;
  team_settings?: import("../types/event-matrix").TeamSettingsSchema;
  timeline?: import("../types/event-matrix").TimelineItemSchema[];
  submission_config?: import("../types/event-matrix").SubmissionConfigSchema;
  matrix_columns?: import("../types/event-matrix").MatrixColumnDef[];
  matrix_access_uids?: string[];
  can_access_matrix?: boolean;
  quiz_id?: string | null;
  status: string;
};

export type EventDocument = {
  id: string;
  slug: string;
  title: string;
  description: string;
  detailed_info?: string | null;
  event_type: string;
  track: string;
  format: string;
  venue_info?: {
    venue_name?: string | null;
    room?: string | null;
    meeting_url?: string | null;
  };
  schedule: {
    start_time: string;
    end_time?: string | null;
    duration_minutes?: number | null;
    registration_deadline?: string | null;
  };
  eligibility?: {
    access_scope?: string;
    allowed_years?: number[];
    allowed_tiers?: string[];
    allowed_tracks?: string[];
    custom_note?: string | null;
    is_mandatory?: boolean;
  };
  participation?: {
    mode?: "solo" | "team";
    min_team_size?: number;
    max_team_size?: number;
    max_participants?: number | null;
    requires_event_spg?: boolean;
    spg_auto_disband_days?: number;
  };
  points_reward?: {
    attendance_points?: number;
    track?: string;
  };
  resources?: {
    recording_url?: string | null;
    slides_url?: string | null;
    writeup_url?: string | null;
    discord_thread_id?: string | null;
    learning_resource_ids?: string[];
  };
  stats?: {
    registered_count: number;
    checked_in_count: number;
    feedback_count: number;
    average_rating: number;
  };
  banner_url?: string | null;
  banner_badge_text?: string | null;
  banner_cta_text?: string | null;
  banner_cta_url?: string | null;
  custom_registration_fields?: import("../types/event-matrix").CustomFieldSchema[];
  event_tracks?: import("../types/event-matrix").EventTrackSchema[];
  allow_open_track_change?: boolean;
  team_settings?: import("../types/event-matrix").TeamSettingsSchema;
  timeline?: import("../types/event-matrix").TimelineItemSchema[];
  submission_config?: import("../types/event-matrix").SubmissionConfigSchema;
  matrix_columns?: import("../types/event-matrix").MatrixColumnDef[];
  matrix_access_uids?: string[];
  can_access_matrix?: boolean;
  quiz_id?: string | null;
  status: string;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
};

export type BannerDocument = {
  id: string;
  title: string;
  description: string;
  banner_url?: string | null;
  banner_badge_text?: string | null;
  banner_cta_text?: string | null;
  banner_cta_url?: string | null;
  schedule: {
    start_time: string;
    end_time?: string | null;
    duration_minutes?: number | null;
  };
  status: "published" | "draft" | "archived" | string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type AttendeeProfile = {
  id: string;
  full_name: string;
  email?: string;
  avatar_url?: string | null;
  batch_year?: number | null;
  tier?: string;
  role_label?: string | null;
  bio?: string | null;
  points?: number;
};

export type TeamInviteInfo = {
  invite_id: string;
  from_team_id: string;
  from_team_name: string;
  from_leader_uid: string;
  from_leader_name: string;
  created_at: string;
};

export type TeamPoolMemberSummary = {
  uid: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
  batch_year?: number | null;
  team_id?: string | null;
  team_name?: string | null;
  current_team_size: number;
  is_team_leader: boolean;
  looking_for_team: boolean;
};

export type EventRegistration = {
  id: string;
  event_id: string;
  user_id: string;
  uid?: string;
  team_id?: string | null;
  team_name?: string | null;
  is_team_leader?: boolean;
  looking_for_team?: boolean;
  member_uids: string[];
  spg_id?: string | null;
  spg_status?: string | null;
  idea_id?: string | null;
  problem_statement_id?: string | null;
  roster_locked?: boolean;
  locked_at?: string | null;
  custom_responses?: Record<string, any>;
  team_custom_responses?: Record<string, any>;
  member_responses?: Record<string, Record<string, any>>;
  pending_invites?: TeamInviteInfo[];
  selected_track_id?: string | null;
  invite_code?: string | null;
  submission?: {
    repo_url?: string | null;
    slides_url?: string | null;
    demo_url?: string | null;
    paper_link?: string | null;
    notes?: string | null;
    problem_statement_id?: string | null;
    custom_fields?: Record<string, any> | null;
    submitted_at?: string;
    submitted_by?: string;
  } | null;
  status: "registered" | "waitlisted" | "checked_in" | "absent" | "disqualified" | "excused" | "cancelled";
  checked_in_at?: string | null;
  checked_in_by?: string | null;
  attendance_note?: string | null;
  registered_at: string;
  user_profile?: AttendeeProfile | null;
  member_profiles?: AttendeeProfile[] | null;
};
/* These mirror server/app/schemas/. See docs/DATA_CONTRACT.md. */

export type SocialLinks = {
  github?: string | null;
  kaggle?: string | null;
  discord?: string | null;
  linkedin?: string | null;
};

export type TrackPoints = {
  total: number;
  kaggle: number;
  product: number;
  research: number;
  misc: number;
};

export type MemberTier = "beginner" | "advanced";

export type StudentProfile = {
  id: string;
  email?: string;
  full_name: string;
  avatar_url?: string | null;
  discord_id?: string | null;
  discord_username?: string | null;
  is_verified: boolean;
  discord_link_version?: number | null;
  verified_at?: string | null;
  is_admin?: boolean;
  is_member?: boolean;
  tier?: MemberTier;
  role_label?: string | null;
  batch_year?: number | null;
  bio?: string | null;
  points?: TrackPoints;
  skills: string[];
  social_links: SocialLinks;
  created_at?: string | null;
  updated_at?: string | null;
  last_login?: string | null;
};

export type InvitationType = "spg" | "event_team" | "event_spg";
export type InvitationStatus = "pending" | "accepted" | "declined" | "cancelled" | "expired";

export type InvitationItem = {
  id: string;
  type: InvitationType;
  target_id: string;
  target_name: string;
  event_id?: string | null;
  spg_id?: string | null;
  team_name?: string | null;
  inviter_uid: string;
  inviter_name: string;
  inviter_email?: string | null;
  invitee_uid: string;
  invitee_name: string;
  invitee_email?: string | null;
  status: InvitationStatus;
  role: string;
  created_at: string;
  updated_at: string;
  expires_at?: string | null;
};

export type CreateInvitationPayload = {
  type: InvitationType;
  target_id: string;
  invitee_uid: string;
  team_name?: string | null;
  event_id?: string | null;
  spg_id?: string | null;
};

/**
 * The API answers 200 even when the bot could not grant the role — the member
 * is not in the Discord server, the bot is offline, or it lacks permission.
 * `bot_response.status` is how you tell a real success from a partial one.
 */
export type VerifyDiscordResponse = {
  success: boolean;
  role_granted?: string;
  user: StudentProfile;
  bot_response?: {
    status?: "bot_warning" | "bot_unreachable" | string;
    /** Set when the bot service answered with an HTTP error. */
    status_code?: number;
    detail?: string;
    role_granted?: string;
  };
};

export type TicketCategory =
  | "spg_registration"
  | "resource_request"
  | "compute_resource_request"
  | "learning_resource_request"
  | "support"
  | "idea_jar"
  | "feedback"
  | "report"
  | "misc";

export type TicketStatus = "open" | "in_progress" | "resolved" | "closed";

export type TicketPriority = "low" | "medium" | "high" | "urgent";

export type AdminTicketFilters = {
  category?: TicketCategory;
  status?: TicketStatus;
  priority?: TicketPriority;
  /** A lead's UID. The server has no "unassigned" filter. */
  assignedTo?: string;
};

export type TicketSummary = {
  id: string;
  category: TicketCategory;
  title: string;
  status: TicketStatus;
  priority?: TicketPriority;
  created_by_uid?: string;
  assigned_to_uid?: string | null;
  spg_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  thread_url?: string | null;
  created_by_name?: string | null;
  assigned_to_name?: string | null;
};

export type TicketListResponse = {
  /** Derived from the verified member profile, never from an empty ticket list. */
  linked: boolean;
  tickets: TicketSummary[];
};

export type ApiTicketDetail = TicketSummary & {
  description?: string | null;
  fields?: Record<string, unknown>;
  close_reason?: string | null;
  closed_at?: string | null;
  discord_meta?: {
    thread_url?: string | null;
    guild_id?: string | null;
    channel_id?: string | null;
    thread_id?: string | null;
  } | null;
  created_by_email?: string | null;
  created_by_avatar?: string | null;
  assigned_to_email?: string | null;
  assigned_to_avatar?: string | null;
};

export type TicketCreateRequest = {
  category: TicketCategory;
  title: string;
  description?: string;
  fields: Record<string, unknown>;
  spg_id?: string;
};

type ApiTicketMessage = {
  id: string;
  sender_uid?: string | null;
  sender_name?: string | null;
  sender_role: string;
  content: string;
  attachments: string[];
  timestamp?: string | null;
};

const FIELD_ORDER: Partial<Record<TicketCategory, string[]>> = {
  spg_registration: [
    "Project Name",
    "Group Type",
    "Based on Idea",
    "Track",
    "Team Leader",
    "Team Members",
    "Duration (Days)",
    "Report Frequency (Days)",
    "Summary & Goals",
    "Vision",
    "First Steps",
    "Initial Milestones",
    "Proposal Document URL",
    "Duration & Frequency",
    "Project Name & Track",
  ],
  compute_resource_request: ["SPG Name", "Resources Requested", "Progress Proof", "Justification"],
  learning_resource_request: ["Topic / Subject Area", "Resource Format", "Target Audience / Track", "Description & Suggested Links"],
  resource_request: ["SPG Name", "Resources Requested", "Progress Proof", "Justification"],
  idea_jar: [
    "Idea Title",
    "Track",
    "Difficulty",
    "Overview",
    "Prerequisites",
    "Rough Roadmap",
    "Learning Outcomes",
    "Track & Difficulty",
    "Roadmap & Outcomes",
  ],
  support: ["Subject", "Details"],
  feedback: ["Feedback Topic", "Feedback Details", "Comments", "Topic"],
  misc: ["Subject", "Details"],
  report: ["Incident Summary", "Report Details"],
};

export type FormattedTicketField = { label: string; value: string };

export function ticketFields(category: TicketCategory, fields: Record<string, unknown>): FormattedTicketField[] {
  const order = FIELD_ORDER[category] ?? [];

  const hasGroupType = fields["Group Type"] !== undefined && String(fields["Group Type"]).trim() !== "";
  const hasTeamLeader = fields["Team Leader"] !== undefined && String(fields["Team Leader"]).trim() !== "";
  const hasTeamMembers = fields["Team Members"] !== undefined && String(fields["Team Members"]).trim() !== "";
  const hasTrack = fields["Track"] !== undefined && String(fields["Track"]).trim() !== "";
  const hasDuration = fields["Duration (Days)"] !== undefined && String(fields["Duration (Days)"]).trim() !== "";
  const hasFrequency = fields["Report Frequency (Days)"] !== undefined && String(fields["Report Frequency (Days)"]).trim() !== "";
  const hasProjectName = fields["Project Name"] !== undefined && String(fields["Project Name"]).trim() !== "";
  const hasIdeaTitle = fields["Idea Title"] !== undefined && String(fields["Idea Title"]).trim() !== "";
  const hasDifficulty = fields["Difficulty"] !== undefined && String(fields["Difficulty"]).trim() !== "";
  const hasOverview = fields["Overview"] !== undefined && String(fields["Overview"]).trim() !== "";
  const hasPrerequisites = fields["Prerequisites"] !== undefined && String(fields["Prerequisites"]).trim() !== "";
  const hasRoadmap = (fields["Rough Roadmap"] !== undefined && String(fields["Rough Roadmap"]).trim() !== "") ||
    (fields["Roadmap"] !== undefined && String(fields["Roadmap"]).trim() !== "");
  const hasOutcomes = fields["Learning Outcomes"] !== undefined && String(fields["Learning Outcomes"]).trim() !== "";
  const hasProposalDoc = fields["Proposal Document URL"] !== undefined && String(fields["Proposal Document URL"]).trim() !== "";

  const rawEntries: [string, string][] = [];

  for (const [key, val] of Object.entries(fields)) {
    if (val === undefined || val === null) continue;
    let strVal = typeof val === "object" && Array.isArray(val) ? val.join(", ") : String(val).trim();
    if (!strVal || strVal === "None specified" || strVal === "None") continue;

    // Never display raw idea_id (Based on Idea holds the title)
    if (key === "idea_id") continue;

    // Redundant alias suppression
    if (hasGroupType && key === "spg_type") continue;
    if (hasProposalDoc && key === "proposal_document_url") continue;
    if (hasTeamLeader && (key === "leader_uid" || key === "Team Leader UID")) continue;
    if (hasTeamMembers && (key === "member_uids" || key === "Team Member UIDs")) continue;
    if (hasTrack && key === "track") continue;
    if (hasDuration && (key === "duration_days" || key === "Duration & Frequency")) continue;
    if (hasFrequency && (key === "frequency_days" || key === "Duration & Frequency")) continue;
    if (hasProjectName && key === "Project Name & Track") continue;
    if (hasIdeaTitle && (key === "title" || key === "Idea Title & Track")) continue;
    if (hasDifficulty && (key === "difficulty" || key === "Track & Difficulty")) continue;
    if (hasOverview && (key === "description" || key === "Details")) continue;
    if (hasPrerequisites && key === "prerequisites") continue;
    if (hasRoadmap && (key === "rough_roadmap" || key === "roadmap" || key === "Roadmap & Outcomes")) continue;
    if (hasOutcomes && (key === "learning_outcomes" || key === "Roadmap & Outcomes")) continue;

    // Fallback normalization when display key was not provided
    let label = key;
    if (!hasGroupType && key === "spg_type") {
      label = "Group Type";
      strVal = strVal === "project" ? "Project SPG" : "Learning SPG";
    } else if (!hasProposalDoc && key === "proposal_document_url") {
      label = "Proposal Document URL";
    } else if (!hasTeamLeader && (key === "leader_uid" || key === "Team Leader UID")) label = "Team Leader";
    else if (!hasTeamMembers && (key === "member_uids" || key === "Team Member UIDs")) label = "Team Members";
    else if (!hasTrack && key === "track") {
      label = "Track";
      strVal = `${strVal[0].toUpperCase()}${strVal.slice(1)} Track`;
    } else if (!hasDuration && key === "duration_days") label = "Duration (Days)";
    else if (!hasFrequency && key === "frequency_days") label = "Report Frequency (Days)";
    else if (!hasIdeaTitle && key === "title") label = "Idea Title";
    else if (!hasDifficulty && key === "difficulty") label = "Difficulty";
    else if (!hasOverview && (key === "description" || key === "Details")) label = "Overview";

    rawEntries.push([label, strVal]);
  }

  // Sort according to preferred order
  rawEntries.sort(([left], [right]) => {
    const leftIndex = order.indexOf(left);
    const rightIndex = order.indexOf(right);
    if (leftIndex !== -1 || rightIndex !== -1) {
      if (leftIndex === -1) return 1;
      if (rightIndex === -1) return -1;
      return leftIndex - rightIndex;
    }
    return left.localeCompare(right);
  });

  // Deduplicate synonym labels or duplicate values
  const seenValues = new Map<string, string>();
  const seenLabels = new Set<string>();
  const deduped: { label: string; value: string }[] = [];

  for (const [label, strVal] of rawEntries) {
    if (seenLabels.has(label)) continue;

    // Synonym mapping:
    // Suggestion Topic <-> Feedback Topic
    // Feedback Details <-> Comments
    if (label === "Suggestion Topic" && fields["Feedback Topic"] !== undefined && String(fields["Feedback Topic"]).trim() === strVal) {
      continue;
    }
    if (label === "Comments" && fields["Feedback Details"] !== undefined && String(fields["Feedback Details"]).trim() === strVal) {
      continue;
    }
    if (label === "Feedback Topic" && fields["Suggestion Topic"] !== undefined && String(fields["Suggestion Topic"]).trim() === strVal && deduped.some((d) => d.label === "Suggestion Topic")) {
      continue;
    }

    if (seenValues.has(strVal)) {
      const prevLabel = seenValues.get(strVal)!;
      if (
        (prevLabel.includes("Topic") && label.includes("Topic")) ||
        (prevLabel.includes("Comment") && label.includes("Detail")) ||
        (prevLabel.includes("Detail") && label.includes("Comment")) ||
        prevLabel.toLowerCase() === label.toLowerCase()
      ) {
        continue;
      }
    }

    seenLabels.add(label);
    seenValues.set(strVal, label);
    deduped.push({ label, value: strVal });
  }

  return deduped;
}

/* --------------------------------------------------------------- requests */

export const api = {
  invalidate: (tags: string | string[]) => appCache.invalidateTags(tags),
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
          const fallback = await Promise.allSettled(chunk.map((uid) => api.getUserProfile(token, uid)));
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
    payload: import("../types/event-matrix").EventSubmissionPayload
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
    request<import("../types/event-matrix").EventMatrixResponse>(
      `/events/${encodeURIComponent(eventId)}/matrix`,
      token
    ),

  createMatrixColumn: (
    token: string,
    eventId: string,
    payload: import("../types/event-matrix").CreateMatrixColumnPayload
  ) =>
    request<import("../types/event-matrix").MatrixColumnDef>(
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
    payload: import("../types/event-matrix").UpdateMatrixCellPayload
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
    payload: import("../types/event-matrix").MatrixAttendanceUpdatePayload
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
    payload: import("../types/event-matrix").BatchUpdateMatrixPayload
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
    payload: import("../types/event-matrix").MatrixSettingsUpdatePayload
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
        return api.browseUsers(token, { search: params.search, page: params.page, page_size: params.page_size });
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

  /* --------------------------------------------------- Weekly Quizzes APIs */
  listQuizzes: (token: string, force?: boolean) =>
    appCache.fetch(
      "quizzes:list",
      () => request<QuizSummary[]>("/quizzes", token),
      { ttl: 60 * 1000, tags: ["quizzes"], force }
    ),

  getQuiz: (token: string, quizId: string, force?: boolean) =>
    appCache.fetch(
      `quizzes:detail:${quizId}`,
      () => request<QuizDetail>(`/quizzes/${encodeURIComponent(quizId)}`, token),
      { ttl: 30 * 1000, tags: ["quizzes", `quiz:${quizId}`], force }
    ),

  startQuiz: async (token: string, quizId: string) => {
    const res = await request<QuizStartResponse>(`/quizzes/${encodeURIComponent(quizId)}/start`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["quizzes", `quiz:${quizId}`]);
    return res;
  },

  saveQuizProgress: async (token: string, quizId: string, answers: Record<string, number>) => {
    const res = await request<{ saved_answers: Record<string, number>; updated_at: string }>(
      `/quizzes/${encodeURIComponent(quizId)}/progress`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ answers }),
      }
    );
    appCache.invalidateTags([`quiz:${quizId}`]);
    return res;
  },

  submitQuiz: async (token: string, quizId: string, answers: Record<string, number>) => {
    const res = await request<QuizSubmitResponse>(`/quizzes/${encodeURIComponent(quizId)}/submit`, token, {
      method: "POST",
      body: JSON.stringify({ answers }),
    });
    appCache.invalidateTags(["quizzes", `quiz:${quizId}`, "contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  adminListQuizzes: (token: string, force?: boolean) =>
    appCache.fetch(
      "quizzes:admin:list",
      () => request<AdminQuizSummary[]>("/quizzes/admin", token),
      { ttl: 30 * 1000, tags: ["quizzes", "admin:quizzes"], force }
    ),

  adminGetNextQuizWeek: (token: string) =>
    request<{ next_week_number: number }>("/quizzes/admin/next-week", token),

  adminGetQuiz: (token: string, quizId: string) =>
    request<AdminQuizDetail>(`/quizzes/admin/${encodeURIComponent(quizId)}`, token),

  adminCreateQuiz: async (token: string, payload: QuizCreatePayload) => {
    const res = await request<AdminQuizDetail>("/quizzes", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["quizzes", "admin:quizzes", "events", "dashboard"]);
    return res;
  },

  adminUpdateQuiz: async (token: string, quizId: string, payload: QuizUpdatePayload) => {
    const res = await request<AdminQuizDetail>(`/quizzes/${encodeURIComponent(quizId)}`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`, "events", "dashboard"]);
    return res;
  },

  adminDeleteQuiz: async (token: string, quizId: string) => {
    const res = await request<{ deleted: boolean; archived: boolean; quiz_id: string }>(
      `/quizzes/${encodeURIComponent(quizId)}`,
      token,
      { method: "DELETE" }
    );
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`, "events", "dashboard"]);
    return res;
  },

  adminParseQuizImport: (token: string, format: "json" | "csv", content: string) =>
    request<{ questions: QuizQuestionInput[]; count: number }>("/quizzes/parse-import", token, {
      method: "POST",
      body: JSON.stringify({ format, content }),
    }),

  adminGetQuizAnalytics: (token: string, quizId: string) =>
    request<QuizAnalytics>(`/quizzes/${encodeURIComponent(quizId)}/analytics`, token),

  adminAnnounceQuiz: async (token: string, quizId: string, force = true) => {
    const res = await request<{ success: boolean; announced: boolean; skipped: boolean; detail?: string | null; announced_at?: string | null }>(
      `/quizzes/${encodeURIComponent(quizId)}/announce?force=${force ? "true" : "false"}`,
      token,
      { method: "POST" }
    );
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`]);
    return res;
  },
};

export type QuizStatus = "draft" | "scheduled" | "archived";
export type QuizPhase = "draft" | "upcoming" | "live" | "ended" | "archived";
export type QuizRevealPolicy = "on_submit" | "after_close";

export type QuizQuestionInput = {
  id?: string | null;
  prompt: string;
  options: string[];
  correct_option_index: number;
  explanation?: string | null;
};

export type QuizQuestionPublic = {
  id: string;
  prompt: string;
  options: string[];
};

export type QuizQuestionReview = QuizQuestionPublic & {
  correct_option_index: number;
  explanation?: string | null;
  selected_option_index?: number | null;
  is_correct?: boolean | null;
};

export type QuizQuestionAdmin = QuizQuestionPublic & {
  correct_option_index: number;
  explanation?: string | null;
};

export type QuizAttemptSummary = {
  id: string;
  quiz_id: string;
  user_id: string;
  status: "in_progress" | "submitted";
  score?: number | null;
  max_score: number;
  points_awarded: number;
  contribution_id?: string | null;
  started_at: string;
  expires_at?: string | null;
  submitted_at?: string | null;
};

export type QuizSummary = {
  id: string;
  week_number: number;
  title: string;
  topic: string;
  description?: string | null;
  event_id?: string | null;
  starts_at: string;
  ends_at: string;
  status: QuizStatus;
  phase: QuizPhase;
  points_per_question: number;
  question_count: number;
  max_points: number;
  time_limit_minutes?: number | null;
  reveal_answers: QuizRevealPolicy;
  shuffle_questions: boolean;
  admin_only?: boolean;
  announced_at?: string | null;
  my_attempt?: QuizAttemptSummary | null;
};

export type QuizDetail = QuizSummary & {
  answers_revealed: boolean;
  questions: QuizQuestionPublic[];
  review?: QuizQuestionReview[] | null;
  saved_answers: Record<string, number>;
};

export type QuizStartResponse = {
  attempt: QuizAttemptSummary;
  questions: QuizQuestionPublic[];
  saved_answers: Record<string, number>;
};

export type QuizSubmitResponse = {
  attempt: QuizAttemptSummary;
  answers_revealed: boolean;
  review?: QuizQuestionReview[] | null;
};

export type AdminQuizSummary = QuizSummary & {
  attempt_count: number;
  submitted_count: number;
  average_score?: number | null;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type AdminQuizDetail = AdminQuizSummary & {
  questions: QuizQuestionAdmin[];
};

export type QuizCreatePayload = {
  week_number?: number | null;
  title?: string | null;
  topic: string;
  description?: string | null;
  starts_at: string;
  ends_at: string;
  status: QuizStatus;
  points_per_question?: number;
  time_limit_minutes?: number | null;
  reveal_answers?: QuizRevealPolicy;
  shuffle_questions?: boolean;
  admin_only?: boolean;
  questions: QuizQuestionInput[];
};

export type QuizUpdatePayload = Partial<QuizCreatePayload> & {
  clear_time_limit?: boolean;
};

export type QuizQuestionStat = {
  question_id: string;
  prompt: string;
  correct_count: number;
  total_answered: number;
  accuracy_pct: number;
};

export type QuizParticipantResult = {
  user_id: string;
  full_name: string;
  email?: string | null;
  avatar_url?: string | null;
  status: "in_progress" | "submitted";
  score?: number | null;
  max_score: number;
  points_awarded: number;
  started_at: string;
  submitted_at?: string | null;
};

export type QuizAnalytics = {
  quiz_id: string;
  week_number: number;
  title: string;
  topic: string;
  total_attempts: number;
  submitted_attempts: number;
  average_score?: number | null;
  max_score: number;
  question_stats: QuizQuestionStat[];
  participants: QuizParticipantResult[];
};

/**
 * The API replaces social_links wholesale rather than merging, so every key
 * must be sent every time — omitting one clears it.
 */
export type ProfileUpdate = {
  full_name?: string;
  avatar_url?: string | null;
  bio?: string | null;
  skills?: string[];
  social_links?: SocialLinks;
};

/* ---------------------------------------------------------------- display */

export const CATEGORY_LABEL: Record<TicketCategory, string> = {
  spg_registration: "Project group",
  compute_resource_request: "Compute resource request",
  learning_resource_request: "Learning resource request",
  resource_request: "Resource request",
  support: "Support",
  idea_jar: "Idea Jar Proposal",
  feedback: "Suggestions & Feedback",
  report: "Confidential report",
  misc: "General",
};

export const STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

export type TicketThread = {
  ticket: TicketSummary & {
    description: string;
    fields: { label: string; value: string }[];
    close_reason?: string | null;
    closed_at?: string | null;
    created_by_name?: string | null;
    created_by_email?: string | null;
    created_by_avatar?: string | null;
    assigned_to_name?: string | null;
    assigned_to_email?: string | null;
    assigned_to_avatar?: string | null;
    discord_meta?: ApiTicketDetail["discord_meta"];
  };
  messages: {
    id: string;
    sender_name: string;
    sender_role: string;
    content: string;
    attachments: string[];
    timestamp?: string | null;
    source?: string;
  }[];
};

export * from "../types/event-matrix";
