"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type QuizDetail, type QuizQuestionPublic } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import MemberIcon from "@/components/dashboard/MemberIcon";
import styles from "../Quizzes.module.css";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

function progressStorageKey(uid: string, quizId: string): string {
  return `quiz_progress:${uid}:${quizId}`;
}

function readLocalProgress(uid: string, quizId: string): Record<string, number> {
  try {
    const raw = window.sessionStorage.getItem(progressStorageKey(uid, quizId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeLocalProgress(uid: string, quizId: string, answers: Record<string, number>) {
  try {
    window.sessionStorage.setItem(progressStorageKey(uid, quizId), JSON.stringify(answers));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

function clearLocalProgress(uid: string, quizId: string) {
  try {
    window.sessionStorage.removeItem(progressStorageKey(uid, quizId));
  } catch {
    // Ignore
  }
}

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
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const autoSubmittedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  const persistProgress = useCallback(
    async (nextAnswers: Record<string, number>) => {
      if (!user) return;
      setSaveState("saving");
      try {
        const token = await user.getIdToken();
        await api.saveQuizProgress(token, quizId, nextAnswers);
        setSaveState("saved");
      } catch {
        setSaveState("idle");
      }
    },
    [user, quizId]
  );

  const selectAnswer = useCallback(
    (questionId: string, optionIdx: number) => {
      setAnswers((prev) => {
        const next = { ...prev, [questionId]: optionIdx };
        if (user?.uid) {
          writeLocalProgress(user.uid, quizId, next);
        }
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
        }
        setSaveState("saving");
        saveTimerRef.current = window.setTimeout(() => {
          void persistProgress(next);
        }, 350);
        return next;
      });
    },
    [user?.uid, quizId, persistProgress]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const loadQuiz = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const detail = await api.getQuiz(token, quizId, true);
      setQuiz(detail);
      const qs = detail.questions || [];
      setQuestions(qs);
      if (detail.my_attempt?.status === "in_progress") {
        const local = readLocalProgress(user.uid, quizId);
        const merged = { ...local, ...(detail.saved_answers || {}) };
        setAnswers(merged);
        // Jump to first unanswered question on resume
        const firstUnanswered = qs.findIndex((q) => merged[q.id] === undefined);
        if (firstUnanswered >= 0) setCurrentIndex(firstUnanswered);
        // Sync any locally cached answers that hadn't reached the server yet
        if (Object.keys(merged).length > Object.keys(detail.saved_answers || {}).length) {
          void persistProgress(merged);
        }
      } else {
        clearLocalProgress(user.uid, quizId);
        setAnswers(detail.saved_answers || {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quiz");
    } finally {
      setLoading(false);
    }
  }, [user, quizId, persistProgress]);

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
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      const token = await user.getIdToken();
      const res = await api.submitQuiz(token, quizId, answers);
      clearLocalProgress(user.uid, quizId);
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

  // Keyboard shortcuts while actively taking the quiz
  const isTaking =
    quiz?.my_attempt?.status === "in_progress" && questions.length > 0;
  const activeQuestion = questions[currentIndex];

  useEffect(() => {
    if (!isTaking || !activeQuestion || confirmSubmit) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "arrowright") {
        setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
      } else if (key === "arrowleft") {
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else {
        const numIdx = Number(key) - 1;
        const letterIdx = LETTERS.findIndex((l) => l.toLowerCase() === key);
        const chosen =
          Number.isInteger(numIdx) && numIdx >= 0 && numIdx < activeQuestion.options.length
            ? numIdx
            : letterIdx >= 0 && letterIdx < activeQuestion.options.length
            ? letterIdx
            : -1;
        if (chosen >= 0) {
          selectAnswer(activeQuestion.id, chosen);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isTaking, activeQuestion, confirmSubmit, questions.length, selectAnswer]);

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
      setQuiz((prev) =>
        prev ? { ...prev, my_attempt: started.attempt, questions: started.questions } : prev
      );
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
  const answeredCount = Object.keys(answers).length;
  const skippedCount = Math.max(0, questions.length - answeredCount);
  const accuracyPct =
    isSubmitted && attempt && attempt.max_score > 0
      ? Math.round(((attempt.score || 0) / attempt.max_score) * 100)
      : 0;

  return (
    <div className={styles.runnerShell}>
      <div className={styles.topNavRow}>
        <Link href="/dashboard/quizzes" className={styles.backLink}>
          <MemberIcon name="chevron-left" size={15} /> Back to Weekly Quizzes
        </Link>
        {quiz.event_id && (
          <Link href={`/dashboard/events/${quiz.event_id}`} className={styles.ghostLink}>
            <span>Club Event</span>
            <MemberIcon name="external" size={12} />
          </Link>
        )}
      </div>

      {error && <div className={styles.errorBox}>{error}</div>}

      {/* Runner Header */}
      <div className={styles.runnerHeader}>
        <div className={styles.runnerHeaderLeft}>
          <div className={`${styles.weekBox} ${quiz.phase === "live" ? styles.weekBoxLive : ""}`}>
            <span className={styles.weekLabel}>WK</span>
            <span className={styles.weekNum}>{String(quiz.week_number).padStart(2, "0")}</span>
          </div>
          <div>
            <h1 className={styles.heroTitle} style={{ fontSize: "1.2rem" }}>
              {quiz.title}
            </h1>
            <p className={styles.topicLine} style={{ fontSize: "0.88rem" }}>
              {quiz.topic}
            </p>
          </div>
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
            <span className={styles.adminBadge}>
              <MemberIcon name="shield" size={11} />
              Admin Only
            </span>
          )}
          {quiz.phase === "live" && !isSubmitted && (
            <span className={styles.liveBadge}>
              <span className={styles.pulseDot} />
              Live
            </span>
          )}
          {quiz.phase === "upcoming" && <span className={styles.upcomingBadge}>Upcoming</span>}
          {quiz.phase === "ended" && <span className={styles.endedBadge}>Closed</span>}
        </div>
      </div>

      {/* STATE 1: SUBMITTED — SCORE & REVIEW */}
      {isSubmitted && attempt && (
        <>
          <div className={styles.scoreBanner}>
            <div className={styles.scoreLeft}>
              <div className={styles.scoreRing}>
                <span className={styles.scoreRingVal}>{accuracyPct}%</span>
                <span className={styles.scoreRingSub}>SCORE</span>
              </div>
              <div>
                <div className={styles.statLabel}>Quiz Completed</div>
                <div className={styles.scoreBig}>
                  {attempt.score} / {attempt.max_score} Correct
                </div>
                <div className={styles.badgeRow} style={{ marginTop: "8px" }}>
                  <span className={styles.completedBadge}>
                    <MemberIcon name="award" size={13} />+{attempt.points_awarded} General Merit{" "}
                    {attempt.points_awarded === 1 ? "Point" : "Points"}
                  </span>
                </div>
              </div>
            </div>
            <div className={styles.badgeRow}>
              <Link href="/dashboard/leaderboard" className={styles.secondaryBtn}>
                <MemberIcon name="leaderboard" size={14} /> Leaderboard
              </Link>
              <Link href="/dashboard/quizzes" className={styles.primaryBtn}>
                All Quizzes
              </Link>
            </div>
          </div>

          {quiz.answers_revealed && quiz.review ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <h2 className={styles.sectionTitle}>Answer Review</h2>
              {quiz.review.map((item, idx) => (
                <div
                  key={item.id}
                  className={`${styles.questionCard} ${
                    item.is_correct ? styles.reviewCardCorrect : styles.reviewCardWrong
                  }`}
                >
                  <div className={styles.questionHeader}>
                    <span className={styles.questionNumber}>
                      Question {String(idx + 1).padStart(2, "0")}
                    </span>
                    {item.is_correct ? (
                      <span className={styles.completedBadge}>
                        <MemberIcon name="check" size={12} /> Correct (+{quiz.points_per_question})
                      </span>
                    ) : (
                      <span
                        className={styles.endedBadge}
                        style={{ color: "#f87171", borderColor: "rgba(239,68,68,0.4)" }}
                      >
                        {item.selected_option_index === null ||
                        item.selected_option_index === undefined
                          ? "Skipped"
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
                          <span className={styles.optionLetter}>
                            {LETTERS[optIdx] || optIdx + 1}
                          </span>
                          <span className={styles.optionText}>{opt}</span>
                          {isCorrectOpt && (
                            <span
                              className={styles.optionTag}
                              style={{ background: "rgba(34,197,94,0.2)", color: "#4ade80" }}
                            >
                              Correct
                            </span>
                          )}
                          {isChosenWrong && (
                            <span
                              className={styles.optionTag}
                              style={{ background: "rgba(239,68,68,0.2)", color: "#f87171" }}
                            >
                              Your pick
                            </span>
                          )}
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
              <MemberIcon name="lock" size={22} />
              <strong>Answers unlock after the quiz closes</strong>
              <span>Come back after the closing window to review the full answer key.</span>
            </div>
          )}
        </>
      )}

      {/* STATE 2: ACTIVE RUNNER */}
      {isTaking && activeQuestion && (
        <>
          <div className={styles.progressWrap}>
            <div className={styles.progressMeta}>
              <span>
                Progress: {answeredCount} of {questions.length} answered
              </span>
              <span>
                {saveState === "saving"
                  ? "Saving…"
                  : saveState === "saved"
                  ? "Progress saved · "
                  : ""}
                {Math.round((answeredCount / questions.length) * 100)}%
              </span>
            </div>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${Math.round((answeredCount / questions.length) * 100)}%` }}
              />
            </div>
          </div>

          <div className={styles.pillNav} role="navigation" aria-label="Question jump bar">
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
            <div className={styles.questionHeader}>
              <span className={styles.questionNumber}>
                Question {String(currentIndex + 1).padStart(2, "0")} /{" "}
                {String(questions.length).padStart(2, "0")}
              </span>
              <span className={styles.shortcutHint}>Keys A–D to answer · ← → to navigate</span>
            </div>

            <p className={styles.questionPrompt}>{activeQuestion.prompt}</p>

            <div className={styles.optionsList}>
              {activeQuestion.options.map((opt, optIdx) => {
                const selected = answers[activeQuestion.id] === optIdx;
                return (
                  <button
                    key={optIdx}
                    type="button"
                    className={`${styles.optionBtn} ${selected ? styles.optionSelected : ""}`}
                    onClick={() => selectAnswer(activeQuestion.id, optIdx)}
                  >
                    <span className={styles.optionLetter}>{LETTERS[optIdx] || optIdx + 1}</span>
                    <span className={styles.optionText}>{opt}</span>
                    {selected && <MemberIcon name="check" size={16} />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.runnerFooter}>
            <div className={styles.badgeRow}>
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

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={submitting}
              onClick={() => setConfirmSubmit(true)}
            >
              <span>Submit Quiz ({answeredCount}/{questions.length})</span>
              <MemberIcon name="check" size={15} />
            </button>
          </div>
        </>
      )}

      {/* STATE 3: PRE-START BRIEFING */}
      {!isSubmitted && !isTaking && (
        <div className={styles.briefingCard}>
          {quiz.description && <p className={styles.cardDesc}>{quiz.description}</p>}

          <div className={styles.briefingGrid}>
            <div className={styles.briefingStat}>
              <span className={styles.briefingStatLabel}>Questions</span>
              <span className={styles.briefingStatVal}>{quiz.question_count} MCQs</span>
            </div>
            <div className={styles.briefingStat}>
              <span className={styles.briefingStatLabel}>Merit Reward</span>
              <span className={styles.briefingStatVal} style={{ color: "var(--brand, #e5b731)" }}>
                +{quiz.points_per_question} pt / correct (max {quiz.max_points})
              </span>
            </div>
            <div className={styles.briefingStat}>
              <span className={styles.briefingStatLabel}>Time Limit</span>
              <span className={styles.briefingStatVal}>
                {quiz.time_limit_minutes ? `${quiz.time_limit_minutes} minutes` : "Untimed"}
              </span>
            </div>
          </div>

          <div className={styles.ruleCallout}>
            <MemberIcon name="info" size={17} />
            <span>
              You have <strong>one attempt</strong> for this weekly quiz. Answers are graded
              instantly upon submission and merit points sync straight to your General profile &
              Club Leaderboard.
            </span>
          </div>

          <div className={styles.badgeRow}>
            {quiz.phase === "live" ? (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={starting}
                onClick={() => void handleStart()}
              >
                <span>{starting ? "Starting…" : "Start Quiz Now"}</span>
                <MemberIcon name="arrow-right" size={15} />
              </button>
            ) : quiz.phase === "upcoming" ? (
              <span className={styles.upcomingBadge}>
                Opens{" "}
                {new Date(quiz.starts_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}{" "}
                IST
              </span>
            ) : (
              <span className={styles.endedBadge}>This quiz has closed.</span>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmSubmit && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-submit-title"
        >
          <div className={styles.modalCard}>
            <h2 id="confirm-submit-title" className={styles.modalTitle}>
              Submit Final Answers?
            </h2>
            <p className={styles.modalText}>
              You have answered <strong>{answeredCount}</strong> of{" "}
              <strong>{questions.length}</strong> questions.
              {skippedCount > 0 && (
                <>
                  {" "}
                  <strong>
                    {skippedCount} {skippedCount === 1 ? "question is" : "questions are"} unanswered
                  </strong>{" "}
                  and will be marked incorrect.
                </>
              )}{" "}
              You cannot retake this quiz once submitted.
            </p>
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={submitting}
                onClick={() => setConfirmSubmit(false)}
              >
                Review Answers
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={submitting}
                onClick={() => void handleSubmit()}
              >
                {submitting ? "Submitting…" : "Confirm & Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
