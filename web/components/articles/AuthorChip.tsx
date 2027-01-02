"use client";

import { useState } from "react";
import { isSafeHttpUrl } from "@/lib/publications";
import AuthorProfileModal from "./AuthorProfileModal";

export default function AuthorChip({
  uid,
  name,
  avatar,
  isSst = true,
  className,
}: {
  uid?: string | null;
  name?: string | null;
  avatar?: string | null;
  isSst?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const label = name?.trim() || (isSst ? "Reinforce Member" : "Reader");
  const clickable = Boolean(uid && isSst);

  const inner = (
    <>
      {avatar && isSafeHttpUrl(avatar) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatar}
          alt=""
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            objectFit: "cover",
            border: "1px solid var(--line-2)",
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            display: "inline-grid",
            placeItems: "center",
            background: "var(--brand-wash)",
            color: "var(--brand)",
            fontSize: "0.72rem",
            fontWeight: 700,
          }}
        >
          {label.charAt(0).toUpperCase()}
        </span>
      )}
      <span>{label}</span>
    </>
  );

  if (!clickable) {
    return (
      <span
        className={className}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}
      >
        {inner}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        title={`View ${label}'s profile`}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.45rem",
          textDecoration: "underline",
          textDecorationColor: "transparent",
          textUnderlineOffset: "3px",
        }}
      >
        {inner}
      </button>
      {open && uid && (
        <AuthorProfileModal
          uid={uid}
          fallbackName={label}
          fallbackAvatar={avatar}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
