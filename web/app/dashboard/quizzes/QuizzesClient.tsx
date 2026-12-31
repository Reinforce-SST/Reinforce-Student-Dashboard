"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type QuizSummary } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import MemberIcon from "@/components/dashboard/MemberIcon";
import styles from "./Quizzes.module.css";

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

  const liveQuizzes = quizzes.filter((q) => q.phase === "live");
  const upcomingQuizzes = quizzes.filter((q) => q.phase === "upcoming");
  const pastQuizzes = quizzes.filter((q) => q.phase === "ended");

  return (
    <div className={styles.container}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.heading}>Weekly Quizzes</h1>
          <p className={styles.subheading}>
            10 questions every week · 1 merit point per correct answer · Open to all SST students
          </p>
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={() => void load()} disabled={loading}>
          <MemberIcon name="refresh" size={15} />
          <span>Refresh</span>
        </button>
      </div>

      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <div className={styles.emptyState}>Loading weekly quizzes…</div>
      ) : quizzes.length === 0 ? (
        <div className={styles.emptyState}>
          No weekly quizzes have been scheduled yet. Check back soon!
        </div>
      ) : (
        <>
          {liveQuizzes.map((quiz) => {
            const submitted = quiz.my_attempt?.status === "submitted";
            const inProgress = quiz.my_attempt?.status === "in_progress";
            return (
              <section key={quiz.id} className={styles.heroCard}>
                <div className={styles.heroTop}>
                  <div className={styles.badgeRow}>
                    <span className={styles.liveBadge}>● Live Now</span>
                    {quiz.admin_only && (
                      <span className={styles.upcomingBadge} style={{ color: "#f59e0b", borderColor: "rgba(245,158,11,0.45)" }}>
                        Admin Only
                      </span>
                    )}
                    {submitted && (
                      <span className={styles.completedBadge}>
                        <MemberIcon name="check" size={13} />
                        Scored {quiz.my_attempt?.score}/{quiz.my_attempt?.max_score} · +{quiz.my_attempt?.points_awarded} pts
                      </span>
                    )}
                    {inProgress && <span className={styles.upcomingBadge}>In Progress</span>}
                  </div>
                  <span className={styles.metaItem}>
                    <MemberIcon name="calendar" size={14} />
                    {formatWindow(quiz.starts_at, quiz.ends_at)}
                  </span>
                </div>

                <div>
                  <h2 className={styles.heroTitle}>{quiz.title}</h2>
                  <p className={styles.topicLine}>Topic of the Week: {quiz.topic}</p>
                </div>

                {quiz.description && <p className={styles.cardDesc}>{quiz.description}</p>}

                <div className={styles.metaRow}>
                  <span className={styles.metaItem}>
                    <MemberIcon name="sparkles" size={14} />
                    {quiz.question_count} questions · up to {quiz.max_points} merit pts
                  </span>
                  <span className={styles.metaItem}>
                    <MemberIcon name="clock" size={14} />
                    {quiz.time_limit_minutes ? `${quiz.time_limit_minutes} min timer` : "Untimed"}
                  </span>
                </div>

                <div className={styles.actionsRow}>
                  <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.primaryBtn}>
                    {submitted ? "View Results & Review" : inProgress ? "Resume Quiz" : "Start Quiz"}
                    <MemberIcon name="arrow-right" size={15} />
                  </Link>
                  {quiz.event_id && (
                    <Link href={`/dashboard/events/${quiz.event_id}`} className={styles.secondaryBtn}>
                      View Event
                    </Link>
                  )}
                </div>
              </section>
            );
          })}

          {upcomingQuizzes.length > 0 && (
            <section>
              <h2 className={styles.sectionTitle}>Upcoming</h2>
              <div className={styles.grid}>
                {upcomingQuizzes.map((quiz) => (
                  <article key={quiz.id} className={styles.card}>
                    <div className={styles.badgeRow}>
                      <span className={styles.upcomingBadge}>Upcoming</span>
                    </div>
                    <h3 className={styles.cardTitle}>{quiz.title}</h3>
                    <p className={styles.cardTopic}>{quiz.topic}</p>
                    <p className={styles.cardDesc}>
                      {quiz.question_count} questions · {quiz.points_per_question} pt each
                      {quiz.time_limit_minutes ? ` · ${quiz.time_limit_minutes} min timer` : " · Untimed"}
                    </p>
                    <div className={styles.metaItem} style={{ fontSize: "0.82rem", color: "#9ca3af" }}>
                      <MemberIcon name="calendar" size={14} />
                      <span>{formatWindow(quiz.starts_at, quiz.ends_at)}</span>
                    </div>
                    <div className={styles.actionsRow}>
                      <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.secondaryBtn}>
                        Preview Details
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {pastQuizzes.length > 0 && (
            <section>
              <h2 className={styles.sectionTitle}>Past Quizzes</h2>
              <div className={styles.grid}>
                {pastQuizzes.map((quiz) => {
                  const submitted = quiz.my_attempt?.status === "submitted";
                  return (
                    <article key={quiz.id} className={styles.card}>
                      <div className={styles.badgeRow}>
                        <span className={styles.endedBadge}>Closed</span>
                        {submitted && (
                          <span className={styles.completedBadge}>
                            {quiz.my_attempt?.score}/{quiz.my_attempt?.max_score} · +{quiz.my_attempt?.points_awarded} pts
                          </span>
                        )}
                      </div>
                      <h3 className={styles.cardTitle}>{quiz.title}</h3>
                      <p className={styles.cardTopic}>{quiz.topic}</p>
                      <div className={styles.metaItem} style={{ fontSize: "0.82rem", color: "#9ca3af" }}>
                        <MemberIcon name="calendar" size={14} />
                        <span>{formatWindow(quiz.starts_at, quiz.ends_at)}</span>
                      </div>
                      <div className={styles.actionsRow}>
                        <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.secondaryBtn}>
                          {submitted ? "Review Answers" : "View Summary"}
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
