"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isSstEmail } from "@/lib/auth-flow";
import { useAuth } from "@/lib/useAuth";
import MemberLoading from "./MemberLoading";
import styles from "./DashboardShell.module.css";

/**
 * Gate for every route rendered inside the dashboard shell.
 *
 * Fails closed:
 * - Unauthenticated / degraded / unconfigured sessions redirect to /auth.
 * - Signed-in non-SST Google reader sessions are blocked BEFORE MemberProvider
 *   mounts so no club API calls or member routes ever render for them.
 */
export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  const signedIn = Boolean(user);
  const sstAllowed = Boolean(user && isSstEmail(user.email));

  useEffect(() => {
    if (!loading && !signedIn) {
      router.replace("/auth");
    }
  }, [loading, signedIn, router]);

  if (loading) {
    return <MemberLoading message="Checking your session…" />;
  }

  if (!signedIn) {
    return (
      <div className={styles.authGate}>
        <p>
          You need to be signed in to view this. Taking you to{" "}
          <a href="/auth">sign in</a>.
        </p>
      </div>
    );
  }

  if (!sstAllowed) {
    return (
      <div className={styles.authGate}>
        <div style={{ maxWidth: 440, textAlign: "center", display: "grid", gap: "0.9rem" }}>
          <h1 style={{ fontSize: "1.4rem", fontWeight: 700, color: "#FFFFFF" }}>
            SST Account Required
          </h1>
          <p style={{ color: "#B5B5B0", lineHeight: 1.6 }}>
            You&rsquo;re signed in as <strong>{user?.email}</strong> for liking and commenting.
            The Reinforce club dashboard requires an <strong>@sst.scaler.com</strong> or{" "}
            <strong>@scaler.com</strong> account.
          </p>
          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true);
                try {
                  await signOut();
                  router.replace("/auth");
                } finally {
                  setSigningOut(false);
                }
              }}
              style={{
                padding: "0.6rem 1.1rem",
                borderRadius: 8,
                background: "#E5B731",
                color: "#0B0A07",
                fontWeight: 700,
              }}
            >
              {signingOut ? "Signing out…" : "Switch to SST Account"}
            </button>
            <Link
              href="/"
              style={{
                padding: "0.6rem 1.1rem",
                borderRadius: 8,
                border: "1px solid #31343A",
                color: "#FFFFFF",
                fontWeight: 600,
              }}
            >
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
