"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon, ShareIcon } from "./PlatformIcons";
import styles from "./Publications.module.css";

export default function ShareAndCiteBar({
  title,
  slug,
  kind,
  publishedAt,
  authors,
  venue,
  paperUrl,
}: {
  title: string;
  slug: string;
  kind: "article" | "research_paper";
  publishedAt?: string | null;
  authors?: string[];
  venue?: string | null;
  paperUrl?: string | null;
}) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedBibtex, setCopiedBibtex] = useState(false);

  async function copyLink() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  }

  async function copyBibtex() {
    const year = publishedAt ? new Date(publishedAt).getFullYear() : new Date().getFullYear();
    const firstAuthor = (authors?.[0] ?? "reinforce").split(/\s+/).pop()?.toLowerCase().replace(/[^a-z]/g, "") || "reinforce";
    const key = `${firstAuthor}${year}${slug.split("-")[0] || "paper"}`;
    const authorStr = (authors?.length ? authors : ["Reinforce Club SST"]).join(" and ");
    const bib = [
      `@article{${key},`,
      `  title   = {${title}},`,
      `  author  = {${authorStr}},`,
      venue ? `  journal = {${venue}},` : null,
      `  year    = {${year}},`,
      paperUrl ? `  url     = {${paperUrl}},` : null,
      `}`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(bib);
      setCopiedBibtex(true);
      setTimeout(() => setCopiedBibtex(false), 1800);
    } catch {
      // ignore
    }
  }

  return (
    <div className={styles.shareActions}>
      <button type="button" className={styles.utilityBtn} onClick={() => void copyLink()}>
        {copiedLink ? <CheckIcon size={14} /> : <ShareIcon size={14} />}
        <span>{copiedLink ? "Link copied" : "Share"}</span>
      </button>
      {kind === "research_paper" && (
        <button type="button" className={styles.utilityBtn} onClick={() => void copyBibtex()}>
          {copiedBibtex ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          <span>{copiedBibtex ? "BibTeX copied" : "Cite (BibTeX)"}</span>
        </button>
      )}
    </div>
  );
}
