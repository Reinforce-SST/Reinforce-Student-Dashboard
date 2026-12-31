"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon } from "./PlatformIcons";

export default function CodeBlock({
  language,
  rawCode,
  children,
}: {
  language?: string;
  rawCode: string;
  children: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  return (
    <div
      style={{
        margin: "1.5rem 0",
        borderRadius: 12,
        border: "1px solid #2E2718",
        background: "#0E0C08",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.45rem 0.85rem",
          borderBottom: "1px solid #221D13",
          background: "#16130D",
        }}
      >
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: "0.7rem",
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "#958C77",
          }}
        >
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.35rem",
            fontFamily: "var(--font-mono)",
            fontSize: "0.72rem",
            color: copied ? "#E5B731" : "#CBC3B2",
            padding: "0.18rem 0.5rem",
            borderRadius: 6,
            border: "1px solid #2E2718",
            background: "#1C1810",
          }}
        >
          {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre style={{ margin: 0, border: 0, borderRadius: 0, background: "transparent" }}>
        {children}
      </pre>
    </div>
  );
}
