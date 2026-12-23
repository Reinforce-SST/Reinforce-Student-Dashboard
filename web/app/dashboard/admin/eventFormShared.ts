import { parseDateOrIST } from "@/lib/eventsData";
import type {
  CustomFieldSchema,
  SubmissionConfigSchema,
} from "@/types/event-matrix";

export type IntakePresetKind =
  | "mess"
  | "tshirt"
  | "github"
  | "hardware"
  | "problem"
  | "blank";

export const DEFAULT_SUBMISSION_CONFIG: SubmissionConfigSchema = {
  enable_repo_url: true,
  require_repo_url: true,
  enable_slides_url: true,
  require_slides_url: true,
  enable_demo_url: true,
  require_demo_url: true,
  enable_paper_link: true,
  require_paper_link: true,
  enable_notes: true,
  require_notes: false,
  allow_problem_statement_selection: true,
  require_problem_statement: false,
  custom_fields: [],
};

function uniqueFieldId(existing: CustomFieldSchema[], baseId: string): string {
  const taken = new Set(existing.map((f) => f.field_id));
  if (!taken.has(baseId)) return baseId;
  let suffix = 2;
  while (taken.has(`${baseId}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}_${suffix}`;
}

/**
 * Build a registration intake preset field with guaranteed unique `field_id`
 * so repeated preset clicks never collide in React keys or `custom_responses`.
 */
export function buildIntakePresetField(
  preset: IntakePresetKind,
  existing: CustomFieldSchema[]
): CustomFieldSchema {
  switch (preset) {
    case "mess":
      return {
        field_id: uniqueFieldId(existing, "mess_vendor"),
        label: "Mess Vendor Preference",
        field_type: "select",
        options: ["Subway", "Dominos", "Campus Mess", "Other"],
        required: true,
        applies_to: "individual",
        sync_to_matrix: true,
      };
    case "tshirt":
      return {
        field_id: uniqueFieldId(existing, "tshirt_size"),
        label: "T-Shirt Size",
        field_type: "select",
        options: ["S", "M", "L", "XL", "XXL"],
        required: true,
        applies_to: "individual",
        sync_to_matrix: true,
      };
    case "github":
      return {
        field_id: uniqueFieldId(existing, "github_profile"),
        label: "GitHub Profile / Portfolio URL",
        field_type: "url",
        required: false,
        applies_to: "individual",
        sync_to_matrix: true,
      };
    case "hardware":
      return {
        field_id: uniqueFieldId(existing, "hardware_requirements"),
        label: "Hardware / Kit Requirements",
        field_type: "text",
        required: false,
        applies_to: "team",
        sync_to_matrix: true,
      };
    case "problem":
      return {
        field_id: uniqueFieldId(existing, "problem_statement_id"),
        label: "Selected Problem Statement ID",
        field_type: "text",
        required: false,
        applies_to: "team",
        sync_to_matrix: true,
      };
    case "blank":
    default:
      return {
        field_id: uniqueFieldId(existing, `field_${Date.now()}`),
        label: "Custom Question",
        field_type: "text",
        required: false,
        applies_to: "individual",
        sync_to_matrix: true,
      };
  }
}

export function formatEventDurationLabel(
  startDateTime: string,
  endDateTime: string
): string | null {
  if (!startDateTime || !endDateTime) return null;
  const startObj = parseDateOrIST(startDateTime);
  const endObj = parseDateOrIST(endDateTime);
  if (!startObj || !endObj) return null;
  const start = startObj.getTime();
  const end = endObj.getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
  const totalMinutes = Math.round((end - start) / 60000);
  const days = Math.floor(totalMinutes / 1440);
  if (days >= 1) return `${days} ${days === 1 ? "day" : "days"}`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours} hours`;
  return `${mins} minutes`;
}
