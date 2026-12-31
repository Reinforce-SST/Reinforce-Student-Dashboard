import type { IconName } from "@/components/dashboard/MemberIcon";
import type { ApiTicketDetail, TicketSummary } from "@/lib/api";
import styles from "./TicketManagement.module.css";

export type TicketCategory =
  | "spg_registration"
  | "resource_request"
  | "compute_resource_request"
  | "learning_resource_request"
  | "support"
  | "idea_jar"
  | "report"
  | "feedback"
  | "misc";

export interface TicketCreatePayload {
  category: TicketCategory;
  title: string;
  description?: string;
  fields: Record<string, unknown>;
  spg_id?: string;
}

export type TicketItem = {
  id: string;
  category: TicketCategory;
  categoryLabel: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "open" | "in_progress" | "resolved" | "closed";
  createdAt: string;
  updatedAt: string;
  author: string;
  spg_id?: string;
  thread_url?: string | null;
  fields: Record<string, unknown>;
};

export type TicketTypeOption = {
  id: TicketCategory;
  title: string;
  subtitle: string;
  description: string;
  icon: IconName;
  iconClass: string;
  badgeClass: string;
  tabActiveClass: string;
};

export const ticketTypeOptions: TicketTypeOption[] = [
  {
    id: "spg_registration",
    title: "SPG Registration / Modification",
    subtitle: "Register team, track & milestones",
    description: "Submit a charter for a new Research, Product, or Kaggle cluster",
    icon: "rocket",
    iconClass: styles.iconSpg,
    badgeClass: styles.catSpg,
    tabActiveClass: styles.modalCatTabActiveSpg,
  },
  {
    id: "resource_request",
    title: "Resource Request",
    subtitle: "GPU, Compute, Cloud & Mentorship",
    description: "Request GPU clusters, cloud credits, or specialized hardware",
    icon: "lightning",
    iconClass: styles.iconResource,
    badgeClass: styles.catResource,
    tabActiveClass: styles.modalCatTabActiveResource,
  },
  {
    id: "support",
    title: "Support & Inquiries",
    subtitle: "Questions, discord & verification",
    description: "Assistance regarding club activities, events, tracks, or guidance",
    icon: "message",
    iconClass: styles.iconSupport,
    badgeClass: styles.catSupport,
    tabActiveClass: styles.modalCatTabActiveSupport,
  },
  {
    id: "idea_jar",
    title: "Idea Jar Proposal",
    subtitle: "Structured project ideas & roadmaps",
    description: "Submit project proposals with difficulty, prerequisites, roadmap and learning outcomes",
    icon: "ideas",
    iconClass: styles.iconIdea,
    badgeClass: styles.catIdea,
    tabActiveClass: styles.modalCatTabActiveIdea,
  },
  {
    id: "feedback",
    title: "Suggestions & Feedback",
    subtitle: "General suggestions & club feedback",
    description: "Propose club improvements, events, workshop topics, or general feedback",
    icon: "message",
    iconClass: styles.iconFeedback,
    badgeClass: styles.catFeedback,
    tabActiveClass: styles.modalCatTabActiveFeedback,
  },
  {
    id: "report",
    title: "Report Issue / Misconduct",
    subtitle: "Confidential dispute & conduct report",
    description: "Confidential report for server/club misconduct or disputes",
    icon: "shield",
    iconClass: styles.iconReport,
    badgeClass: styles.catReport,
    tabActiveClass: styles.modalCatTabActiveReport,
  },
];

export function formatTicketDate(value?: string | null): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
}

export function toTicketItem(summary: TicketSummary, detail?: ApiTicketDetail): TicketItem {
  const category = summary.category;
  return {
    id: summary.id,
    category,
    categoryLabel: ticketTypeOptions.find((option) => option.id === category)?.title ?? category.replaceAll("_", " "),
    title: summary.title,
    description: detail?.description || "No description provided.",
    priority: detail?.priority || summary.priority || "medium",
    status: summary.status,
    createdAt: formatTicketDate(summary.created_at),
    updatedAt: formatTicketDate(summary.updated_at),
    author: "You",
    spg_id: detail?.spg_id || summary.spg_id || undefined,
    thread_url: detail?.discord_meta?.thread_url || summary.thread_url,
    fields: detail?.fields || {},
  };
}
