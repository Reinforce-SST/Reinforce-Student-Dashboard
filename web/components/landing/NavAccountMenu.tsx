"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signInWithPopup } from "firebase/auth";
import { getFirebaseAuth, googleProvider, isFirebaseConfigured } from "@/lib/firebase";
import { googleSignIn, isSstEmail } from "@/lib/auth-flow";
import { useAuth } from "@/lib/useAuth";
import { isSafeHttpUrl } from "@/lib/publications";
import styles from "./NavAccountMenu.module.css";

function GoogleGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.3 12 2.3 6.6 2.3 2.3 6.6 2.3 12S6.6 21.7 12 21.7c6.9 0 9.6-4.8 9.6-7.3 0-.5-.1-.9-.1-1.2H12Z"
      />
    </svg>
  );
}

export default function NavAccountMenu() {
  const { user, loading, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isSst = Boolean(user && isSstEmail(user.email));
  const displayName = user?.displayName?.trim() || user?.email?.split("@")[0] || "Account";
  const initial = displayName.charAt(0).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function handleGoogleSignIn() {
    if (!isFirebaseConfigured || busy) return;
    setBusy(true);
    setError("");
    const result = await googleSignIn(() =>
      signInWithPopup(getFirebaseAuth(), googleProvider()),
    );
    if (result.error) setError(result.error);
    setBusy(false);
  }

  async function handleSwitchAccount() {
    setOpen(false);
    setBusy(true);
    setError("");
    try {
      await signOut();
      const result = await googleSignIn(() =>
        signInWithPopup(getFirebaseAuth(), googleProvider()),
      );
      if (result.error) setError(result.error);
    } catch {
      setError("Could not switch accounts. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setOpen(false);
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <span className={styles.skeleton} aria-hidden="true" />;
  }

  if (!user) {
    return (
      <div className={styles.signedOutWrap}>
        <button
          type="button"
          className={styles.signInBtn}
          disabled={busy || !isFirebaseConfigured}
          onClick={() => void handleGoogleSignIn()}
          title="Sign in with any Google account"
        >
          <GoogleGlyph />
          <span>{busy ? "Signing in…" : "Sign in"}</span>
        </button>
        {error && (
          <span role="alert" className={styles.inlineError}>
            {error}
          </span>
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={styles.accountWrap}>
      <button
        type="button"
        className={styles.avatarBtn}
        aria-label={`Account menu for ${displayName}`}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        {user.photoURL && isSafeHttpUrl(user.photoURL) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.photoURL}
            alt={displayName}
            className={styles.avatarImg}
            referrerPolicy="no-referrer"
          />
        ) : (
          <span className={styles.avatarInitial} aria-hidden="true">
            {initial}
          </span>
        )}
      </button>

      {open && (
        <div className={styles.dropdown} role="menu">
          <div className={styles.dropdownHeader}>
            <div className={styles.headerNameRow}>
              <strong className={styles.userName}>{displayName}</strong>
              <span className={isSst ? styles.sstPill : styles.readerPill}>
                {isSst ? "SST" : "Reader"}
              </span>
            </div>
            {user.email && <p className={styles.userEmail}>{user.email}</p>}
          </div>

          <div className={styles.menuItems}>
            {isSst ? (
              <>
                <Link
                  href="/dashboard"
                  role="menuitem"
                  className={styles.menuLink}
                  onClick={() => setOpen(false)}
                >
                  Dashboard
                </Link>
                <Link
                  href="/write?kind=article"
                  role="menuitem"
                  className={styles.menuLink}
                  onClick={() => setOpen(false)}
                >
                  Write an Article
                </Link>
                <Link
                  href="/write?kind=research_paper"
                  role="menuitem"
                  className={styles.menuLink}
                  onClick={() => setOpen(false)}
                >
                  Submit Research
                </Link>
              </>
            ) : (
              <>
                <p className={styles.readerHint}>
                  Signed in with Google for liking &amp; commenting. Use an @sst.scaler.com account for the club dashboard.
                </p>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuLink}
                  disabled={busy}
                  onClick={() => void handleSwitchAccount()}
                >
                  Switch to SST account
                </button>
              </>
            )}

            <div className={styles.divider} />

            <button
              type="button"
              role="menuitem"
              className={styles.menuDanger}
              disabled={busy}
              onClick={() => void handleSignOut()}
            >
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
