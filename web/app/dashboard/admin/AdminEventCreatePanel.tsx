"use client";

import React, { useState, useRef, useMemo } from "react";
import { api } from "@/lib/api";
import { readImagePreview } from "@/lib/imageUpload";
import {
  getEventGraduationBatches,
  toISTInputString,
  fromISTInputString,
  parseDateOrIST,
  formatBannerDate,
  formatBannerTime,
} from "@/lib/eventsData";
import MemberIcon from "@/components/dashboard/MemberIcon";
import type {
  CustomFieldSchema,
  EventTrackSchema,
  TeamSettingsSchema,
  TimelineItemSchema,
  SubmissionConfigSchema,
} from "@/types/event-matrix";
import styles from "./Admin.module.css";
import {
  DEFAULT_SUBMISSION_CONFIG,
  formatEventDurationLabel,
} from "./eventFormShared";
import EventAdvancedFormSections from "./EventAdvancedFormSections";

interface AdminEventCreatePanelProps {
  token: string;
  onCreated: (message: string, slugOrId?: string) => void;
  onError: (message: string) => void;
}

export default function AdminEventCreatePanel({
  token,
  onCreated,
  onError,
}: AdminEventCreatePanelProps) {
  // --- Section 1: Banner & Hero Poster ---
  const [eventBannerUrl, setEventBannerUrl] = useState("");
  const [eventFilePreview, setEventFilePreview] = useState<string | null>(null);
  const [eventFile, setEventFile] = useState<File | null>(null);
  const [bannerBadgeText, setBannerBadgeText] = useState("");
  const [bannerCtaText, setBannerCtaText] = useState("RSVP Now");
  const [bannerCtaUrl, setBannerCtaUrl] = useState("");
  const eventFileInputRef = useRef<HTMLInputElement>(null);

  // --- Section 2: General Information ---
  const [eventTitle, setEventTitle] = useState("");
  const [eventSlug, setEventSlug] = useState("");
  const [eventType, setEventType] = useState("Workshop");
  const [eventTrack, setEventTrack] = useState("research");
  const [eventFormat, setEventFormat] = useState("offline");
  const [eventSummary, setEventSummary] = useState("");
  const [eventDetailedInfo, setEventDetailedInfo] = useState("");
  const [curriculumTab, setCurriculumTab] = useState<"edit" | "preview">("edit");

  // --- Section 3: Venue & Schedule ---
  const [eventVenueName, setEventVenueName] = useState("Guild Main Lab");
  const [eventRoom, setEventRoom] = useState("Room 402");
  const [eventMeetingUrl, setEventMeetingUrl] = useState("");
  const [eventStartDateTime, setEventStartDateTime] = useState("");
  const [eventEndDateTime, setEventEndDateTime] = useState("");
  const [eventRegDeadline, setEventRegDeadline] = useState("");

  // --- Section 4: Participation & Eligibility ---
  const [eventAccessScope, setEventAccessScope] = useState("open_to_all");
  const eventGraduationBatches = getEventGraduationBatches();
  const [eventEligibleBatches, setEventEligibleBatches] = useState<number[]>(getEventGraduationBatches);
  const [eventParticipationMode, setEventParticipationMode] = useState<"solo" | "team">("solo");
  const [eventMinTeamSize, setEventMinTeamSize] = useState(1);
  const [eventMaxTeamSize, setEventMaxTeamSize] = useState(1);
  const [eventMaxParticipants, setEventMaxParticipants] = useState<number | "">("");
  const [eventFormsTeamSpg, setEventFormsTeamSpg] = useState(true);
  const [eventPointsReward, setEventPointsReward] = useState<number | "">(50);

  // --- Section 5: Custom Registration Form Builder ---
  const [customFields, setCustomFields] = useState<CustomFieldSchema[]>([]);

  // --- Section 6: Open Tracks / Themes ---
  const [eventTracks, setEventTracks] = useState<EventTrackSchema[]>([]);
  const [allowOpenTrackChange, setAllowOpenTrackChange] = useState(true);

  // --- Section 7: Team Governance & Roster Locking ---
  const [teamSettings, setTeamSettings] = useState<TeamSettingsSchema>({
    allow_team_creation: true,
    require_join_approval: true,
    allow_solo_pool: false,
    lock_rosters_at: null,
    auto_convert_to_spg: false,
  });

  // --- Section 8: Timeline Milestones Schedule ---
  const [timelineItems, setTimelineItems] = useState<TimelineItemSchema[]>([]);

  // --- Section 9: Project Deliverables & Submission Form Setup ---
  const [submissionConfig, setSubmissionConfig] = useState<SubmissionConfigSchema>({
    ...DEFAULT_SUBMISSION_CONFIG,
    custom_fields: [],
  });

  // --- Section 10: Publishing & External Resources ---
  const [eventSlidesUrl, setEventSlidesUrl] = useState("");
  const [eventDiscordThread, setEventDiscordThread] = useState("");
  const [eventStatus, setEventStatus] = useState("published");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Handle poster image pick
  const handleEventFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readImagePreview(file)
      .then((preview) => {
        setEventFile(file);
        setEventFilePreview(preview);
      })
      .catch((err) => {
        onError(err instanceof Error ? err.message : "Could not read image.");
      });
  };

  // Duration in hours/minutes
  const durationLabel = useMemo(
    () => formatEventDurationLabel(eventStartDateTime, eventEndDateTime),
    [eventStartDateTime, eventEndDateTime]
  );

  // Live banner presentation metadata for exact student dashboard preview
  const activePosterSrc =
    eventFilePreview ||
    eventBannerUrl.trim() ||
    "/banners/reinforce-placeholder.png";

  const effectiveBadge =
    bannerBadgeText.trim() ||
    (eventType ? eventType.toUpperCase() : "EVENT");

  const effectiveFormat =
    eventFormat === "offline"
      ? "OFFLINE (CAMPUS)"
      : eventFormat === "online"
      ? "ONLINE"
      : "HYBRID";

  const metaLineParts: string[] = [];
  const dateStr = formatBannerDate(eventStartDateTime);
  if (dateStr) metaLineParts.push(dateStr);
  const timeStr = formatBannerTime(eventStartDateTime);
  if (timeStr) metaLineParts.push(`${timeStr} IST`);
  if (eventVenueName.trim()) {
    metaLineParts.push(eventVenueName.trim() + (eventRoom.trim() ? ` • ${eventRoom.trim()}` : ""));
  }
  if (eventPointsReward !== "" && Number(eventPointsReward) > 0) {
    metaLineParts.push(`${eventPointsReward} Merit Pts`);
  }
  const effectiveMetaLine = metaLineParts.join(" • ") || "Event details to be announced";

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!eventTitle.trim() || !eventSummary.trim() || !eventType.trim()) {
      onError("Event title, event type, and summary description are required.");
      return;
    }
    if (eventEligibleBatches.length === 0) {
      onError("Select at least one eligible graduation batch.");
      return;
    }
    if (!eventStartDateTime) {
      onError("Start date & time is required.");
      return;
    }

    const startDateObj = parseDateOrIST(eventStartDateTime);
    const endDateObj = eventEndDateTime ? parseDateOrIST(eventEndDateTime) : null;
    const deadlineDateObj = eventRegDeadline ? parseDateOrIST(eventRegDeadline) : null;

    if (
      !startDateObj ||
      isNaN(startDateObj.getTime()) ||
      (endDateObj && isNaN(endDateObj.getTime())) ||
      (deadlineDateObj && isNaN(deadlineDateObj.getTime()))
    ) {
      onError("Enter valid event dates before publishing.");
      return;
    }
    if (endDateObj && endDateObj <= startDateObj) {
      onError("The event end time must be after its start time.");
      return;
    }

    setIsSubmitting(true);

    try {
      let finalImageUrl = eventBannerUrl.trim();
      if (eventFile) {
        const uploadRes = await api.adminUploadEventMedia(token, eventFile);
        finalImageUrl = uploadRes.url;
      }

      const durationMinutes = endDateObj
        ? Math.max(1, Math.round((endDateObj.getTime() - startDateObj.getTime()) / 60000))
        : undefined;

      const payload = {
        title: eventTitle.trim(),
        slug: eventSlug.trim() || undefined,
        description: eventSummary.trim(),
        detailed_info: eventDetailedInfo.trim() || undefined,
        event_type: eventType.trim(),
        track: eventTrack,
        format: eventFormat,
        venue_info: {
          venue_name: eventVenueName.trim() || undefined,
          room: eventRoom.trim() || undefined,
          meeting_url: eventMeetingUrl.trim() || undefined,
        },
        schedule: {
          start_time: startDateObj.toISOString(),
          end_time: endDateObj ? endDateObj.toISOString() : undefined,
          duration_minutes: durationMinutes,
          registration_deadline: deadlineDateObj?.toISOString(),
        },
        eligibility: {
          access_scope: eventAccessScope,
          allowed_years: eventEligibleBatches,
          allowed_tiers: ["beginner", "advanced", "all"],
          allowed_tracks: ["all"],
          is_mandatory: false,
        },
        participation: {
          mode: eventParticipationMode,
          min_team_size: Number(eventMinTeamSize),
          max_team_size: Number(eventMaxTeamSize),
          max_participants: eventMaxParticipants ? Number(eventMaxParticipants) : undefined,
          requires_event_spg: eventParticipationMode === "team" && eventFormsTeamSpg,
          spg_auto_disband_days: 3,
        },
        points_reward: {
          attendance_points: Number(eventPointsReward || 0),
          track: eventTrack,
        },
        resources: {
          slides_url: eventSlidesUrl.trim() || undefined,
          discord_thread_id: eventDiscordThread.trim() || undefined,
        },
        banner_url: finalImageUrl || undefined,
        banner_badge_text: bannerBadgeText.trim() || undefined,
        banner_cta_text: bannerCtaText.trim() || undefined,
        banner_cta_url: bannerCtaUrl.trim() || undefined,
        custom_registration_fields: customFields,
        event_tracks: eventTracks,
        allow_open_track_change: allowOpenTrackChange,
        team_settings: teamSettings,
        timeline: timelineItems,
        submission_config: submissionConfig,
        status: eventStatus,
      };

      const result = await api.adminCreateEvent(token, payload);
      onCreated(
        `Event "${result.title}" created successfully ${
          eventStatus === "draft" ? "(Saved in Draft Mode)" : "(Published to Calendar)"
        }!`,
        result.slug || result.id
      );
    } catch (err: unknown) {
      console.error("Failed to create event:", err);
      const msg = err instanceof Error ? err.message : "Failed to create event.";
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
      {/* =========================================================================
          BOX 1: EVENT BANNER & EXACT DASHBOARD HERO PREVIEW (TOP SECTION)
          ========================================================================= */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="image" size={18} />
              1. Event Banner & Student Dashboard Hero Display
            </h3>
            <div className={styles.boxSubtitle}>
              Upload a 16:9 poster and preview exactly how this featured event appears on the student dashboard hero slider.
            </div>
          </div>
          <span className={styles.boxBadge}>TOP HERO DISPLAY</span>
        </div>

        {/* 1:1 Exact Dashboard Hero Banner Live Preview */}
        <div>
          <div style={{ fontSize: "11px", fontWeight: "700", color: "#e5b731", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "8px" }}>
            Live Student Overview Banner Preview (Exact Replica)
          </div>

          <div className={styles.exactHeroBanner}>
            <div className={styles.exactHeroContent}>
              <div className={styles.exactHeroTopRow}>
                <div className={styles.exactHeroBadges}>
                  <span className={styles.exactCategoryBadge}>{effectiveBadge}</span>
                  <span className={styles.exactFormatBadge}>{effectiveFormat}</span>
                </div>
                <span className={styles.exactFeaturedLabel}>FEATURED</span>
              </div>

              <div>
                <h2 className={styles.exactHeroTitle}>
                  {eventTitle.trim() || "Multi-Agent Reinforcement Learning Masterclass"}
                </h2>
                <p className={styles.exactHeroDesc}>
                  {eventSummary.trim() ||
                    "Deep dive into cooperative and competitive multi-agent systems with hands-on labs and real-time execution."}
                </p>
              </div>

              <div className={styles.exactHeroMetaLine}>
                <MemberIcon name="calendar" size={13} />
                <span>{effectiveMetaLine}</span>
              </div>

              <div className={styles.exactHeroActionRow}>
                <button type="button" className={styles.exactHeroPrimaryBtn}>
                  {bannerCtaText.trim() || "RSVP Now"}
                </button>
                <span className={styles.exactHeroSecondaryLink}>View details →</span>
              </div>
            </div>

            <div className={styles.exactHeroPosterFrame}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePosterSrc}
                alt="Live Event Banner"
                className={styles.exactHeroPosterImg}
                onError={(e) => {
                  (e.target as HTMLImageElement).src = "/banners/reinforce-placeholder.png";
                }}
              />
            </div>
          </div>
        </div>

        {/* Upload Controls & Hero Customization */}
        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>
              <span>Upload Poster Image</span>
              <span className={styles.formLabelHint}>PNG, JPG, WebP up to 5MB (16:9 recommended)</span>
            </label>
            {eventFilePreview || eventBannerUrl ? (
              <div className={styles.imagePreviewBox}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={eventFilePreview || eventBannerUrl}
                  alt="Poster Preview"
                  className={styles.imagePreviewImg}
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/banners/reinforce-placeholder.png";
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    setEventFilePreview(null);
                    setEventFile(null);
                    setEventBannerUrl("");
                    if (eventFileInputRef.current) eventFileInputRef.current.value = "";
                  }}
                  className={styles.removeImageBtn}
                >
                  <MemberIcon name="trash" size={13} /> Remove Image
                </button>
              </div>
            ) : (
              <div
                className={styles.uploadDropzone}
                onClick={() => eventFileInputRef.current?.click()}
              >
                <span className={styles.uploadIcon}>
                  <MemberIcon name="image" size={32} />
                </span>
                <span className={styles.uploadTextPrimary}>Click to upload event banner / poster</span>
                <span className={styles.uploadTextSecondary}>16:9 ratio recommended (e.g. 1200×675px)</span>
              </div>
            )}
            <input
              type="file"
              ref={eventFileInputRef}
              onChange={handleEventFileChange}
              accept="image/png,image/jpeg,image/webp"
              className={styles.fileInputHidden}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Or Remote Image URL</label>
              <input
                type="text"
                value={eventBannerUrl}
                onChange={(e) => {
                  setEventBannerUrl(e.target.value);
                  setEventFile(null);
                  setEventFilePreview(null);
                }}
                placeholder="/banners/reinforce-placeholder.png or https://..."
                className={styles.formInput}
              />
            </div>

            <div className={styles.formRow}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>
                  <span>Hero Badge Label</span>
                  <span className={styles.formLabelHint}>Overrides default</span>
                </label>
                <input
                  type="text"
                  value={bannerBadgeText}
                  onChange={(e) => setBannerBadgeText(e.target.value)}
                  placeholder="e.g. MASTERCLASS, HACKATHON"
                  className={styles.formInput}
                />
              </div>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Hero CTA Button Text</label>
                <input
                  type="text"
                  value={bannerCtaText}
                  onChange={(e) => setBannerCtaText(e.target.value)}
                  placeholder="RSVP Now / Register"
                  className={styles.formInput}
                />
              </div>
            </div>

            <div className={styles.formGroup}>
              <label className={styles.formLabel}>
                <span>Hero Button Destination URL</span>
                <span className={styles.formLabelHint}>Default points to /dashboard/events/[slug]</span>
              </label>
              <input
                type="text"
                value={bannerCtaUrl}
                onChange={(e) => setBannerCtaUrl(e.target.value)}
                placeholder="/dashboard/events/my-event"
                className={styles.formInput}
              />
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          BOX 2: GENERAL INFORMATION
          ========================================================================= */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="info" size={18} />
              2. General Information
            </h3>
            <div className={styles.boxSubtitle}>
              Provide core titles, slugs, club track category, and detailed curriculum specifications.
            </div>
          </div>
          <span className={styles.boxBadge}>ESSENTIALS</span>
        </div>

        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Event Title *</label>
            <input
              type="text"
              value={eventTitle}
              onChange={(e) => {
                setEventTitle(e.target.value);
                if (!eventSlug || eventSlug.startsWith("evt-") || eventSlug === eventTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")) {
                  setEventSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""));
                }
              }}
              placeholder="e.g. Multi-Agent Reinforcement Learning Masterclass"
              className={styles.formInput}
              required
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>
              <span>URL Slug</span>
              <span className={styles.formLabelHint}>/dashboard/events/[slug]</span>
            </label>
            <input
              type="text"
              value={eventSlug}
              onChange={(e) => setEventSlug(e.target.value)}
              placeholder="multi-agent-rl-masterclass"
              className={styles.formInput}
            />
          </div>
        </div>

        <div className={styles.formRowThree}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Event Type *</label>
            <input
              type="text"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder="e.g. Workshop, Hackathon, Meetup"
              className={styles.formInput}
              required
            />
            <div className={styles.presetBtnGroup} style={{ marginTop: "6px" }}>
              {["Workshop", "Hackathon", "Meetup", "Contest", "AMA"].map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setEventType(t)}
                  className={styles.presetBtn}
                  style={{ padding: "3px 8px", fontSize: "11px" }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Track Category</label>
            <select
              value={eventTrack}
              onChange={(e) => setEventTrack(e.target.value)}
              className={styles.formSelect}
            >
              <option value="research">Research</option>
              <option value="product">Product</option>
              <option value="kaggle">Kaggle</option>
              <option value="misc">Misc</option>
              <option value="all">All</option>
            </select>
          </div>

          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Format</label>
            <select
              value={eventFormat}
              onChange={(e) => setEventFormat(e.target.value)}
              className={styles.formSelect}
            >
              <option value="offline">Offline (Campus)</option>
              <option value="online">Online (Discord / Meet)</option>
              <option value="hybrid">Hybrid</option>
            </select>
          </div>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.formLabel}>Summary Description (Card & Listing View) *</label>
          <textarea
            value={eventSummary}
            onChange={(e) => setEventSummary(e.target.value)}
            placeholder="Short 1-2 sentence overview of the event..."
            className={styles.formTextarea}
            rows={2}
            required
          />
        </div>

        <div className={styles.formGroup}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
            <label className={styles.formLabel} style={{ margin: 0 }}>
              <span>Detailed Markdown Curriculum & Specifications</span>
              <span className={styles.formLabelHint}>Supports headings, lists, code, prerequisites</span>
            </label>
            <div className={styles.modeSwitchContainer}>
              <button
                type="button"
                onClick={() => setCurriculumTab("edit")}
                className={`${styles.modeSwitchBtn} ${curriculumTab === "edit" ? styles.modeSwitchBtnActive : ""}`}
              >
                Markdown Editor
              </button>
              <button
                type="button"
                onClick={() => setCurriculumTab("preview")}
                className={`${styles.modeSwitchBtn} ${curriculumTab === "preview" ? styles.modeSwitchBtnActive : ""}`}
              >
                Preview
              </button>
            </div>
          </div>

          {curriculumTab === "edit" ? (
            <textarea
              value={eventDetailedInfo}
              onChange={(e) => setEventDetailedInfo(e.target.value)}
              placeholder="### Curriculum Modules&#10;1. Deep dive into QMIX & MADDPG&#10;2. Multi-Agent Gym Environments&#10;3. Final live challenge"
              className={styles.formTextarea}
              style={{ minHeight: "140px", fontFamily: "monospace" }}
            />
          ) : (
            <div
              style={{
                minHeight: "140px",
                background: "#141416",
                border: "1px solid #31343a",
                borderRadius: "8px",
                padding: "16px",
                color: "#d4d4d8",
                fontSize: "13px",
                whiteSpace: "pre-wrap",
                fontFamily: "inherit",
              }}
            >
              {eventDetailedInfo.trim() || "(No detailed markdown specifications provided yet)"}
            </div>
          )}
        </div>
      </div>

      {/* =========================================================================
          BOX 3: VENUE & SCHEDULE
          ========================================================================= */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="calendar" size={18} />
              3. Venue & Schedule
            </h3>
            <div className={styles.boxSubtitle}>
              Configure timing, registration deadlines, and physical/online location coordinates.
            </div>
          </div>
          {durationLabel && <span className={styles.boxBadge}>⏱ {durationLabel}</span>}
        </div>

        <div className={styles.formRowThree}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Venue Name</label>
            <input
              type="text"
              value={eventVenueName}
              onChange={(e) => setEventVenueName(e.target.value)}
              placeholder="e.g. Guild Main Lab"
              className={styles.formInput}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Room / Lab Number</label>
            <input
              type="text"
              value={eventRoom}
              onChange={(e) => setEventRoom(e.target.value)}
              placeholder="e.g. Room 402"
              className={styles.formInput}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Meeting URL (if online/hybrid)</label>
            <input
              type="text"
              value={eventMeetingUrl}
              onChange={(e) => setEventMeetingUrl(e.target.value)}
              placeholder="https://discord.gg/reinforce-sst"
              className={styles.formInput}
            />
          </div>
        </div>

        <div className={styles.formRowThree}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Start Date & Time *</label>
            <input
              type="datetime-local"
              value={toISTInputString(eventStartDateTime)}
              onChange={(e) => setEventStartDateTime(fromISTInputString(e.target.value))}
              className={styles.formInput}
              required
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>End Date & Time</label>
            <input
              type="datetime-local"
              value={toISTInputString(eventEndDateTime)}
              onChange={(e) => setEventEndDateTime(fromISTInputString(e.target.value))}
              className={styles.formInput}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Registration Deadline</label>
            <input
              type="datetime-local"
              value={toISTInputString(eventRegDeadline)}
              onChange={(e) => setEventRegDeadline(fromISTInputString(e.target.value))}
              className={styles.formInput}
            />
          </div>
        </div>
      </div>

      {/* =========================================================================
          BOX 4: PARTICIPATION, TEAMS & ELIGIBILITY
          ========================================================================= */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="award" size={18} />
              4. Participation, Teams & Eligibility
            </h3>
            <div className={styles.boxSubtitle}>
              Set solo/team constraints, batch eligibility, capacity limits, and attendance merit awards.
            </div>
          </div>
          <span className={styles.boxBadge}>
            {eventParticipationMode === "team" ? "TEAM EVENT" : "SOLO EVENT"}
          </span>
        </div>

        <div className={styles.formRowThree}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Access Scope</label>
            <select
              value={eventAccessScope}
              onChange={(e) => setEventAccessScope(e.target.value)}
              className={styles.formSelect}
            >
              <option value="open_to_all">Open to All Students</option>
              <option value="members_only">Club Members Only</option>
            </select>
          </div>

          <div className={styles.formGroup}>
            <label className={styles.formLabel} htmlFor="create-participation-mode">Participation Mode</label>
            <select
              id="create-participation-mode"
              aria-label="Participation Mode"
              value={eventParticipationMode}
              onChange={(e) => {
                const mode = e.target.value as "solo" | "team";
                setEventParticipationMode(mode);
                if (mode === "solo") {
                  setEventMinTeamSize(1);
                  setEventMaxTeamSize(1);
                } else {
                  setEventMinTeamSize(2);
                  setEventMaxTeamSize(4);
                }
              }}
              className={styles.formSelect}
            >
              <option value="solo">Solo Participant</option>
              <option value="team">Team Based (Hackathons / Project Groups)</option>
            </select>
          </div>

          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Attendance Merit Points</label>
            <input
              type="number"
              value={eventPointsReward}
              onChange={(e) => setEventPointsReward(e.target.value === "" ? "" : Number(e.target.value))}
              placeholder="e.g. 50"
              className={styles.formInput}
              min={0}
            />
          </div>
        </div>

        <div className={styles.formGroup}>
          <span className={styles.formLabel}>Eligible Graduation Batches</span>
          <div className={styles.batchOptions}>
            {eventGraduationBatches.map((batch) => (
              <label key={batch} className={styles.batchOption}>
                <input
                  type="checkbox"
                  checked={eventEligibleBatches.includes(batch)}
                  onChange={(e) =>
                    setEventEligibleBatches((selected) =>
                      e.target.checked
                        ? eventGraduationBatches.filter((y) => selected.includes(y) || y === batch)
                        : selected.filter((y) => y !== batch)
                    )
                  }
                />
                Class of {batch}
              </label>
            ))}
          </div>
        </div>

        <div className={styles.formRowThree}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Max Capacity (Slots)</label>
            <input
              type="number"
              value={eventMaxParticipants}
              onChange={(e) => setEventMaxParticipants(e.target.value === "" ? "" : Number(e.target.value))}
              placeholder="e.g. 100 (Leave blank for unlimited)"
              className={styles.formInput}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel} htmlFor="create-min-team-size">Min Team Size</label>
            <input
              id="create-min-team-size"
              aria-label="Min Team Size"
              type="number"
              value={eventMinTeamSize}
              onChange={(e) => setEventMinTeamSize(Number(e.target.value))}
              className={styles.formInput}
              disabled={eventParticipationMode === "solo"}
              min={1}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel} htmlFor="create-max-team-size">Max Team Size</label>
            <input
              id="create-max-team-size"
              aria-label="Max Team Size"
              type="number"
              value={eventMaxTeamSize}
              onChange={(e) => setEventMaxTeamSize(Number(e.target.value))}
              className={styles.formInput}
              disabled={eventParticipationMode === "solo"}
              min={1}
            />
          </div>
        </div>

        {eventParticipationMode === "team" && (
          <label className={styles.batchOption} style={{ marginTop: "4px" }}>
            <input
              type="checkbox"
              aria-label="Form a project group (SPG) for each registered team"
              checked={eventFormsTeamSpg}
              onChange={(e) => setEventFormsTeamSpg(e.target.checked)}
            />
            <span>Form a project group (SPG) for each registered team</span>
          </label>
        )}
      </div>

      <EventAdvancedFormSections
        sectionOffset={5}
        customFields={customFields}
        setCustomFields={setCustomFields}
        eventTracks={eventTracks}
        setEventTracks={setEventTracks}
        allowOpenTrackChange={allowOpenTrackChange}
        setAllowOpenTrackChange={setAllowOpenTrackChange}
        teamSettings={teamSettings}
        setTeamSettings={setTeamSettings}
        timelineItems={timelineItems}
        setTimelineItems={setTimelineItems}
        defaultMilestoneStartTime={eventStartDateTime}
        submissionConfig={submissionConfig}
        setSubmissionConfig={setSubmissionConfig}
      />

      {/* =========================================================================
          BOX 10: PUBLISHING STATUS & EXTERNAL RESOURCES
          ========================================================================= */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="check-circle" size={18} />
              10. External Links & Publishing Controls
            </h3>
            <div className={styles.boxSubtitle}>
              Link presentation slides, Discord threads, and select Draft Mode for internal testing.
            </div>
          </div>
          <span className={styles.boxBadge}>
            {eventStatus === "draft" ? "🔒 DRAFT MODE" : "PUBLIC"}
          </span>
        </div>

        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Slides Link URL</label>
            <input
              type="text"
              value={eventSlidesUrl}
              onChange={(e) => setEventSlidesUrl(e.target.value)}
              placeholder="https://slides.com/... or Google Slides"
              className={styles.formInput}
            />
          </div>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Discord Stage / Thread Link</label>
            <input
              type="text"
              value={eventDiscordThread}
              onChange={(e) => setEventDiscordThread(e.target.value)}
              placeholder="Discord thread ID or URL"
              className={styles.formInput}
            />
          </div>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.formLabel}>
            <span>Publishing Mode</span>
            <span className={styles.formLabelHint}>Draft events are strictly visible to admins only</span>
          </label>
          <select
            value={eventStatus}
            onChange={(e) => setEventStatus(e.target.value)}
            className={styles.formSelect}
          >
            <option value="published">Published (Live & Visible on Calendar)</option>
            <option value="draft">🔒 Draft Mode (Admin Only - for Workflow & Matrix Testing)</option>
          </select>
        </div>

        {eventStatus === "draft" && (
          <div
            style={{
              padding: "12px 16px",
              background: "rgba(229, 183, 49, 0.08)",
              border: "1px solid rgba(229, 183, 49, 0.3)",
              borderRadius: "8px",
              fontSize: "12.5px",
              color: "#e5b731",
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <MemberIcon name="lock" size={14} />
            <span>
              <strong>Draft Mode Active:</strong> Non-admin students will receive a 404. Admins can view the full event, test RSVP intake questions, and test the Event Matrix privately.
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className={styles.publishBtn}
          style={{ marginTop: "10px" }}
        >
          <MemberIcon name="plus" size={16} />
          {isSubmitting
            ? "Publishing Event..."
            : eventStatus === "draft"
            ? "Create Event (Save as Draft)"
            : "Publish Full Club Event"}
        </button>
      </div>
    </form>
  );
}
