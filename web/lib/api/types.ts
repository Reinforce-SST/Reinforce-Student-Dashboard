/**
 * Shared API DTO types, display label maps, and ticket field helpers.
 */
import type {
  SPGRecord,
  SPGReportRecord,
  SPGMilestone,
  SPGMilestoneCreate,
  SPGMilestoneUpdate,
  SPGSubmilestoneCreate,
} from "../spgData";

export type {
  SPGRecord,
  SPGReportRecord,
  SPGMilestone,
  SPGMilestoneCreate,
  SPGMilestoneUpdate,
  SPGSubmilestoneCreate,
};

export type {
  ContributionRecord,
  PublicContributionRecord,
  ContributionPage,
} from "../contributionData";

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
  custom_registration_fields?: import("../../types/event-matrix").CustomFieldSchema[];
  event_tracks?: import("../../types/event-matrix").EventTrackSchema[];
  allow_open_track_change?: boolean;
  team_settings?: import("../../types/event-matrix").TeamSettingsSchema;
  timeline?: import("../../types/event-matrix").TimelineItemSchema[];
  submission_config?: import("../../types/event-matrix").SubmissionConfigSchema;
  matrix_columns?: import("../../types/event-matrix").MatrixColumnDef[];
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
  custom_registration_fields?: import("../../types/event-matrix").CustomFieldSchema[];
  event_tracks?: import("../../types/event-matrix").EventTrackSchema[];
  allow_open_track_change?: boolean;
  team_settings?: import("../../types/event-matrix").TeamSettingsSchema;
  timeline?: import("../../types/event-matrix").TimelineItemSchema[];
  submission_config?: import("../../types/event-matrix").SubmissionConfigSchema;
  matrix_columns?: import("../../types/event-matrix").MatrixColumnDef[];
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

export type ApiTicketMessage = {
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

export * from "../../types/event-matrix";

