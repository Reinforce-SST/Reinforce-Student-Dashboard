"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type QuizDetail,
  type QuizQuestionPublic,
} from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import MemberIcon from "@/components/dashboard/MemberIcon";
import styles from "../Quizzes.module.css";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function QuizRunnerClient({ quizId }: { quizId: string }) {
  const { user, loading: authLoading } = useAuth();
  const [quiz, setQuiz] = useState<QuizDetail | null>(null);
  const [questions, setQuestions] = useState<QuizQuestionPublic[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const autoSubmittedRef = useRef(false);

  const loadQuiz = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const detail = await api.getQuiz(token, quizId, true);
      setQuiz(detail);
      setQuestions(detail.questions || []);
      setAnswers(detail.saved_answers || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quiz");
    } finally {
      setLoading(false);
    }
  }, [user, quizId]);

  useEffect(() => {
    if (!authLoading && user) {
      void loadQuiz();
    }
  }, [authLoading, user, loadQuiz]);

  const handleSubmit = useCallback(async () => {
    if (!user || submitting) return;
    setSubmitting(true);
    setError(null);
    setConfirmSubmit(false);
    try {
      const token = await user.getIdToken();
      const res = await api.submitQuiz(token, quizId, answers);
      setQuiz((prev) =>
        prev
          ? {
              ...prev,
              my_attempt: res.attempt,
              answers_revealed: res.answers_revealed,
              review: res.review ?? null,
              questions: [],
            }
          : prev
      );
      setQuestions([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit quiz");
    } finally {
      setSubmitting(false);
    }
  }, [user, submitting, quizId, answers]);

  // Countdown timer for timed quizzes
  useEffect(() => {
    const expiresAt = quiz?.my_attempt?.expires_at;
    if (!expiresAt || quiz?.my_attempt?.status !== "in_progress") {
      setRemainingMs(null);
      return;
    }
    const target = new Date(expiresAt).getTime();
    const tick = () => {
      const diff = target - Date.now();
      setRemainingMs(Math.max(0, diff));
      if (diff <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        void handleSubmit();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [quiz?.my_attempt?.expires_at, quiz?.my_attempt?.status, handleSubmit]);

  const handleStart = async () => {
    if (!user || starting) return;
    setStarting(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const started = await api.startQuiz(token, quizId);
      setQuestions(started.questions);
      setAnswers(started.saved_answers || {});
      setCurrentIndex(0);
      setQuiz((prev) => (prev ? { ...prev, my_attempt: started.attempt, questions: started.questions } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start quiz");
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className={styles.runnerShell}>
        <div className={styles.emptyState}>Loading quiz…</div>
      </div>
    );
  }

  if (!quiz) {
    return (
      <div className={styles.runnerShell}>
        <Link href="/dashboard/quizzes" className={styles.backLink}>
          <MemberIcon name="chevron-left" size={15} /> Back to Weekly Quizzes
        </Link>
        <div className={styles.errorBox}>{error || "Quiz not found."}</div>
      </div>
    );
  }

  const attempt = quiz.my_attempt;
  const isSubmitted = attempt?.status === "submitted";
  const isTaking = attempt?.status === "in_progress" && questions.length > 0;
  const answeredCount = Object.keys(answers).length;
  const activeQuestion = questions[currentIndex];

  return (
    <div className={styles.runnerShell}>
      <Link href="/dashboard/quizzes" className={styles.backLink}>
        <MemberIcon name="chevron-left" size={15} /> Back to Weekly Quizzes
      </Link>

      {error && <div className={styles.errorBox}>{error}</div>}

      {/* Header */}
      <div className={styles.runnerHeader}>
        <div>
          <h1 className={styles.heroTitle} style={{ fontSize: "1.3rem" }}>
            {quiz.title}
          </h1>
          <p className={styles.topicLine} style={{ fontSize: "0.92rem" }}>
            Topic: {quiz.topic}
          </p>
        </div>
        <div className={styles.badgeRow}>
          {remainingMs !== null && isTaking && (
            <span
              className={`${styles.timerPill} ${remainingMs < 60_000 ? styles.timerWarning : ""}`}
            >
              <MemberIcon name="clock" size={14} />
              {formatCountdown(remainingMs)}
            </span>
          )}
          {quiz.admin_only && (
            <span className={styles.upcomingBadge} style={{ color: "#f59e0b", borderColor: "rgba(245,158,11,0.45)" }}>
              Admin Only
            </span>
          )}
          {quiz.phase === "live" && !isSubmitted && (
            <span className={styles.liveBadge}>● Live</span>
          )}
          {quiz.phase === "upcoming" && (
            <span className={styles.upcomingBadge}>Upcoming</span>
          )}
          {quiz.phase === "ended" && (
            <span className={styles.endedBadge}>Closed</span>
          )}
        </div>
      </div>

      {/* State 1: Submitted — Score + Answer Review */}
      {isSubmitted && attempt && (
        <>
          <div className={styles.scoreBanner}>
            <div>
              <div style={{ fontSize: "0.82rem", color: "#9ca3af", textTransform: "uppercase", fontWeight: 700 }}>
                Your Score
              </div>
              <div className={styles.scoreBig}>
                {attempt.score} / {attempt.max_score}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className={styles.completedBadge} style={{ fontSize: "0.9rem", padding: "0.4rem 0.85rem" }}>
                <MemberIcon name="award" size={15} />
                +{attempt.points_awarded} Merit {attempt.points_awarded === 1 ? "Point" : "Points"} Awarded
              </div>
              <div style={{ fontSize: "0.8rem", color: "#9ca3af", marginTop: "0.35rem" }}>
                Synced to General merits & leaderboard
              </div>
            </div>
          </div>

          {quiz.answers_revealed && quiz.review ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              <h2 className={styles.sectionTitle} style={{ marginBottom: 0 }}>
                Answer Review
              </h2>
              {quiz.review.map((item, idx) => (
                <div key={item.id} className={styles.questionCard}>
                  <div className={styles.heroTop}>
                    <span className={styles.questionNumber}>Question {idx + 1}</span>
                    {item.is_correct ? (
                      <span className={styles.completedBadge}>Correct (+{quiz.points_per_question})</span>
                    ) : (
                      <span className={styles.endedBadge} style={{ color: "#f87171", borderColor: "rgba(239,68,68,0.4)" }}>
                        {item.selected_option_index === null || item.selected_option_index === undefined
                          ? "Unanswered"
                          : "Incorrect"}
                      </span>
                    )}
                  </div>
                  <p className={styles.questionPrompt}>{item.prompt}</p>
                  <div className={styles.optionsList}>
                    {item.options.map((opt, optIdx) => {
                      const isCorrectOpt = optIdx === item.correct_option_index;
                      const isChosenWrong =
                        optIdx === item.selected_option_index && !isCorrectOpt;
                      return (
                        <div
                          key={optIdx}
                          className={`${styles.optionBtn} ${
                            isCorrectOpt
                              ? styles.optionCorrect
                              : isChosenWrong
                              ? styles.optionWrong
                              : ""
                          }`}
                          style={{ cursor: "default" }}
                        >
                          <span className={styles.optionLetter}>{LETTERS[optIdx] || optIdx + 1}</span>
                          <span>{opt}</span>
                        </div>
                      );
                    })}
                  </div>
                  {item.explanation && (
                    <div className={styles.explanationBox}>
                      <strong>Explanation:</strong> {item.explanation}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.emptyState}>
              Detailed answers and explanations will unlock once this week&apos;s quiz closes.
            </div>
          )}
        </>
      )}

      {/* State 2: Active Quiz Runner */}
      {isTaking && activeQuestion && (
        <>
          <div className={styles.progressTrack}>
            <div
              className={styles.progressFill}
              style={{ width: `${Math.round((answeredCount / questions.length) * 100)}%` }}
            />
          </div>

          <div className={styles.pillNav}>
            {questions.map((q, idx) => {
              const isAnswered = answers[q.id] !== undefined;
              const isActive = idx === currentIndex;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  className={`${styles.qPill} ${isAnswered ? styles.qPillAnswered : ""} ${
                    isActive ? styles.qPillActive : ""
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className={styles.questionCard}>
            <span className={styles.questionNumber}>
              Question {currentIndex + 1} of {questions.length}
            </span>
            <p className={styles.questionPrompt}>{activeQuestion.prompt}</p>
            <div className={styles.optionsList}>
              {activeQuestion.options.map((opt, optIdx) => {
                const selected = answers[activeQuestion.id] === optIdx;
                return (
                  <button
                    key={optIdx}
                    type="button"
                    className={`${styles.optionBtn} ${selected ? styles.optionSelected : ""}`}
                    onClick={() =>
                      setAnswers((prev) => ({ ...prev, [activeQuestion.id]: optIdx }))
                    }
                  >
                    <span className={styles.optionLetter}>{LETTERS[optIdx] || optIdx + 1}</span>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.runnerFooter}>
            <div className={styles.actionsRow} style={{ marginTop: 0 }}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              >
                <MemberIcon name="chevron-left" size={15} /> Previous
              </button>
              {currentIndex < questions.length - 1 && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() =>
                    setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))
                  }
                >
                  Next <MemberIcon name="chevron-right" size={15} />
                </button>
              )}
            </div>

            {confirmSubmit ? (
              <div className={styles.actionsRow} style={{ marginTop: 0 }}>
                <span style={{ fontSize: "0.85rem", color: "#d1d5db" }}>
                  {answeredCount}/{questions.length} answered. Submit final answers?
                </span>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={submitting}
                  onClick={() => void handleSubmit()}
                >
                  {submitting ? "Submitting…" : "Confirm Submit"}
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={submitting}
                  onClick={() => setConfirmSubmit(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={submitting}
                onClick={() => setConfirmSubmit(true)}
              >
                Submit Quiz ({answeredCount}/{questions.length})
              </button>
            )}
          </div>
        </>
      )}

      {/* State 3: Pre-start Briefing */}
      {!isSubmitted && !isTaking && (
        <div className={styles.questionCard}>
          {quiz.description && <p className={styles.cardDesc}>{quiz.description}</p>}
          <div className={styles.metaRow}>
            <span className={styles.metaItem}>
              <MemberIcon name="sparkles" size={15} />
              {quiz.question_count} questions
            </span>
            <span className={styles.metaItem}>
              <MemberIcon name="award" size={15} />
              {quiz.points_per_question} merit point per correct answer (max {quiz.max_points} pts)
            </span>
            <span className={styles.metaItem}>
              <MemberIcon name="clock" size={15} />
              {quiz.time_limit_minutes
                ? `${quiz.time_limit_minutes} minutes once started`
                : "Untimed (complete anytime before close)"}
            </span>
          </div>
          <p className={styles.cardDesc}>
            You get <strong>one attempt</strong> per weekly quiz. Your answers are graded immediately on submit, and merit points are added to your profile automatically.
          </p>
          <div className={styles.actionsRow}>
            {quiz.phase === "live" ? (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={starting}
                onClick={() => void handleStart()}
              >
                {starting ? "Starting…" : "Start Quiz"}
                <MemberIcon name="arrow-right" size={15} />
              </button>
            ) : quiz.phase === "upcoming" ? (
              <span className={styles.upcomingBadge}>
                Opens {new Date(quiz.starts_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
              </span>
            ) : (
              <span className={styles.endedBadge}>This quiz has closed.</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
