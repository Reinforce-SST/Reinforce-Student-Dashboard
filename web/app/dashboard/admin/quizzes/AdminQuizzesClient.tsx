"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  api,
  type AdminQuizSummary,
  type QuizAnalytics,
  type QuizQuestionInput,
  type QuizRevealPolicy,
  type QuizStatus,
} from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useAdminMode } from "@/lib/useAdminMode";
import MemberIcon from "@/components/dashboard/MemberIcon";
import PaginationBar from "@/components/dashboard/PaginationBar";
import styles from "./AdminQuizzes.module.css";

const EMPTY_QUESTION = (): QuizQuestionInput => ({
  prompt: "",
  options: ["", "", "", ""],
  correct_option_index: 0,
  explanation: "",
});

/** Convert Date to local datetime-local input value in IST (+05:30). */
function toISTInput(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 16);
}

/** Parse datetime-local input as IST and return ISO UTC string. */
function istInputToISO(value: string): string {
  if (!value) return "";
  return new Date(`${value}:00+05:30`).toISOString();
}

/** Compute upcoming Monday 00:00 IST -> Sunday 23:59 IST. */
function nextWeekISTWindow(): { start: string; end: string } {
  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const day = istNow.getUTCDay(); // 0=Sun, 1=Mon...
  const daysUntilMon = day === 0 ? 1 : 8 - day;
  const mon = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + daysUntilMon, 0, 0)
  );
  const sun = new Date(
    Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6, 23, 59)
  );
  return {
    start: mon.toISOString().slice(0, 16),
    end: sun.toISOString().slice(0, 16),
  };
}

