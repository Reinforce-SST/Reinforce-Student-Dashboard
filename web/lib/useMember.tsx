"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { api, type StudentProfile, type ProfileUpdate } from "./api";
import { isSstEmail } from "./auth-flow";
import { useAuth } from "./useAuth";
import { appCache } from "./cache";
import MemberLoading from "@/components/dashboard/MemberLoading";
import styles from "@/components/dashboard/MemberContent.module.css";

type MemberState = {
  token: string;
  profile: StudentProfile;
  save: (update: ProfileUpdate) => Promise<void>;
  signOut: () => Promise<void>;
};
const MemberContext = createContext<MemberState | null>(null);

const PROFILE_SNAPSHOT_PREFIX = "reinforce:member:me:v1:";

function readProfileSnapshot(identity: string): StudentProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${PROFILE_SNAPSHOT_PREFIX}${identity}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { profile?: StudentProfile; savedAt?: number };
    if (!parsed?.profile || !parsed.savedAt || Date.now() - parsed.savedAt > 15 * 60 * 1000) {
      return null;
    }
    return parsed.profile;
  } catch {
    return null;
  }
}

function writeProfileSnapshot(identity: string, profile: StudentProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `${PROFILE_SNAPSHOT_PREFIX}${identity}`,
      JSON.stringify({ profile, savedAt: Date.now() })
    );
  } catch {
    // Storage quota or privacy mode is non-fatal.
  }
}

export function MemberProvider({ children }: { children: ReactNode }) {
  const { token, user, signOut } = useAuth();
  const identity = user?.uid;
  const nonSstReader = Boolean(user && !isSstEmail(user.email));
  const [state, setState] = useState<{ identity: string; profile?: StudentProfile; error?: string } | null>(() => {
    if (!token || !identity || nonSstReader) return null;
    const cached = appCache.get<StudentProfile>(`member:me:${identity}`)?.data ?? readProfileSnapshot(identity);
    return cached ? { identity, profile: cached } : null;
  });
  const [attempt, setAttempt] = useState(0);
  const [signOutError, setSignOutError] = useState("");

  useEffect(() => {
    if (!token || !identity || nonSstReader) return;
    let active = true;
    const cacheKey = `member:me:${identity}`;
    const snap = appCache.get<StudentProfile>(cacheKey)?.data ?? readProfileSnapshot(identity);
    if (snap) {
      setState((current) => (current?.identity === identity && current.profile ? current : { identity, profile: snap }));
    }

    appCache
      .fetch(cacheKey, () => api.me(token), {
        ttl: 5 * 60 * 1000,
        tags: ["profile"],
        userScope: identity,
        force: attempt > 0,
      })
      .then((profile) => {
        writeProfileSnapshot(identity, profile);
        if (active) setState({ identity, profile });
      })
      .catch(() => {
        if (active) {
          setState((current) => ({
            ...(current?.identity === identity ? current : {}),
            identity,
            error: "Your profile could not be refreshed. Please try again.",
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [token, identity, nonSstReader, attempt]);

  const save = useCallback(
    async (update: ProfileUpdate) => {
      if (!token || !identity) return;
      const result = await api.updateProfile(token, update);
      appCache.invalidateTags(["profile", "users", "leaderboard"]);
      appCache.set(`member:me:${identity}`, result, { tags: ["profile"], userScope: identity });
      writeProfileSnapshot(identity, result);
      setState(current => current?.identity === identity ? { identity, profile: result } : current);
    },
    [token, identity]
  );

  const activeProfile = state && state.identity === identity ? state.profile : undefined;
  const contextValue = useMemo<MemberState | null>(() => {
    if (!token || !activeProfile) return null;
    return {
      token,
      profile: activeProfile,
      signOut,
      save,
    };
  }, [token, activeProfile, signOut, save]);

  if (nonSstReader) {
    return (
      <main className={`${styles.page} ${styles.recovery}`}>
        <section className={styles.card}>
          <h1 className={styles.title}>SST account required</h1>
          <p className={styles.muted}>
            You are signed in as {user?.email} for reading, liking, and commenting. The Reinforce
            member dashboard requires an @sst.scaler.com or @scaler.com account.
          </p>
          <div className={styles.actions}>
            <button
              className={styles.button}
              onClick={async () => {
                try {
                  await signOut();
                } catch {
                  setSignOutError("Could not sign out. Please try again.");
                }
              }}
            >
              Sign out &amp; switch account
            </button>
            <Link className={`${styles.button} ${styles.secondary}`} href="/articles">
              Back to Articles
            </Link>
          </div>
          {signOutError && <p role="alert">{signOutError}</p>}
        </section>
      </main>
    );
  }

  if (!token || !identity || state?.identity !== identity) return <MemberLoading message="Opening your dashboard…" />;
  if (!state.profile || !contextValue) return <main className={`${styles.page} ${styles.recovery}`}><section className={styles.card}>
    <h1 className={styles.title}>Your profile is unavailable</h1>
    <p role="alert" className={styles.muted}>{state.error}</p>
    <p className={styles.muted}>Try again, or sign out to use another college account.</p>
    <div className={styles.actions}>
      <button className={styles.button} onClick={() => { setState(null); setAttempt(value => value + 1); }}>Retry</button>
      <button className={`${styles.button} ${styles.secondary}`} onClick={async () => { try { await signOut(); } catch { setSignOutError("Could not sign out. Please try again."); } }}>Sign out</button>
      <Link className={`${styles.button} ${styles.secondary}`} href="/">Reinforce home</Link>
    </div>
    {signOutError && <p role="alert">{signOutError}</p>}
  </section></main>;
  return <MemberContext.Provider value={contextValue}>{state.error && <div role="alert"><p>{state.error}</p><button onClick={() => setAttempt(value => value + 1)}>Retry profile refresh</button></div>}{children}</MemberContext.Provider>;
}

export function useMember() {
  const value = useContext(MemberContext);
  if (!value) throw new Error("MemberProvider is required");
  return value;
}
