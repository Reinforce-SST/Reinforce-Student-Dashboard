"use client";

import { useEffect, useMemo, useState } from "react";
import { api, type MemberTier } from "@/lib/api";
import MemberIcon from "@/components/dashboard/MemberIcon";
import styles from "./BulkEditMembersModal.module.css";

interface BulkEditMembersModalProps {
  token: string;
  open: boolean;
  onClose: () => void;
  onApplied: (message: string) => void;
}

type TriBool = "unchanged" | "true" | "false";
type TriTier = "unchanged" | MemberTier;

const MAX_EMAILS = 500;

function parseEmailList(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const email = part.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    result.push(email);
  }
  return result;
}

export default function BulkEditMembersModal({
  token,
  open,
  onClose,
  onApplied,
}: BulkEditMembersModalProps) {
  const [rawEmails, setRawEmails] = useState("");
  const [tier, setTier] = useState<TriTier>("unchanged");
  const [isMember, setIsMember] = useState<TriBool>("unchanged");
  const [isAdmin, setIsAdmin] = useState<TriBool>("unchanged");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    updated_count: number;
    updated_emails: string[];
    not_found_emails: string[];
    skipped: Array<{ email: string; reason: string }>;
  } | null>(null);

  const parsedEmails = useMemo(() => parseEmailList(rawEmails), [rawEmails]);
  const hasChanges = tier !== "unchanged" || isMember !== "unchanged" || isAdmin !== "unchanged";
  const tooManyEmails = parsedEmails.length > MAX_EMAILS;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (parsedEmails.length === 0 || tooManyEmails || !hasChanges || busy) return;

    setBusy(true);
    setError("");
    setResult(null);

    try {
      const payload: {
        emails: string[];
        tier?: MemberTier;
        is_member?: boolean;
        is_admin?: boolean;
      } = {
        emails: parsedEmails,
      };
      if (tier !== "unchanged") payload.tier = tier;
      if (isMember !== "unchanged") payload.is_member = isMember === "true";
      if (isAdmin !== "unchanged") payload.is_admin = isAdmin === "true";

      const res = await api.adminBulkUpdateUserStatus(token, payload);
      setResult(res);
      if (res.updated_count > 0) {
        onApplied(
          `Bulk updated ${res.updated_count} member${res.updated_count === 1 ? "" : "s"}.${
            isAdmin !== "unchanged"
              ? " Admin privileges update after affected users sign in again."
              : ""
          }`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply bulk changes.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-edit-members-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h3 id="bulk-edit-members-title" className={styles.title}>
            <MemberIcon name="users" size={18} />
            Bulk Edit Members
          </h3>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            disabled={busy}
            aria-label="Close bulk edit dialog"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className={styles.body}>
            <p className={styles.subtitle}>
              Paste student emails (separated by newlines, commas, or spaces) and choose which
              attributes to update. Fields left as <strong>No change</strong> will stay as they are.
            </p>

            <div className={styles.fieldGroup}>
              <div className={styles.labelRow}>
                <label className={styles.label} htmlFor="bulk-edit-emails">
                  Member Emails
                </label>
                <span
                  className={`${styles.countPill} ${tooManyEmails ? styles.countPillError : ""}`}
                >
                  {parsedEmails.length} unique email{parsedEmails.length === 1 ? "" : "s"}
                  {tooManyEmails ? ` (max ${MAX_EMAILS})` : ""}
                </span>
              </div>
              <textarea
                id="bulk-edit-emails"
                className={styles.textarea}
                value={rawEmails}
                onChange={(e) => {
                  setRawEmails(e.target.value);
                  setError("");
                }}
                placeholder={"student1@sst.scaler.com\nstudent2@sst.scaler.com, student3@sst.scaler.com"}
                disabled={busy}
              />
            </div>

            <div className={styles.controlsGrid}>
              <div className={styles.selectField}>
                <label className={styles.label} htmlFor="bulk-edit-tier">
                  Club Tier
                </label>
                <select
                  id="bulk-edit-tier"
                  className={styles.select}
                  value={tier}
                  onChange={(e) => setTier(e.target.value as TriTier)}
                  disabled={busy}
                >
                  <option value="unchanged">No change</option>
                  <option value="beginner">General Tier</option>
                  <option value="advanced">Advanced Tier</option>
                </select>
              </div>

              <div className={styles.selectField}>
                <label className={styles.label} htmlFor="bulk-edit-member">
                  Club Membership
                </label>
                <select
                  id="bulk-edit-member"
                  className={styles.select}
                  value={isMember}
                  onChange={(e) => setIsMember(e.target.value as TriBool)}
                  disabled={busy}
                >
                  <option value="unchanged">No change</option>
                  <option value="true">Set Member (Yes)</option>
                  <option value="false">Set Non-Member (No)</option>
                </select>
              </div>

              <div className={styles.selectField}>
                <label className={styles.label} htmlFor="bulk-edit-admin">
                  Admin Access
                </label>
                <select
                  id="bulk-edit-admin"
                  className={styles.select}
                  value={isAdmin}
                  onChange={(e) => setIsAdmin(e.target.value as TriBool)}
                  disabled={busy}
                >
                  <option value="unchanged">No change</option>
                  <option value="true">Grant Admin (Yes)</option>
                  <option value="false">Revoke Admin (No)</option>
                </select>
              </div>
            </div>

            {isAdmin !== "unchanged" && (
              <p className={styles.warningNote}>
                Admin access changes update Firebase custom claims and take effect after affected
                members sign out and back in.
              </p>
            )}

            {error && (
              <p role="alert" className={styles.errorBox}>
                {error}
              </p>
            )}

            {result && (
              <div className={styles.resultBox} role="status">
                <p className={styles.resultSuccess}>
                  Updated {result.updated_count} of {parsedEmails.length} email
                  {parsedEmails.length === 1 ? "" : "s"}.
                </p>

                {result.not_found_emails.length > 0 && (
                  <div>
                    <p className={styles.resultSectionTitle}>
                      Not found ({result.not_found_emails.length}):
                    </p>
                    <ul className={styles.resultList}>
                      {result.not_found_emails.map((email) => (
                        <li key={email}>{email}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.skipped.length > 0 && (
                  <div>
                    <p className={styles.resultSectionTitle}>
                      Skipped ({result.skipped.length}):
                    </p>
                    <ul className={styles.resultList}>
                      {result.skipped.map((item) => (
                        <li key={item.email}>
                          {item.email} — {item.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className={styles.footer}>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={onClose}
              disabled={busy}
            >
              {result ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              className={styles.applyBtn}
              disabled={busy || parsedEmails.length === 0 || tooManyEmails || !hasChanges}
            >
              {busy
                ? "Applying…"
                : `Apply to ${parsedEmails.length} Email${parsedEmails.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