export default function AdminQuizzesClient() {
  const { user, loading: authLoading } = useAuth();
  const { isAdmin } = useAdminMode();

  const [quizzes, setQuizzes] = useState<AdminQuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // View mode: list | editor | analytics
  const [mode, setMode] = useState<"list" | "editor" | "analytics">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hasAttempts, setHasAttempts] = useState(false);

  // Editor state
  const [weekNumber, setWeekNumber] = useState<number>(1);
  const [title, setTitle] = useState<string>("");
  const [topic, setTopic] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [startsAt, setStartsAt] = useState<string>("");
  const [endsAt, setEndsAt] = useState<string>("");
  const [status, setStatus] = useState<QuizStatus>("scheduled");
  const [pointsPerQuestion, setPointsPerQuestion] = useState<number>(1);
  const [timeLimit, setTimeLimit] = useState<string>("");
  const [revealAnswers, setRevealAnswers] = useState<QuizRevealPolicy>("on_submit");
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(true);
  const [adminOnly, setAdminOnly] = useState<boolean>(false);
  const [questions, setQuestions] = useState<QuizQuestionInput[]>([EMPTY_QUESTION()]);
  const [saving, setSaving] = useState(false);

  // Bulk import state (kept outside <form>)
  const [showImport, setShowImport] = useState(false);
  const [importFormat, setImportFormat] = useState<"json" | "csv">("csv");
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);

  // Analytics state
  const [analytics, setAnalytics] = useState<QuizAnalytics | null>(null);
  const [analyticsPage, setAnalyticsPage] = useState(1);
  const PAGE_SIZE = 15;

  const loadQuizzes = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const list = await api.adminListQuizzes(token, true);
      setQuizzes(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quizzes");
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    if (!authLoading && user && isAdmin) {
      void loadQuizzes();
    }
  }, [authLoading, user, isAdmin, loadQuizzes]);

  const openNewQuiz = async () => {
    setError(null);
    setSuccess(null);
    setEditingId(null);
    setHasAttempts(false);
    let nextWeek = 1;
    if (user) {
      try {
        const token = await user.getIdToken();
        const res = await api.adminGetNextQuizWeek(token);
        nextWeek = res.next_week_number;
      } catch {
        nextWeek = (quizzes[0]?.week_number || 0) + 1;
      }
    }
    const win = nextWeekISTWindow();
    setWeekNumber(nextWeek);
    setTitle(`Week ${nextWeek} Quiz`);
    setTopic("");
    setDescription("");
    setStartsAt(win.start);
    setEndsAt(win.end);
    setStatus("scheduled");
    setPointsPerQuestion(1);
    setTimeLimit("");
    setRevealAnswers("on_submit");
    setShuffleQuestions(true);
    setAdminOnly(false);
    setQuestions(Array.from({ length: 10 }, () => EMPTY_QUESTION()));
    setShowImport(false);
    setMode("editor");
  };

  const openEditQuiz = async (quizId: string) => {
    if (!user) return;
    setError(null);
    setSuccess(null);
    try {
      const token = await user.getIdToken();
      const detail = await api.adminGetQuiz(token, quizId);
      setEditingId(detail.id);
      setHasAttempts(detail.attempt_count > 0);
      setWeekNumber(detail.week_number);
      setTitle(detail.title);
      setTopic(detail.topic);
      setDescription(detail.description || "");
      setStartsAt(toISTInput(new Date(detail.starts_at)));
      setEndsAt(toISTInput(new Date(detail.ends_at)));
      setStatus(detail.status);
      setPointsPerQuestion(detail.points_per_question);
      setTimeLimit(detail.time_limit_minutes ? String(detail.time_limit_minutes) : "");
      setRevealAnswers(detail.reveal_answers);
      setShuffleQuestions(detail.shuffle_questions);
      setAdminOnly(Boolean(detail.admin_only));
      setQuestions(
        detail.questions.length > 0
          ? detail.questions.map((q) => ({
              id: q.id,
              prompt: q.prompt,
              options: [...q.options],
              correct_option_index: q.correct_option_index,
              explanation: q.explanation || "",
            }))
          : [EMPTY_QUESTION()]
      );
      setShowImport(false);
      setMode("editor");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quiz details");
    }
  };

  const openAnalytics = async (quizId: string) => {
    if (!user) return;
    setError(null);
    setSuccess(null);
    try {
      const token = await user.getIdToken();
      const data = await api.adminGetQuizAnalytics(token, quizId);
      setAnalytics(data);
      setAnalyticsPage(1);
      setMode("analytics");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || saving) return;
    setError(null);
    setSuccess(null);

    const cleanedQuestions = questions
      .map((q) => ({
        ...q,
        prompt: q.prompt.trim(),
        options: q.options.map((o) => o.trim()).filter(Boolean),
        explanation: q.explanation?.trim() || null,
      }))
      .filter((q) => q.prompt.length > 0);

    if (status === "scheduled" && cleanedQuestions.length === 0) {
      setError("Add at least one complete question before scheduling.");
      return;
    }

    const parsedLimit = timeLimit.trim() ? Number(timeLimit.trim()) : null;
    if (parsedLimit !== null && (!Number.isInteger(parsedLimit) || parsedLimit < 1)) {
      setError("Time limit must be a positive whole number of minutes (or leave blank for untimed).");
      return;
    }

    setSaving(true);
    try {
      const token = await user.getIdToken();
      if (editingId) {
        await api.adminUpdateQuiz(token, editingId, {
          week_number: weekNumber,
          title: title.trim() || `Week ${weekNumber} Quiz`,
          topic: topic.trim(),
          description: description.trim() || null,
          starts_at: istInputToISO(startsAt),
          ends_at: istInputToISO(endsAt),
          status,
          ...(hasAttempts ? {} : { points_per_question: pointsPerQuestion, questions: cleanedQuestions }),
          time_limit_minutes: parsedLimit,
          clear_time_limit: parsedLimit === null,
          reveal_answers: revealAnswers,
          shuffle_questions: shuffleQuestions,
          admin_only: adminOnly,
        });
        setSuccess("Quiz updated and linked event synced.");
      } else {
        await api.adminCreateQuiz(token, {
          week_number: weekNumber,
          title: title.trim() || `Week ${weekNumber} Quiz`,
          topic: topic.trim(),
          description: description.trim() || null,
          starts_at: istInputToISO(startsAt),
          ends_at: istInputToISO(endsAt),
          status,
          points_per_question: pointsPerQuestion,
          time_limit_minutes: parsedLimit,
          reveal_answers: revealAnswers,
          shuffle_questions: shuffleQuestions,
          admin_only: adminOnly,
          questions: cleanedQuestions,
        });
        setSuccess("Quiz created and linked event published!");
      }
      setMode("list");
      await loadQuizzes();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save quiz");
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async () => {
    if (!user || !importText.trim()) return;
    setImporting(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await api.adminParseQuizImport(token, importFormat, importText);
      setQuestions(
        res.questions.map((q) => ({
          prompt: q.prompt,
          options: q.options,
          correct_option_index: q.correct_option_index,
          explanation: q.explanation || "",
        }))
      );
      setShowImport(false);
      setImportText("");
      setSuccess(`Imported ${res.count} questions! Review below and save.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse uploaded questions");
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith(".json")) {
      setImportFormat("json");
    } else if (file.name.toLowerCase().endsWith(".csv")) {
      setImportFormat("csv");
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleAnnounce = async (quizId: string) => {
    if (!user) return;
    setError(null);
    setSuccess(null);
    try {
      const token = await user.getIdToken();
      const res = await api.adminAnnounceQuiz(token, quizId, true);
      if (res.announced) {
        setSuccess("Posted live quiz announcement to Discord!");
        await loadQuizzes();
      } else {
        setError(res.detail || "Announcement skipped.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to announce on Discord");
    }
  };

  const handleDelete = async (quiz: AdminQuizSummary) => {
    if (!user) return;
    const ok = window.confirm(
      quiz.attempt_count > 0
        ? `Archive "${quiz.title}"? Existing attempts and merit records will be preserved.`
        : `Delete "${quiz.title}" and its linked event?`
    );
    if (!ok) return;
    setError(null);
    try {
      const token = await user.getIdToken();
      await api.adminDeleteQuiz(token, quiz.id);
      setSuccess(quiz.attempt_count > 0 ? "Quiz archived." : "Quiz deleted.");
      await loadQuizzes();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete quiz");
    }
  };

  if (!authLoading && !isAdmin) {
    return (
      <div className={styles.container}>
        <div className={`${styles.notice} ${styles.noticeError}`}>
          Admin permissions are required to manage Weekly Quizzes.
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.topBar}>
        <div>
          <h1 className={styles.title}>Weekly Quizzes Console</h1>
          <p className={styles.subtitle}>
            Schedule weekly 10-question quizzes, auto-publish club events, and track participation.
          </p>
        </div>
        <div className={styles.btnRow}>
          {mode !== "list" && (
            <button type="button" className={styles.secondaryBtn} onClick={() => setMode("list")}>
              <MemberIcon name="chevron-left" size={15} /> Back to List
            </button>
          )}
          {mode === "list" && (
            <button type="button" className={styles.primaryBtn} onClick={() => void openNewQuiz()}>
              <MemberIcon name="plus" size={15} /> Schedule Weekly Quiz
            </button>
          )}
        </div>
      </div>

      {error && <div className={`${styles.notice} ${styles.noticeError}`}>{error}</div>}
      {success && <div className={`${styles.notice} ${styles.noticeSuccess}`}>{success}</div>}

      {/* MODE 1: LIST */}
      {mode === "list" && (
        <div className={styles.quizList}>
          {loading ? (
            <div className={styles.panel}>Loading quizzes…</div>
          ) : quizzes.length === 0 ? (
            <div className={styles.panel}>
              No quizzes yet. Click <strong>Schedule Weekly Quiz</strong> to create Week 1!
            </div>
          ) : (
            quizzes.map((quiz) => (
              <div key={quiz.id} className={styles.quizRow}>
                <div className={styles.quizMeta}>
                  <div className={styles.quizTitleRow}>
                    <strong style={{ color: "#fff", fontSize: "1rem" }}>{quiz.title}</strong>
                    <span
                      className={`${styles.badge} ${
                        quiz.phase === "live"
                          ? styles.badgeLive
                          : quiz.phase === "ended"
                          ? styles.badgeDone
                          : ""
                      }`}
                    >
                      {quiz.phase}
                    </span>
                    {quiz.admin_only && (
                      <span className={styles.badge} style={{ color: "#f59e0b", borderColor: "rgba(245,158,11,0.45)" }}>
                        Admin Only
                      </span>
                    )}
                    {quiz.announced_at && (
                      <span className={styles.badge}>Discord Announced</span>
                    )}
                  </div>
                  <div style={{ color: "#e5b731", fontSize: "0.88rem", fontWeight: 600 }}>
                    Topic: {quiz.topic}
                  </div>
                  <div style={{ color: "#9ca3af", fontSize: "0.82rem" }}>
                    {quiz.question_count} questions · {quiz.submitted_count}/{quiz.attempt_count} submitted
                    {quiz.average_score !== null && quiz.average_score !== undefined
                      ? ` · Avg ${quiz.average_score}/${quiz.question_count}`
                      : ""}
                    {quiz.time_limit_minutes ? ` · ${quiz.time_limit_minutes}m timer` : " · Untimed"}
                  </div>
                </div>

                <div className={styles.btnRow}>
                  <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.secondaryBtn}>
                    <MemberIcon name="eye" size={14} /> Preview
                  </Link>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => void openAnalytics(quiz.id)}
                  >
                    <MemberIcon name="leaderboard" size={14} /> Analytics
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => void openEditQuiz(quiz.id)}
                  >
                    <MemberIcon name="edit" size={14} /> Edit
                  </button>
                  {quiz.status === "scheduled" && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => void handleAnnounce(quiz.id)}
                    >
                      <MemberIcon name="discord" size={14} /> Announce
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => void handleDelete(quiz)}
                  >
                    <MemberIcon name="trash" size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* MODE 2: EDITOR */}
      {mode === "editor" && (
        <>
          {/* Bulk Importer sits outside <form> to avoid nested form submissions */}
          {!hasAttempts && (
            <div className={styles.panel}>
              <div className={styles.topBar}>
                <div>
                  <h2 className={styles.sectionHeading}>Bulk Question Upload (CSV / JSON)</h2>
                  <p className={styles.subtitle}>
                    Upload a CSV (`prompt,option_a,option_b,option_c,option_d,correct,explanation`) or JSON array to populate questions instantly.
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setShowImport((v) => !v)}
                >
                  {showImport ? "Hide Importer" : "Open Bulk Importer"}
                </button>
              </div>
              {showImport && (
                <div className={styles.importBox}>
                  <div className={styles.btnRow}>
                    <select
                      className={styles.select}
                      style={{ width: "160px" }}
                      value={importFormat}
                      onChange={(e) => setImportFormat(e.target.value as "json" | "csv")}
                    >
                      <option value="csv">CSV Format</option>
                      <option value="json">JSON Format</option>
                    </select>
                    <input type="file" accept=".csv,.json,.txt" onChange={handleFileUpload} />
                  </div>
                  <textarea
                    className={styles.textarea}
                    style={{ minHeight: "130px", fontFamily: "monospace" }}
                    placeholder={
                      importFormat === "csv"
                        ? "prompt,option_a,option_b,option_c,option_d,correct,explanation\nWhat does MLP stand for?,Multi-Layer Perceptron,Matrix Linear Path,Max Loss Pool,Mean Layer Pass,A,MLPs stack dense layers."
                        : '[{"prompt":"What does MLP stand for?","options":["Multi-Layer Perceptron","Matrix Linear Path","Max Loss Pool","Mean Layer Pass"],"correct_option_index":0,"explanation":"MLPs stack dense layers."}]'
                    }
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                  />
                  <div className={styles.btnRow}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={importing || !importText.trim()}
                      onClick={() => void handleBulkImport()}
                    >
                      {importing ? "Parsing…" : "Parse & Load Questions"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <form className={styles.panel} onSubmit={handleSave}>
            <div className={styles.topBar}>
              <h2 className={styles.sectionHeading}>
                {editingId ? `Edit ${title || "Quiz"}` : `Create Week ${weekNumber} Quiz`}
              </h2>
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => {
                    const now = new Date();
                    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
                    setStartsAt(toISTInput(now));
                    setEndsAt(toISTInput(tomorrow));
                  }}
                >
                  <MemberIcon name="clock" size={14} /> Start Now (24h Test)
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => {
                    const win = nextWeekISTWindow();
                    setStartsAt(win.start);
                    setEndsAt(win.end);
                  }}
                >
                  <MemberIcon name="calendar" size={14} /> Set Next Mon–Sun (IST)
                </button>
              </div>
            </div>

            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label className={styles.label}>Week Number</label>
                <input
                  type="number"
                  min={1}
                  className={styles.input}
                  value={weekNumber}
                  onChange={(e) => {
                    const next = Math.max(1, Number(e.target.value) || 1);
                    setWeekNumber(next);
                    if (!editingId) setTitle(`Week ${next} Quiz`);
                  }}
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Quiz Title</label>
                <input
                  type="text"
                  className={styles.input}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={`Week ${weekNumber} Quiz`}
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Topic of the Week</label>
                <input
                  type="text"
                  className={styles.input}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g., Transformers & Attention"
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Status</label>
                <select
                  className={styles.select}
                  value={status}
                  onChange={(e) => setStatus(e.target.value as QuizStatus)}
                >
                  <option value="scheduled">Scheduled (Publishes Event)</option>
                  <option value="draft">Draft (Hidden)</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Description (optional)</label>
              <textarea
                className={styles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short overview shown on the event card, quiz page, and Discord announcement."
              />
            </div>

            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label className={styles.label}>Starts At (IST)</label>
                <input
                  type="datetime-local"
                  className={styles.input}
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Ends At (IST)</label>
                <input
                  type="datetime-local"
                  className={styles.input}
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Optional Timer (minutes, blank = untimed)</label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  className={styles.input}
                  value={timeLimit}
                  onChange={(e) => setTimeLimit(e.target.value)}
                  placeholder="Untimed"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Reveal Answers</label>
                <select
                  className={styles.select}
                  value={revealAnswers}
                  onChange={(e) => setRevealAnswers(e.target.value as QuizRevealPolicy)}
                >
                  <option value="on_submit">Immediately on Submit (Default)</option>
                  <option value="after_close">After Quiz Closes</option>
                </select>
              </div>
            </div>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
              />
              <span>Shuffle question order per student</span>
            </label>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={adminOnly}
                onChange={(e) => setAdminOnly(e.target.checked)}
              />
              <span>Admin-only (testing mode — hides quiz &amp; event from students and skips auto Discord announcement)</span>
            </label>

            {/* Questions Editor */}
            <div className={styles.topBar}>
              <h3 className={styles.sectionHeading}>
                Questions ({questions.length}) {hasAttempts ? "— Locked (attempts exist)" : ""}
              </h3>
              {!hasAttempts && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setQuestions((prev) => [...prev, EMPTY_QUESTION()])}
                >
                  <MemberIcon name="plus" size={14} /> Add Question
                </button>
              )}
            </div>

            {questions.map((q, qIdx) => (
              <div key={qIdx} className={styles.questionCard}>
                <div className={styles.topBar}>
                  <strong style={{ color: "#e5b731", fontSize: "0.86rem" }}>
                    Question {qIdx + 1}
                  </strong>
                  {!hasAttempts && questions.length > 1 && (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() =>
                        setQuestions((prev) => prev.filter((_, i) => i !== qIdx))
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>

                <textarea
                  className={styles.textarea}
                  placeholder="Enter question prompt…"
                  value={q.prompt}
                  disabled={hasAttempts}
                  onChange={(e) =>
                    setQuestions((prev) =>
                      prev.map((item, i) =>
                        i === qIdx ? { ...item, prompt: e.target.value } : item
                      )
                    )
                  }
                />

                {q.options.map((opt, optIdx) => (
                  <div key={optIdx} className={styles.optionRow}>
                    <input
                      type="radio"
                      name={`correct-${qIdx}`}
                      checked={q.correct_option_index === optIdx}
                      disabled={hasAttempts}
                      title="Mark as correct option"
                      onChange={() =>
                        setQuestions((prev) =>
                          prev.map((item, i) =>
                            i === qIdx ? { ...item, correct_option_index: optIdx } : item
                          )
                        )
                      }
                    />
                    <input
                      type="text"
                      className={styles.input}
                      placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                      value={opt}
                      disabled={hasAttempts}
                      onChange={(e) =>
                        setQuestions((prev) =>
                          prev.map((item, i) => {
                            if (i !== qIdx) return item;
                            const nextOpts = [...item.options];
                            nextOpts[optIdx] = e.target.value;
                            return { ...item, options: nextOpts };
                          })
                        )
                      }
                    />
                    <span style={{ fontSize: "0.75rem", color: q.correct_option_index === optIdx ? "#4ade80" : "#6b7280" }}>
                      {q.correct_option_index === optIdx ? "Correct" : ""}
                    </span>
                  </div>
                ))}

                <input
                  type="text"
                  className={styles.input}
                  placeholder="Optional explanation shown on review…"
                  value={q.explanation || ""}
                  disabled={hasAttempts}
                  onChange={(e) =>
                    setQuestions((prev) =>
                      prev.map((item, i) =>
                        i === qIdx ? { ...item, explanation: e.target.value } : item
                      )
                    )
                  }
                />
              </div>
            ))}

            <div className={styles.btnRow}>
              <button type="submit" className={styles.primaryBtn} disabled={saving}>
                {saving ? "Saving…" : editingId ? "Save Changes" : "Create & Sync Event"}
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setMode("list")}
              >
                Cancel
              </button>
            </div>
          </form>
        </>
      )}

      {/* MODE 3: ANALYTICS */}
      {mode === "analytics" && analytics && (
        <>
          <div className={styles.panel}>
            <h2 className={styles.sectionHeading}>
              {analytics.title} — {analytics.topic}
            </h2>
            <div style={{ color: "#9ca3af", fontSize: "0.9rem" }}>
              {analytics.submitted_attempts} submitted ({analytics.total_attempts} started) · Average score:{" "}
              <strong style={{ color: "#e5b731" }}>
                {analytics.average_score !== null && analytics.average_score !== undefined
                  ? `${analytics.average_score} / ${analytics.max_score}`
                  : "N/A"}
              </strong>
            </div>

            <h3 className={styles.sectionHeading} style={{ fontSize: "0.95rem" }}>
              Question Accuracy
            </h3>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Question</th>
                    <th>Correct</th>
                    <th>Accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.question_stats.map((stat, idx) => (
                    <tr key={stat.question_id}>
                      <td>{idx + 1}</td>
                      <td>{stat.prompt.slice(0, 120)}</td>
                      <td>
                        {stat.correct_count}/{analytics.submitted_attempts}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <div className={styles.barTrack}>
                            <div
                              className={styles.barFill}
                              style={{ width: `${stat.accuracy_pct}%` }}
                            />
                          </div>
                          <span>{stat.accuracy_pct}%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className={styles.panel}>
            <h3 className={styles.sectionHeading} style={{ fontSize: "0.95rem" }}>
              Participants ({analytics.participants.length})
            </h3>
            {analytics.participants.length === 0 ? (
              <div style={{ color: "#9ca3af", fontSize: "0.88rem" }}>No attempts yet.</div>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Status</th>
                        <th>Score</th>
                        <th>Merit Points</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.participants
                        .slice((analyticsPage - 1) * PAGE_SIZE, analyticsPage * PAGE_SIZE)
                        .map((p) => (
                          <tr key={p.user_id}>
                            <td>
                              <div>{p.full_name}</div>
                              {p.email && (
                                <div style={{ fontSize: "0.78rem", color: "#9ca3af" }}>{p.email}</div>
                              )}
                            </td>
                            <td>{p.status}</td>
                            <td>
                              {p.score !== null && p.score !== undefined
                                ? `${p.score}/${p.max_score}`
                                : "—"}
                            </td>
                            <td style={{ color: "#e5b731", fontWeight: 700 }}>
                              +{p.points_awarded}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  currentPage={analyticsPage}
                  pageSize={PAGE_SIZE}
                  totalItems={analytics.participants.length}
                  onPageChange={setAnalyticsPage}
                  itemLabel="participants"
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
