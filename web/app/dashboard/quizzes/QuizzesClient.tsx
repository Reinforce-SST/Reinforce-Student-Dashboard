"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type QuizSummary } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import MemberIcon from "@/components/dashboard/MemberIcon";
import styles from "./Quizzes.module.css";

type FilterTab = "all" | "live" | "upcoming" | "ended";

function formatWindow(startIso: string, endIso: string): string {
  const fmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  try {
    return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))} IST`;
  } catch {
    return `${startIso} – ${endIso}`;
  }
}

export default function QuizzesClient() {
  const { user, loading: authLoading } = useAuth();
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [filter, setFilter] = useState<FilterTab>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const data = await api.listQuizzes(token, true);
      setQuizzes(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quizzes");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && user) {
      void load();
    }
  }, [authLoading, user, load]);

  const stats = useMemo(() => {
    const completed = quizzes.filter((q) => q.my_attempt?.status === "submitted");
    const totalPoints = completed.reduce(
      (sum, q) => sum + (q.my_attempt?.points_awarded || 0),
      0
    );
    const liveCount = quizzes.filter((q) => q.phase === "live").length;
    return { completedCount: completed.length, totalPoints, liveCount };
  }, [quizzes]);

  const liveQuizzes = quizzes.filter((q) => q.phase === "live");
  const upcomingQuizzes = quizzes.filter((q) => q.phase === "upcoming");
  const pastQuizzes = quizzes.filter((q) => q.phase === "ended");

  const showLive = filter === "all" || filter === "live";
  const showUpcoming = filter === "all" || filter === "upcoming";
  const showPast = filter === "all" || filter === "ended";

  return (
    <div className={styles.container}>
      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <h1 className={styles.heading}>Weekly Quizzes</h1>
          <p className={styles.subheading}>
            10 questions every week · 1 General merit point per correct answer · Open to all SST accounts
          </p>
        </div>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void load()}
          disabled={loading}
        >
          <MemberIcon name="refresh" size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Personal Stats Strip */}
      <div className={styles.statsStrip}>
        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Live This Week</div>
            <div className={`${styles.statValue} ${stats.liveCount > 0 ? styles.statValueBrand : ""}`}>
              {stats.liveCount}
            </div>
          </div>
          <div className={styles.statIconWrap}>
            <MemberIcon name="help-circle" size={18} />
          </div>
        </div>
        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Quizzes Completed</div>
            <div className={styles.statValue}>{stats.completedCount}</div>
          </div>
          <div className={styles.statIconWrap}>
            <MemberIcon name="check-circle" size={18} />
          </div>
        </div>
        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Quiz Merits Earned</div>
            <div className={`${styles.statValue} ${styles.statValueBrand}`}>
              +{stats.totalPoints}
            </div>
          </div>
          <div className={styles.statIconWrap}>
            <MemberIcon name="award" size={18} />
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className={styles.filterBar}>
        <div className={styles.filterTabs} role="tablist" aria-label="Filter quizzes">
          {(
            [
              ["all", `All (${quizzes.length})`],
              ["live", `Live (${liveQuizzes.length})`],
              ["upcoming", `Upcoming (${upcomingQuizzes.length})`],
              ["ended", `Past (${pastQuizzes.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`${styles.tabBtn} ${filter === key ? styles.tabActive : ""}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <div className={styles.emptyState}>
          <span>Loading weekly quizzes…</span>
        </div>
      ) : quizzes.length === 0 ? (
        <div className={styles.emptyState}>
          <MemberIcon name="help-circle" size={26} />
          <strong>No weekly quizzes scheduled yet</strong>
          <span>Check back soon — new quizzes drop every week with fresh topics and merit points.</span>
        </div>
      ) : (
        <>
          {/* Live Spotlight */}
          {showLive &&
            liveQuizzes.map((quiz) => {
              const submitted = quiz.my_attempt?.status === "submitted";
              const inProgress = quiz.my_attempt?.status === "in_progress";
              return (
                <section key={quiz.id} className={styles.heroCard}>
                  <div className={styles.heroLeft}>
                    <div className={`${styles.weekBox} ${styles.weekBoxLive}`}>
                      <span className={styles.weekLabel}>WK</span>
                      <span className={styles.weekNum}>
                        {String(quiz.week_number).padStart(2, "0")}
                      </span>
                    </div>
                    <div className={styles.heroBody}>
                      <div className={styles.badgeRow}>
                        <span className={styles.liveBadge}>
                          <span className={styles.pulseDot} />
                          Live Now
                        </span>
                        {quiz.admin_only && (
                          <span className={styles.adminBadge}>
                            <MemberIcon name="shield" size={11} />
                            Admin Only
                          </span>
                        )}
                        {submitted && (
                          <span className={styles.completedBadge}>
                            <MemberIcon name="check" size={12} />
                            Scored {quiz.my_attempt?.score}/{quiz.my_attempt?.max_score} · +
                            {quiz.my_attempt?.points_awarded} pts
                          </span>
                        )}
                        {inProgress && <span className={styles.upcomingBadge}>In Progress</span>}
                      </div>

                      <h2 className={styles.heroTitle}>{quiz.title}</h2>
                      <p className={styles.topicLine}>Topic of the Week: {quiz.topic}</p>
                      {quiz.description && <p className={styles.cardDesc}>{quiz.description}</p>}

                      <div className={styles.metaChips}>
                        <span className={styles.metaChip}>
                          <MemberIcon name="help-circle" size={13} />
                          {quiz.question_count} questions · up to {quiz.max_points} pts
                        </span>
                        <span className={styles.metaChip}>
                          <MemberIcon name="clock" size={13} />
                          {quiz.time_limit_minutes ? `${quiz.time_limit_minutes}m timer` : "Untimed"}
                        </span>
                        <span className={styles.metaChip}>
                          <MemberIcon name="calendar" size={13} />
                          {formatWindow(quiz.starts_at, quiz.ends_at)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={styles.heroRight}>
                    <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.primaryBtn}>
                      <span>
                        {submitted
                          ? "View Results"
                          : inProgress
                          ? "Resume Quiz"
                          : "Start Quiz"}
                      </span>
                      <MemberIcon name="arrow-right" size={15} />
                    </Link>
                    {quiz.event_id && (
                      <Link
                        href={`/dashboard/events/${quiz.event_id}`}
                        className={styles.ghostLink}
                      >
                        <span>View Club Event</span>
                        <MemberIcon name="external" size={12} />
                      </Link>
                    )}
                  </div>
                </section>
              );
            })}

          {/* Upcoming */}
          {showUpcoming && upcomingQuizzes.length > 0 && (
            <section>
              <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>Upcoming Quizzes</h2>
              </div>
              <div className={styles.grid}>
                {upcomingQuizzes.map((quiz) => (
                  <article key={quiz.id} className={styles.card}>
                    <div className={styles.cardTop}>
                      <div className={styles.weekBox}>
                        <span className={styles.weekLabel}>WK</span>
                        <span className={styles.weekNum}>
                          {String(quiz.week_number).padStart(2, "0")}
                        </span>
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className={styles.badgeRow}>
                          <span className={styles.upcomingBadge}>Upcoming</span>
                          {quiz.admin_only && (
                            <span className={styles.adminBadge}>Admin Only</span>
                          )}
                        </div>
                        <h3 className={styles.cardTitle}>{quiz.title}</h3>
                        <p className={styles.cardTopic}>{quiz.topic}</p>
                      </div>
                    </div>

                    <div className={styles.metaChips}>
                      <span className={styles.metaChip}>
                        {quiz.question_count} Qs · {quiz.max_points} pts
                      </span>
                      <span className={styles.metaChip}>
                        {quiz.time_limit_minutes ? `${quiz.time_limit_minutes}m timer` : "Untimed"}
                      </span>
                    </div>

                    <div className={styles.cardFooter}>
                      <span className={styles.cardDesc} style={{ fontSize: "0.76rem" }}>
                        {formatWindow(quiz.starts_at, quiz.ends_at)}
                      </span>
                      <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.secondaryBtn}>
                        Preview
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Past */}
          {showPast && pastQuizzes.length > 0 && (
            <section>
              <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>Past Quizzes</h2>
              </div>
              <div className={styles.grid}>
                {pastQuizzes.map((quiz) => {
                  const submitted = quiz.my_attempt?.status === "submitted";
                  const pct =
                    submitted && quiz.my_attempt?.max_score
                      ? Math.round(
                          ((quiz.my_attempt.score || 0) / quiz.my_attempt.max_score) * 100
                        )
                      : 0;
                  return (
                    <article key={quiz.id} className={styles.card}>
                      <div className={styles.cardTop}>
                        <div className={styles.weekBox}>
                          <span className={styles.weekLabel}>WK</span>
                          <span className={styles.weekNum}>
                            {String(quiz.week_number).padStart(2, "0")}
                          </span>
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className={styles.badgeRow}>
                            <span className={styles.endedBadge}>Closed</span>
                            {quiz.admin_only && (
                              <span className={styles.adminBadge}>Admin Only</span>
                            )}
                            {submitted && (
                              <span className={styles.completedBadge}>
                                {quiz.my_attempt?.score}/{quiz.my_attempt?.max_score} · +
                                {quiz.my_attempt?.points_awarded} pts
                              </span>
                            )}
                          </div>
                          <h3 className={styles.cardTitle}>{quiz.title}</h3>
                          <p className={styles.cardTopic}>{quiz.topic}</p>
                        </div>
                      </div>

                      {submitted && (
                        <div className={styles.scoreMiniTrack}>
                          <div
                            className={styles.scoreMiniFill}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}

                      <div className={styles.cardFooter}>
                        <span className={styles.cardDesc} style={{ fontSize: "0.76rem" }}>
                          {formatWindow(quiz.starts_at, quiz.ends_at)}
                        </span>
                        <Link
                          href={`/dashboard/quizzes/${quiz.id}`}
                          className={styles.secondaryBtn}
                        >
                          {submitted ? "Review" : "Summary"}
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
