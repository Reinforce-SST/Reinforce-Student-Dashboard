"use client";

import React from "react";
import { toISTInputString, fromISTInputString } from "@/lib/eventsData";
import MemberIcon from "@/components/dashboard/MemberIcon";
import type {
  CustomFieldSchema,
  EventTrackSchema,
  TeamSettingsSchema,
  TimelineItemSchema,
  SubmissionConfigSchema,
  SubmissionCustomField,
} from "@/types/event-matrix";
import {
  buildIntakePresetField,
  type IntakePresetKind,
} from "./eventFormShared";
import styles from "./Admin.module.css";

interface EventAdvancedFormSectionsProps {
  sectionOffset: number;
  customFields: CustomFieldSchema[];
  setCustomFields: React.Dispatch<React.SetStateAction<CustomFieldSchema[]>>;
  eventTracks: EventTrackSchema[];
  setEventTracks: React.Dispatch<React.SetStateAction<EventTrackSchema[]>>;
  allowOpenTrackChange: boolean;
  setAllowOpenTrackChange: React.Dispatch<React.SetStateAction<boolean>>;
  teamSettings: TeamSettingsSchema;
  setTeamSettings: React.Dispatch<React.SetStateAction<TeamSettingsSchema>>;
  timelineItems: TimelineItemSchema[];
  setTimelineItems: React.Dispatch<React.SetStateAction<TimelineItemSchema[]>>;
  defaultMilestoneStartTime: string;
  submissionConfig: SubmissionConfigSchema;
  setSubmissionConfig: React.Dispatch<React.SetStateAction<SubmissionConfigSchema>>;
}

const INTAKE_PRESETS: ReadonlyArray<{
  kind: IntakePresetKind;
  label: string;
  highlight?: boolean;
}> = [
  { kind: "mess", label: "Mess Vendor Preference" },
  { kind: "tshirt", label: "T-Shirt Size" },
  { kind: "github", label: "GitHub / Portfolio URL" },
  { kind: "hardware", label: "Hardware Requirements" },
  { kind: "problem", label: "Problem Statement ID" },
  { kind: "blank", label: "Blank Question", highlight: true },
];

type BooleanSubmissionKey =
  | "enable_repo_url"
  | "require_repo_url"
  | "enable_slides_url"
  | "require_slides_url"
  | "enable_demo_url"
  | "require_demo_url"
  | "enable_paper_link"
  | "require_paper_link"
  | "enable_notes"
  | "require_notes"
  | "allow_problem_statement_selection"
  | "require_problem_statement";

const STANDARD_DELIVERABLES: ReadonlyArray<{
  title: string;
  enableKey: BooleanSubmissionKey;
  requireKey: BooleanSubmissionKey;
  requireLabel: string;
  accent?: boolean;
}> = [
  {
    title: "Code Repository URL",
    enableKey: "enable_repo_url",
    requireKey: "require_repo_url",
    requireLabel: "Mandatory to submit",
  },
  {
    title: "Presentation Deck / Pitch Slides",
    enableKey: "enable_slides_url",
    requireKey: "require_slides_url",
    requireLabel: "Mandatory to submit",
  },
  {
    title: "Live Product Demo / Video Link",
    enableKey: "enable_demo_url",
    requireKey: "require_demo_url",
    requireLabel: "Mandatory to submit",
  },
  {
    title: "Technical Writeup / Paper Link",
    enableKey: "enable_paper_link",
    requireKey: "require_paper_link",
    requireLabel: "Mandatory to submit",
  },
  {
    title: "Project Brief / Submission Notes",
    enableKey: "enable_notes",
    requireKey: "require_notes",
    requireLabel: "Mandatory to submit",
  },
  {
    title: "Idea Jar Problem Statement Picker",
    enableKey: "allow_problem_statement_selection",
    requireKey: "require_problem_statement",
    requireLabel: "Mandatory for teams to pick a problem",
    accent: true,
  },
];

