"use client";

import { useEffect, useState } from "react";
import {
  isSafeHttpUrl,
  publicationsApi,
  type PublicMemberProfile,
} from "@/lib/publications";
import styles from "./AuthorProfileModal.module.css";

const profileCache = new Map<string, PublicMemberProfile>();

function normalizeSocialHref(platform: "github" | "linkedin" | "kaggle", raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isSafeHttpUrl(trimmed)) return trimmed;
  // Allow bare handles (without schemes or spaces) to map to canonical URLs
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
  const [profile, setProfile] = useState<PublicMemberProfile | null>(
    () => profileCache.get(uid) ?? null,
  );
  const [loading, setLoading] = useState(!profileCache.has(uid));
  const [error, setError] = useState("");
  const [copiedDiscord, setCopiedDiscord] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
      // Clipboard may be unavailable in insecure contexts
    }
  }

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={`${displayName} profile`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.modal}>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label="Close profile modal"
          onClick={onClose}
        >
          ✕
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
            <h2 className={styles.name}>{displayName}</h2>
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
                <h3 className={styles.sectionTitle}>Skills</h3>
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
              <h3 className={styles.sectionTitle}>Connections</h3>
              {githubHref || linkedinHref || kaggleHref || discordHandle ? (
                <div className={styles.connections}>
                  {githubHref && (
                    <a
                      href={githubHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      GitHub ↗
                    </a>
                  )}
                  {linkedinHref && (
                    <a
                      href={linkedinHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      LinkedIn ↗
                    </a>
                  )}
                  {kaggleHref && (
                    <a
                      href={kaggleHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.connectionLink}
                    >
                      Kaggle ↗
                    </a>
                  )}
                  {discordHandle && (
                    <button
                      type="button"
                      className={styles.connectionLink}
                      onClick={() => void copyDiscord()}
                      title="Click to copy Discord handle"
                    >
                      Discord: {discordHandle} {copiedDiscord ? "✓" : "⧉"}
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
    </div>
  );
}
