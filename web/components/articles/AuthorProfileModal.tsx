"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  isSafeHttpUrl,
  publicationsApi,
  type PublicMemberProfile,
} from "@/lib/publications";
import { CheckIcon, CloseIcon, CopyIcon, PlatformIcon } from "./PlatformIcons";
import styles from "./AuthorProfileModal.module.css";

const profileCache = new Map<string, PublicMemberProfile>();

function normalizeSocialHref(platform: "github" | "linkedin" | "kaggle", raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isSafeHttpUrl(trimmed)) return trimmed;
  if (/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    if (platform === "github") return `https://github.com/${trimmed}`;
    if (platform === "kaggle") return `https://www.kaggle.com/${trimmed}`;
    if (platform === "linkedin") return `https://www.linkedin.com/in/${trimmed}`;
  }
  return null;
}

export default function AuthorProfileModal({
  uid,
  fallbackName,
  fallbackAvatar,
  onClose,
}: {
  uid: string;
  fallbackName?: string | null;
  fallbackAvatar?: string | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [profile, setProfile] = useState<PublicMemberProfile | null>(
    () => profileCache.get(uid) ?? null,
  );
  const [loading, setLoading] = useState(!profileCache.has(uid));
  const [error, setError] = useState("");
  const [copiedDiscord, setCopiedDiscord] = useState(false);

  // Open as native modal <dialog> with Safari light-dismiss fallback
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }

    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };

    const needsLightDismissFallback = !("closedBy" in HTMLDialogElement.prototype);
    if (needsLightDismissFallback) {
      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      if (needsLightDismissFallback) {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      }
      if (dialog.open) dialog.close();
    };
  }, [onClose]);

  useEffect(() => {
    if (profileCache.has(uid)) {
      setProfile(profileCache.get(uid) ?? null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    publicationsApi
      .getPublicProfile(uid)
      .then((data) => {
        profileCache.set(uid, data);
        if (active) setProfile(data);
      })
      .catch(() => {
        if (active) setError("Public club profile details are unavailable for this user.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const displayName = profile?.full_name || fallbackName || "Reinforce Member";
  const avatar = profile?.avatar_url || fallbackAvatar;
  const socials = profile?.social_links;
  const githubHref = socials?.github ? normalizeSocialHref("github", socials.github) : null;
  const linkedinHref = socials?.linkedin ? normalizeSocialHref("linkedin", socials.linkedin) : null;
  const kaggleHref = socials?.kaggle ? normalizeSocialHref("kaggle", socials.kaggle) : null;
  const discordHandle = socials?.discord?.trim() || null;

  async function copyDiscord() {
    if (!discordHandle) return;
    try {
      await navigator.clipboard.writeText(discordHandle);
      setCopiedDiscord(true);
      setTimeout(() => setCopiedDiscord(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={styles.dialog}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className={styles.modal}>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label="Close profile modal"
          onClick={() => dialogRef.current?.close()}
        >
          <CloseIcon size={15} />
        </button>

        <div className={styles.header}>
          {avatar && isSafeHttpUrl(avatar) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt={displayName} className={styles.avatar} />
          ) : (
            <div className={styles.avatarFallback} aria-hidden="true">
              {displayName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className={styles.identity}>
            <h1 id={titleId} className={styles.name}>{displayName}</h1>
            <div className={styles.badges}>
              {profile?.role_label && <span className={styles.roleBadge}>{profile.role_label}</span>}
              {profile?.is_member && <span className={styles.memberBadge}>Reinforce Member</span>}
              {profile?.batch_year && <span className={styles.metaBadge}>Class of {profile.batch_year}</span>}
              {profile?.tier && <span className={styles.metaBadge}>{profile.tier}</span>}
            </div>
          </div>
        </div>

        {loading && <p className={styles.muted}>Loading profile…</p>}
        {!loading && error && <p className={styles.muted}>{error}</p>}

        {!loading && profile && (
          <>
            {profile.bio && <p className={styles.bio}>{profile.bio}</p>}

            {profile.skills.length > 0 && (
              <div className={styles.section}>
                <h2 className={styles.sectionTitle}>Skills</h2>
                <div className={styles.skills}>
                  {profile.skills.slice(0, 12).map((skill) => (
                    <span key={skill} className={styles.skillChip}>
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.section}>
              <h2 className={styles.sectionTitle}>Connections</h2>
              {githubHref || linkedinHref || kaggleHref || discordHandle ? (
                <div className={styles.connections}>
                  {githubHref && (
                    <a
                      href={githubHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      <PlatformIcon platform="github" size={15} />
                      <span>GitHub</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  )}
                  {linkedinHref && (
                    <a
                      href={linkedinHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      <PlatformIcon platform="linkedin" size={15} />
                      <span>LinkedIn</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  )}
                  {kaggleHref && (
                    <a
                      href={kaggleHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      <PlatformIcon platform="kaggle" size={15} />
                      <span>Kaggle</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  )}
                  {discordHandle && (
                    <button
                      type="button"
                      className={styles.connectionLink}
                      onClick={() => void copyDiscord()}
                      title="Click to copy Discord handle"
                    >
                      <PlatformIcon platform="discord" size={15} />
                      <span>{discordHandle}</span>
                      {copiedDiscord ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                    </button>
                  )}
                </div>
              ) : (
                <p className={styles.muted}>No public connections added yet.</p>
              )}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
