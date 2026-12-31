import React from "react";
import type { ArticleKind } from "@/lib/publications";

export type PlatformId =
  | "arxiv"
  | "openreview"
  | "medium"
  | "substack"
  | "devto"
  | "github"
  | "huggingface"
  | "colab"
  | "kaggle"
  | "youtube"
  | "linkedin"
  | "discord"
  | "pdf"
  | "web";

export const LINK_PRESETS: Record<ArticleKind, { label: string; placeholder: string }[]> = {
  article: [
    { label: "Medium", placeholder: "https://medium.com/@handle/post" },
    { label: "GitHub", placeholder: "https://github.com/Reinforce-SST/repo" },
    { label: "Google Colab", placeholder: "https://colab.research.google.com/drive/..." },
    { label: "Kaggle", placeholder: "https://www.kaggle.com/code/..." },
    { label: "Substack", placeholder: "https://yourname.substack.com/p/..." },
    { label: "Live Demo", placeholder: "https://huggingface.co/spaces/..." },
  ],
  research_paper: [
    { label: "arXiv", placeholder: "https://arxiv.org/abs/..." },
    { label: "GitHub Code", placeholder: "https://github.com/Reinforce-SST/..." },
    { label: "Hugging Face", placeholder: "https://huggingface.co/..." },
    { label: "OpenReview", placeholder: "https://openreview.net/forum?id=..." },
    { label: "PDF", placeholder: "https://arxiv.org/pdf/....pdf" },
    { label: "Slides / Talk", placeholder: "https://youtu.be/..." },
  ],
};

export function detectPlatform(url: string, label?: string): PlatformId {
  const lowerUrl = (url || "").toLowerCase();
  const lowerLabel = (label || "").toLowerCase();
  if (lowerUrl.includes("arxiv.org") || lowerLabel.includes("arxiv")) return "arxiv";
  if (lowerUrl.includes("openreview.net") || lowerLabel.includes("openreview")) return "openreview";
  if (lowerUrl.includes("medium.com") || lowerLabel.includes("medium")) return "medium";
  if (lowerUrl.includes("substack.com") || lowerLabel.includes("substack")) return "substack";
  if (lowerUrl.includes("dev.to") || lowerLabel.includes("dev.to")) return "devto";
  if (lowerUrl.includes("github.com") || lowerLabel.includes("github")) return "github";
  if (lowerUrl.includes("huggingface.co") || lowerLabel.includes("hugging")) return "huggingface";
  if (lowerUrl.includes("colab.research.google.com") || lowerLabel.includes("colab")) return "colab";
  if (lowerUrl.includes("kaggle.com") || lowerLabel.includes("kaggle")) return "kaggle";
  if (lowerUrl.includes("youtube.com") || lowerUrl.includes("youtu.be") || lowerLabel.includes("youtube")) return "youtube";
  if (lowerUrl.includes("linkedin.com") || lowerLabel.includes("linkedin")) return "linkedin";
  if (lowerUrl.includes("discord.") || lowerLabel.includes("discord")) return "discord";
  if (lowerUrl.endsWith(".pdf") || lowerLabel === "pdf") return "pdf";
  return "web";
}

type IconProps = { size?: number; className?: string };

export function PlatformIcon({ platform, size = 15, className }: IconProps & { platform: PlatformId }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true as const,
  };

  switch (platform) {
    case "github":
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.19-3.37-1.19-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.95 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.03a9.56 9.56 0 0 1 5 0c1.91-1.3 2.75-1.03 2.75-1.03.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
        </svg>
      );
    case "discord":
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M19.27 5.33A16.7 16.7 0 0 0 15.16 4c-.18.32-.39.75-.53 1.09a15.4 15.4 0 0 0-5.26 0C9.23 4.75 9.02 4.32 8.84 4a16.7 16.7 0 0 0-4.11 1.33C2.14 9.21 1.44 13 1.79 16.74a16.9 16.9 0 0 0 5.04 2.56c.41-.56.77-1.15 1.08-1.78a11 11 0 0 1-1.7-.82l.42-.33a12 12 0 0 0 10.74 0l.42.33a11 11 0 0 1-1.7.82c.31.63.67 1.22 1.08 1.78a16.9 16.9 0 0 0 5.04-2.56c.41-4.33-.7-8.08-2.94-11.41ZM8.52 14.43c-.98 0-1.79-.91-1.79-2.02s.79-2.03 1.79-2.03c1.01 0 1.81.92 1.79 2.03 0 1.11-.79 2.02-1.79 2.02Zm6.96 0c-.98 0-1.79-.91-1.79-2.02s.79-2.03 1.79-2.03c1.01 0 1.81.92 1.79 2.03 0 1.11-.78 2.02-1.79 2.02Z" />
        </svg>
      );
    case "medium":
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <ellipse cx="6.5" cy="12" rx="4.5" ry="5.2" />
          <ellipse cx="14.5" cy="12" rx="2.4" ry="4.8" />
          <ellipse cx="19.5" cy="12" rx="1.1" ry="4.2" />
        </svg>
      );
    case "arxiv":
    case "openreview":
    case "pdf":
      return (
        <svg {...common}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...common}>
          <rect x="2.5" y="5.5" width="19" height="13" rx="3" />
          <polygon points="10 9.2 15.5 12 10 14.8 10 9.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "colab":
    case "kaggle":
    case "huggingface":
      return (
        <svg {...common}>
          <path d="M8 7l-5 5 5 5" />
          <path d="M16 7l5 5-5 5" />
          <path d="M14 4l-4 16" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
          <polyline points="15 3 21 3 21 9" />
          <line x1="10" y1="14" x2="21" y2="3" />
        </svg>
      );
  }
}

export function HeartIcon({ filled, size = 16, className }: IconProps & { filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </svg>
  );
}

export function CommentIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export function EyeIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function ShareIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  );
}

export function CopyIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function CheckIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function CloseIcon({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function SearchIcon({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}