/**
 * Shared advanced event configuration sections (intake fields, tracks, team
 * governance, timeline milestones, and deliverables) used by both Create and Edit panels.
 */
export default function EventAdvancedFormSections({
  sectionOffset,
  customFields,
  setCustomFields,
  eventTracks,
  setEventTracks,
  allowOpenTrackChange,
  setAllowOpenTrackChange,
  teamSettings,
  setTeamSettings,
  timelineItems,
  setTimelineItems,
  defaultMilestoneStartTime,
  submissionConfig,
  setSubmissionConfig,
}: EventAdvancedFormSectionsProps) {
  const addIntakePreset = (preset: IntakePresetKind) => {
    setCustomFields((prev) => [...prev, buildIntakePresetField(preset, prev)]);
  };

  return (
    <>
      {/* Registration Form Builder (Custom Intake Questions) */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="edit" size={18} />
              {sectionOffset}. Registration Form Builder (Custom Intake Questions)
            </h3>
            <div className={styles.boxSubtitle}>
              Design custom questions asked during participant registration. Responses sync automatically to the Event Matrix and CSV export.
            </div>
          </div>
          <span className={styles.boxBadge}>
            {customFields.length} {customFields.length === 1 ? "QUESTION" : "QUESTIONS"} CONFIGURED
          </span>
        </div>

        <div>
          <label style={{ fontSize: "11px", fontWeight: "700", color: "#a1a1aa", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "6px" }}>
            Quick Add Common Questions:
          </label>
          <div className={styles.presetBtnGroup}>
            {INTAKE_PRESETS.map((preset) => (
              <button
                key={preset.kind}
                type="button"
                onClick={() => addIntakePreset(preset.kind)}
                className={styles.presetBtn}
                style={preset.highlight ? { borderColor: "#e5b731", color: "#e5b731" } : undefined}
              >
                <MemberIcon name="plus" size={12} /> {preset.label}
              </button>
            ))}
          </div>
        </div>

        {customFields.length === 0 ? (
          <div
            style={{
              padding: "24px",
              textAlign: "center",
              background: "#141416",
              borderRadius: "8px",
              border: "1px dashed #31343a",
              color: "#8c8c98",
              fontSize: "13px",
            }}
          >
            No custom intake questions added. Standard registrations will collect basic user profile info.
            <div style={{ marginTop: "8px" }}>
              Click any of the preset buttons above to add questions like Mess Vendor, T-Shirt Size, or Kit Needs.
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {customFields.map((cf, idx) => (
              <div
                key={cf.field_id || idx}
                style={{
                  background: "#141416",
                  border: "1px solid #31343a",
                  borderRadius: "10px",
                  padding: "16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontSize: "11px", fontWeight: "800", color: "#141416", background: "#e5b731", padding: "2px 6px", borderRadius: "4px" }}>
                      Q{idx + 1}
                    </span>
                    <span style={{ fontSize: "14px", fontWeight: "700", color: "#ffffff" }}>
                      {cf.label || "Untitled Question"}
                    </span>
                    <span style={{ fontSize: "11px", color: "#8c8c98" }}>({cf.field_id})</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setCustomFields((prev) => prev.filter((_, i) => i !== idx))}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "#f87171",
                      cursor: "pointer",
                      fontSize: "12px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <MemberIcon name="trash" size={13} /> Delete
                  </button>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "12px" }}>
                  <div>
                    <label style={{ fontSize: "11px", color: "#8c8c98" }}>Question Label</label>
                    <input
                      type="text"
                      value={cf.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, label: val } : item))
                        );
                      }}
                      className={styles.formInput}
                      placeholder="e.g. Mess Vendor Preference"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: "11px", color: "#8c8c98" }}>Field ID (slug)</label>
                    <input
                      type="text"
                      value={cf.field_id}
                      onChange={(e) => {
                        const val = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_");
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, field_id: val } : item))
                        );
                      }}
                      className={styles.formInput}
                      placeholder="mess_vendor"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: "11px", color: "#8c8c98" }}>Field Type</label>
                    <select
                      value={cf.field_type}
                      onChange={(e) => {
                        const val = e.target.value as CustomFieldSchema["field_type"];
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, field_type: val } : item))
                        );
                      }}
                      className={styles.formSelect}
                    >
                      <option value="text">Short Text</option>
                      <option value="select">Dropdown Select</option>
                      <option value="boolean">Boolean Toggle (Yes / No)</option>
                      <option value="url">URL Link</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: "11px", color: "#8c8c98" }}>Applies To</label>
                    <select
                      value={cf.applies_to}
                      onChange={(e) => {
                        const val = e.target.value as "individual" | "team";
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, applies_to: val } : item))
                        );
                      }}
                      className={styles.formSelect}
                    >
                      <option value="individual">Each Individual Member</option>
                      <option value="team">Whole Team / Project Level</option>
                    </select>
                  </div>
                </div>

                {cf.field_type === "select" && (
                  <div>
                    <label style={{ fontSize: "11px", color: "#8c8c98" }}>
                      Dropdown Options (comma-separated list)
                    </label>
                    <input
                      type="text"
                      value={(cf.options || []).join(", ")}
                      onChange={(e) => {
                        const opts = e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean);
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, options: opts } : item))
                        );
                      }}
                      className={styles.formInput}
                      placeholder="e.g. Subway, Dominos, Campus Mess"
                    />
                  </div>
                )}

                <div style={{ display: "flex", gap: "20px", marginTop: "2px" }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#d4d4d8", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={cf.required}
                      onChange={(e) =>
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, required: e.target.checked } : item))
                        )
                      }
                    />
                    <span>Required to complete registration</span>
                  </label>

                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#d4d4d8", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={cf.sync_to_matrix}
                      onChange={(e) =>
                        setCustomFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, sync_to_matrix: e.target.checked } : item))
                        )
                      }
                    />
                    <span>Auto-create column in Event Matrix</span>
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sub-Tracks & Themes (Hackathons) */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="rocket" size={18} />
              {sectionOffset + 1}. Internal Tracks & Problem Statements (Optional)
            </h3>
            <div className={styles.boxSubtitle}>
              Create themed tracks (e.g. FinTech, AI Agents) with optional team limits for hackathons.
            </div>
          </div>
          <span className={styles.boxBadge}>
            {eventTracks.length} {eventTracks.length === 1 ? "TRACK" : "TRACKS"}
          </span>
        </div>

        {eventTracks.map((tr, idx) => (
          <div
            key={tr.track_id || idx}
            style={{
              background: "#141416",
              border: "1px solid #31343a",
              borderRadius: "8px",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "13px", fontWeight: "700", color: "#e5b731" }}>
                Track #{idx + 1}: {tr.name || "Untitled Track"}
              </span>
              <button
                type="button"
                onClick={() => setEventTracks((prev) => prev.filter((_, i) => i !== idx))}
                style={{ background: "transparent", border: "none", color: "#f87171", cursor: "pointer", fontSize: "12px" }}
              >
                <MemberIcon name="close" size={12} /> Remove
              </button>
            </div>

            <div className={styles.formRowThree}>
              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>Track Name</label>
                <input
                  type="text"
                  value={tr.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEventTracks((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, name: val } : item))
                    );
                  }}
                  className={styles.formInput}
                  placeholder="e.g. FinTech & DeFi"
                />
              </div>

              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>Track ID</label>
                <input
                  type="text"
                  value={tr.track_id}
                  onChange={(e) => {
                    const val = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_");
                    setEventTracks((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, track_id: val } : item))
                    );
                  }}
                  className={styles.formInput}
                  placeholder="fintech"
                />
              </div>

              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>Max Teams Cap (optional)</label>
                <input
                  type="number"
                  value={tr.max_teams || ""}
                  onChange={(e) => {
                    const val = e.target.value === "" ? undefined : Number(e.target.value);
                    setEventTracks((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, max_teams: val } : item))
                    );
                  }}
                  className={styles.formInput}
                  placeholder="Unlimited"
                />
              </div>
            </div>
          </div>
        ))}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
          <button
            type="button"
            onClick={() =>
              setEventTracks((prev) => [
                ...prev,
                {
                  track_id: `track_${Date.now().toString(36)}`,
                  name: `Track ${prev.length + 1}`,
                  description: "",
                },
              ])
            }
            className={styles.presetBtn}
          >
            <MemberIcon name="plus" size={12} /> Add Sub-Track
          </button>

          <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#d4d4d8", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={allowOpenTrackChange}
              onChange={(e) => setAllowOpenTrackChange(e.target.checked)}
            />
            <span>Allow teams to change tracks before the registration deadline</span>
          </label>
        </div>
      </div>

      {/* Team Governance & Roster Locking */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="lock" size={18} />
              {sectionOffset + 2}. Team Governance & Roster Locking
            </h3>
            <div className={styles.boxSubtitle}>
              Control invite codes, solo matching pools, and lock rosters before judging begins.
            </div>
          </div>
          <span className={styles.boxBadge}>GOVERNANCE</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
          <label className={styles.batchOption}>
            <input
              type="checkbox"
              checked={teamSettings.allow_team_creation}
              onChange={(e) =>
                setTeamSettings((prev) => ({ ...prev, allow_team_creation: e.target.checked }))
              }
            />
            Allow participants to create teams
          </label>

          <label className={styles.batchOption}>
            <input
              type="checkbox"
              checked={teamSettings.require_join_approval}
              onChange={(e) =>
                setTeamSettings((prev) => ({ ...prev, require_join_approval: e.target.checked }))
              }
            />
            Require team invite code to join
          </label>

          <label className={styles.batchOption}>
            <input
              type="checkbox"
              checked={teamSettings.allow_solo_pool}
              onChange={(e) =>
                setTeamSettings((prev) => ({ ...prev, allow_solo_pool: e.target.checked }))
              }
            />
            Enable &quot;Looking for Team&quot; solo matching pool
          </label>
        </div>

        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>
              <span>Roster Lock Timestamp (Deadline)</span>
              <span className={styles.formLabelHint}>Members cannot swap or leave teams after this date</span>
            </label>
            <input
              type="datetime-local"
              value={toISTInputString(teamSettings.lock_rosters_at)}
              onChange={(e) =>
                setTeamSettings((prev) => ({
                  ...prev,
                  lock_rosters_at: e.target.value ? fromISTInputString(e.target.value) : null,
                }))
              }
              className={styles.formInput}
            />
          </div>

          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Auto-convert to SPG</label>
            <label className={styles.batchOption} style={{ marginTop: "10px" }}>
              <input
                type="checkbox"
                checked={teamSettings.auto_convert_to_spg}
                onChange={(e) =>
                  setTeamSettings((prev) => ({ ...prev, auto_convert_to_spg: e.target.checked }))
                }
              />
              Automatically mint SPGs for all teams when rosters lock
            </label>
          </div>
        </div>
      </div>

      {/* Event Timeline & Milestone Schedule */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="clock" size={18} />
              {sectionOffset + 3}. Event Timeline & Milestone Schedule
            </h3>
            <div className={styles.boxSubtitle}>
              Set up live stages, checkpoints, and submission deadlines for participants.
            </div>
          </div>
          <span className={styles.boxBadge}>
            {timelineItems.length} {timelineItems.length === 1 ? "STAGE" : "STAGES"}
          </span>
        </div>

        {timelineItems.map((item, idx) => (
          <div
            key={item.id || idx}
            style={{
              background: "#141416",
              border: item.is_submission_deadline ? "1px solid rgba(229, 183, 49, 0.4)" : "1px solid #31343a",
              borderRadius: "8px",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "11px", fontWeight: "800", color: "#141416", background: "#e5b731", padding: "2px 6px", borderRadius: "4px" }}>
                  Stage {idx + 1}
                </span>
                <span style={{ fontSize: "13px", fontWeight: "700", color: "#ffffff" }}>
                  {item.title || "Untitled Stage"}
                </span>
                {item.is_submission_deadline && (
                  <span style={{ fontSize: "10.5px", fontWeight: "700", color: "#f87171", background: "rgba(248, 113, 113, 0.12)", padding: "1px 6px", borderRadius: "4px" }}>
                    SUBMISSION DEADLINE
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTimelineItems((prev) => prev.filter((_, i) => i !== idx))}
                style={{ background: "transparent", border: "none", color: "#f87171", cursor: "pointer", fontSize: "12px" }}
              >
                <MemberIcon name="close" size={12} /> Remove
              </button>
            </div>

            <div className={styles.formRowThree}>
              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>Milestone Title</label>
                <input
                  type="text"
                  value={item.title}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTimelineItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, title: val } : m))
                    );
                  }}
                  className={styles.formInput}
                  placeholder="e.g. Checkpoint 1: Mentoring"
                />
              </div>

              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>Start Time</label>
                <input
                  type="datetime-local"
                  value={toISTInputString(item.start_time)}
                  onChange={(e) => {
                    const val = e.target.value ? fromISTInputString(e.target.value) : "";
                    setTimelineItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, start_time: val } : m))
                    );
                  }}
                  className={styles.formInput}
                />
              </div>

              <div>
                <label style={{ fontSize: "11px", color: "#8c8c98" }}>End Time (optional)</label>
                <input
                  type="datetime-local"
                  value={toISTInputString(item.end_time)}
                  onChange={(e) => {
                    const val = e.target.value ? fromISTInputString(e.target.value) : "";
                    setTimelineItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, end_time: val } : m))
                    );
                  }}
                  className={styles.formInput}
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: "20px", alignItems: "center" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#d4d4d8", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={item.is_submission_deadline}
                  onChange={(e) =>
                    setTimelineItems((prev) =>
                      prev.map((m, i) => (i === idx ? { ...m, is_submission_deadline: e.target.checked } : m))
                    )
                  }
                />
                <span>This stage is the project submission deadline</span>
              </label>
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            setTimelineItems((prev) => [
              ...prev,
              {
                id: `stage_${Date.now().toString(36)}`,
                title: `Milestone ${prev.length + 1}`,
                start_time: defaultMilestoneStartTime || new Date().toISOString(),
                is_submission_deadline: false,
              },
            ])
          }
          className={styles.presetBtn}
          style={{ width: "fit-content" }}
        >
          <MemberIcon name="plus" size={12} /> Add Milestone Stage
        </button>
      </div>

      {/* Project Deliverables & Submission Form Setup */}
      <div className={styles.boxCard}>
        <div className={styles.boxHeader}>
          <div>
            <h3 className={styles.boxTitle}>
              <MemberIcon name="articles" size={18} />
              {sectionOffset + 4}. Project Deliverables & Submission Form Setup
            </h3>
            <div className={styles.boxSubtitle}>
              Configure what project deliverables students and teams must submit (GitHub, pitch deck, video demo, writeup, problem statement selection, custom links).
            </div>
          </div>
          <span className={styles.boxBadge}>DELIVERABLES CONFIG</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "12px", fontWeight: "700", color: "#e5b731", textTransform: "uppercase" }}>
            Standard Submission Deliverables
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "12px" }}>
            {STANDARD_DELIVERABLES.map((item) => {
              const enabled = Boolean(submissionConfig[item.enableKey] ?? true);
              const required = Boolean(submissionConfig[item.requireKey] ?? false);
              return (
                <div
                  key={item.enableKey}
                  style={{ background: "#151518", border: "1px solid #2b2e35", borderRadius: "8px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: "700", fontSize: "13px", color: item.accent ? "#e5b731" : "#ffffff" }}>
                      {item.title}
                    </span>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) =>
                        setSubmissionConfig((prev) => ({ ...prev, [item.enableKey]: e.target.checked }))
                      }
                    />
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#8c8c98", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      disabled={!enabled}
                      checked={required}
                      onChange={(e) =>
                        setSubmissionConfig((prev) => ({ ...prev, [item.requireKey]: e.target.checked }))
                      }
                    />
                    <span>{item.requireLabel}</span>
                  </label>
                </div>
              );
            })}
          </div>

          {/* Custom Deliverable Links / Fields */}
          <div style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "12px", fontWeight: "700", color: "#e5b731", textTransform: "uppercase" }}>
              Custom Deliverable Fields (e.g. Figma link, Dataset URL, Model checkpoints)
            </div>

            {(submissionConfig.custom_fields || []).map((cf, idx) => (
              <div key={cf.field_id || idx} style={{ background: "#151518", border: "1px solid #2b2e35", borderRadius: "8px", padding: "12px", display: "grid", gridTemplateColumns: "1.5fr 1fr 1fr auto auto", gap: "10px", alignItems: "center" }}>
                <div>
                  <label style={{ fontSize: "10px", color: "#8c8c98" }}>Field Label</label>
                  <input
                    type="text"
                    value={cf.label}
                    placeholder="e.g. Figma Design Link"
                    onChange={(e) => {
                      const updated = [...(submissionConfig.custom_fields || [])];
                      updated[idx] = { ...updated[idx], label: e.target.value };
                      setSubmissionConfig((prev) => ({ ...prev, custom_fields: updated }));
                    }}
                    className={styles.formInput}
                  />
                </div>
                <div>
                  <label style={{ fontSize: "10px", color: "#8c8c98" }}>Field Type</label>
                  <select
                    value={cf.field_type}
                    onChange={(e) => {
                      const updated = [...(submissionConfig.custom_fields || [])];
                      updated[idx] = { ...updated[idx], field_type: e.target.value as "url" | "text" };
                      setSubmissionConfig((prev) => ({ ...prev, custom_fields: updated }));
                    }}
                    className={styles.formInput}
                  >
                    <option value="url">URL Link</option>
                    <option value="text">Text Input</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: "10px", color: "#8c8c98" }}>Placeholder</label>
                  <input
                    type="text"
                    value={cf.placeholder || ""}
                    placeholder="https://..."
                    onChange={(e) => {
                      const updated = [...(submissionConfig.custom_fields || [])];
                      updated[idx] = { ...updated[idx], placeholder: e.target.value };
                      setSubmissionConfig((prev) => ({ ...prev, custom_fields: updated }));
                    }}
                    className={styles.formInput}
                  />
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px", color: "#d4d4d8", marginTop: "14px", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cf.required}
                    onChange={(e) => {
                      const updated = [...(submissionConfig.custom_fields || [])];
                      updated[idx] = { ...updated[idx], required: e.target.checked };
                      setSubmissionConfig((prev) => ({ ...prev, custom_fields: updated }));
                    }}
                  />
                  <span>Required</span>
                </label>
                <button
                  type="button"
                  style={{ marginTop: "14px", background: "transparent", border: "none", color: "#ef4444", cursor: "pointer" }}
                  onClick={() => {
                    const updated = (submissionConfig.custom_fields || []).filter((_, i) => i !== idx);
                    setSubmissionConfig((prev) => ({ ...prev, custom_fields: updated }));
                  }}
                  title="Remove Field"
                >
                  ✕
                </button>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const newField: SubmissionCustomField = {
                  field_id: `deliverable_${Date.now().toString(36)}`,
                  label: "New Deliverable Link",
                  field_type: "url",
                  placeholder: "https://...",
                  required: false,
                };
                setSubmissionConfig((prev) => ({
                  ...prev,
                  custom_fields: [...(prev.custom_fields || []), newField],
                }));
              }}
              className={styles.presetBtn}
              style={{ width: "fit-content" }}
            >
              <MemberIcon name="plus" size={12} /> Add Custom Deliverable Field
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
