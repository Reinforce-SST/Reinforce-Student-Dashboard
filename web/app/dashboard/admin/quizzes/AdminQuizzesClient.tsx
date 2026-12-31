"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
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

const LETTERS = ["A", "B", "C", "D", "E", "F"];

const SAMPLE_JSON = JSON.stringify(
  [
    {
      prompt: "Which mechanism allows Transformers to weigh token relationships in parallel?",
      options: ["Self-Attention", "Recurrent Gates", "Max Pooling", "Batch Norm"],
      correct_option_index: 0,
      explanation: "Self-attention computes pairwise token weights in parallel.",
    },
    {
      prompt: "What is the time complexity of standard scaled dot-product attention in sequence length N?",
      options: ["O(N)", "O(N log N)", "O(N^2)", "O(1)"],
      correct_option_index: 2,
      explanation: "Each token attends to every other token giving O(N^2).",
    },
  ],
  null,
  2
);

function parseJsonQuestionsClient(rawText: string): QuizQuestionInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : "syntax error"}`);
  }

  const list =
    Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { questions?: unknown }).questions)
      ? (parsed as { questions: unknown[] }).questions
      : null;

  if (!list || list.length === 0) {
    throw new Error("JSON must be a non-empty array of question objects (or { \"questions\": [...] }).");
  }
  if (list.length > 50) {
    throw new Error("A quiz can have at most 50 questions.");
  }

  return list.map((item, idx) => {
    const label = `Question #${idx + 1}`;
    if (!item || typeof item !== "object") {
      throw new Error(`${label} must be an object.`);
    }
    const obj = item as Record<string, unknown>;
    const prompt = String(obj.prompt ?? obj.question ?? "").trim();
    if (!prompt) throw new Error(`${label} is missing a "prompt" (or "question") string.`);

    if (!Array.isArray(obj.options)) {
      throw new Error(`${label} must have an "options" array of 2–6 strings.`);
    }
    const options = obj.options.map((o) => String(o ?? "").trim()).filter(Boolean);
    if (options.length < 2 || options.length > 6) {
      throw new Error(`${label} must have between 2 and 6 non-empty options.`);
    }

    const rawCorrect = obj.correct_option_index ?? obj.correct_index ?? obj.answer ?? obj.correct;
    let correctIdx = -1;
    if (typeof rawCorrect === "number" && Number.isInteger(rawCorrect)) {
      correctIdx = rawCorrect;
    } else if (typeof rawCorrect === "string") {
      const cleaned = rawCorrect.trim();
      if (/^\d+$/.test(cleaned)) {
        correctIdx = Number(cleaned);
      } else if (/^[A-Fa-f]$/.test(cleaned)) {
        correctIdx = cleaned.toUpperCase().charCodeAt(0) - 65;
      } else {
        correctIdx = options.findIndex((o) => o.toLowerCase() === cleaned.toLowerCase());
      }
    }
    if (correctIdx < 0 || correctIdx >= options.length) {
      throw new Error(
        `${label} has invalid "correct_option_index" / "answer" (use 0–${options.length - 1}, A–${LETTERS[options.length - 1]}, or exact option text).`
      );
    }

    const explanation = obj.explanation ? String(obj.explanation).trim() : "";
    return {
      prompt,
      options,
      correct_option_index: correctIdx,
      explanation,
    };
  });
}

const SAMPLE_CSV = [
  "prompt,option_a,option_b,option_c,option_d,correct,explanation",
  "Which mechanism allows Transformers to weigh token relationships in parallel?,Self-Attention,Recurrent Gates,Max Pooling,Batch Norm,A,Self-attention computes pairwise token weights in parallel.",
  "What is the time complexity of standard scaled dot-product attention in sequence length N?,O(N),O(N log N),O(N^2),O(1),C,Each token attends to every other token giving O(N^2).",
  "Which loss function is standard for multi-class classification?,Mean Squared Error,Cross-Entropy Loss,Huber Loss,Triplet Margin,B,Cross-entropy measures divergence from the one-hot target distribution.",
].join("\n");

const EMPTY_QUESTION = (): QuizQuestionInput => ({
  prompt: "",
  options: ["", "", "", ""],
  correct_option_index: 0,
  explanation: "",
});

function toISTInput(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 16);
}

function istInputToISO(value: string): string {
  if (!value) return "";
  return new Date(`${value}:00+05:30`).toISOString();
}

function nextWeekISTWindow(): { start: string; end: string } {
  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const day = istNow.getUTCDay();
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

function formatISTRange(startIso: string, endIso: string): string {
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

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase() || "S";
}

type AdminFilter = "all" | "live" | "upcoming" | "draft" | "ended" | "archived";

export default function AdminQuizzesClient() {
  const { user, loading: authLoading } = useAuth();
  const { isAdmin } = useAdminMode();

  const [quizzes, setQuizzes] = useState<AdminQuizSummary[]>([]);
  const [filter, setFilter] = useState<AdminFilter>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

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

  // Bulk import state (outside <form>)
  const [showImport, setShowImport] = useState(false);
  const [importFormat, setImportFormat] = useState<"json" | "csv">("json");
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

  const kpis = useMemo(() => {
    const live = quizzes.filter((q) => q.phase === "live").length;
    const submissions = quizzes.reduce((s, q) => s + q.submitted_count, 0);
    const withAvg = quizzes.filter((q) => q.average_score !== null && q.average_score !== undefined);
    const avgPct =
      withAvg.length > 0
        ? Math.round(
            (withAvg.reduce(
              (s, q) => s + ((q.average_score || 0) / Math.max(1, q.question_count)),
              0
            ) /
              withAvg.length) *
              100
          )
        : null;
    return { total: quizzes.length, live, submissions, avgPct };
  }, [quizzes]);

  const filteredQuizzes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quizzes.filter((quiz) => {
      if (filter !== "all" && quiz.phase !== filter) return false;
      if (q && !`${quiz.title} ${quiz.topic}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [quizzes, filter, search]);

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
          ...(hasAttempts
            ? {}
            : { points_per_question: pointsPerQuestion, questions: cleanedQuestions }),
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
        setSuccess(
          adminOnly
            ? "Admin-only test quiz created! Open Preview or /dashboard/quizzes to try it."
            : "Quiz created and linked event published!"
        );
      }
      setMode("list");
      await loadQuizzes();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save quiz");
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async (strategy: "replace" | "append") => {
    if (!importText.trim()) return;
    setImporting(true);
    setError(null);
    setSuccess(null);
    try {
      let parsed: QuizQuestionInput[];
      if (importFormat === "json") {
        parsed = parseJsonQuestionsClient(importText);
      } else {
        if (!user) return;
        const token = await user.getIdToken();
        const res = await api.adminParseQuizImport(token, "csv", importText);
        parsed = res.questions.map((q) => ({
          prompt: q.prompt,
          options: q.options,
          correct_option_index: q.correct_option_index,
          explanation: q.explanation || "",
        }));
      }

      if (strategy === "append") {
        setQuestions((prev) => {
          const nonEmpty = prev.filter((q) => q.prompt.trim().length > 0);
          const combined = [...nonEmpty, ...parsed];
          return combined.slice(0, 50);
        });
        setSuccess(`Appended ${parsed.length} question${parsed.length === 1 ? "" : "s"}! Review below and save.`);
      } else {
        setQuestions(parsed);
        setSuccess(`Loaded ${parsed.length} question${parsed.length === 1 ? "" : "s"}! Review below and save.`);
      }
      setShowImport(false);
      setImportText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse pasted questions");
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
            Upload questions, schedule weekly drops, sync club events, and track student accuracy.
          </p>
        </div>
        <div className={styles.btnRow}>
          {mode !== "list" ? (
            <button type="button" className={styles.secondaryBtn} onClick={() => setMode("list")}>
              <MemberIcon name="chevron-left" size={14} /> Back to Quizzes
            </button>
          ) : (
            <button type="button" className={styles.primaryBtn} onClick={() => void openNewQuiz()}>
              <MemberIcon name="plus" size={15} /> Schedule Weekly Quiz
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className={`${styles.notice} ${styles.noticeError}`}>
          <MemberIcon name="alert-circle" size={16} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className={`${styles.notice} ${styles.noticeSuccess}`}>
          <MemberIcon name="check-circle" size={16} />
          <span>{success}</span>
        </div>
      )}

      {/* MODE 1: LIST */}
      {mode === "list" && (
        <>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Total Quizzes</span>
              <span className={styles.kpiValue}>{kpis.total}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Live Now</span>
              <span className={`${styles.kpiValue} ${styles.kpiBrand}`}>{kpis.live}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Total Submissions</span>
              <span className={styles.kpiValue}>{kpis.submissions}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Avg Accuracy</span>
              <span className={`${styles.kpiValue} ${styles.kpiBrand}`}>
                {kpis.avgPct !== null ? `${kpis.avgPct}%` : "—"}
              </span>
            </div>
          </div>

          <div className={styles.toolbar}>
            <div className={styles.filterTabs}>
              {(["all", "live", "upcoming", "draft", "ended", "archived"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`${styles.tabBtn} ${filter === tab ? styles.tabActive : ""}`}
                  onClick={() => setFilter(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search by week or topic…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className={styles.quizList}>
            {loading ? (
              <div className={styles.emptyPanel}>Loading quizzes…</div>
            ) : filteredQuizzes.length === 0 ? (
              <div className={styles.emptyPanel}>
                No quizzes match this filter. Click <strong>Schedule Weekly Quiz</strong> to create one.
              </div>
            ) : (
              filteredQuizzes.map((quiz) => (
                <div key={quiz.id} className={styles.quizRow}>
                  <div className={styles.quizRowLeft}>
                    <div
                      className={`${styles.weekBox} ${
                        quiz.phase === "live" ? styles.weekBoxLive : ""
                      }`}
                    >
                      <span className={styles.weekLabel}>WK</span>
                      <span className={styles.weekNum}>
                        {String(quiz.week_number).padStart(2, "0")}
                      </span>
                    </div>
                    <div className={styles.quizMeta}>
                      <div className={styles.quizTitleRow}>
                        <span className={styles.quizTitleText}>{quiz.title}</span>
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
                          <span className={`${styles.badge} ${styles.badgeAdmin}`}>
                            <MemberIcon name="shield" size={10} /> Admin Only
                          </span>
                        )}
                        {quiz.announced_at && (
                          <span className={styles.badge}>
                            <MemberIcon name="discord" size={10} /> Announced
                          </span>
                        )}
                      </div>
                      <span className={styles.quizTopicText}>Topic: {quiz.topic}</span>
                      <div className={styles.quizSubMeta}>
                        <span>{formatISTRange(quiz.starts_at, quiz.ends_at)}</span>
                        <span>·</span>
                        <span>{quiz.question_count} Qs</span>
                        <span>·</span>
                        <span>
                          {quiz.submitted_count}/{quiz.attempt_count} submitted
                        </span>
                        {quiz.average_score !== null && quiz.average_score !== undefined && (
                          <>
                            <span>·</span>
                            <span>
                              Avg {quiz.average_score}/{quiz.question_count}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={styles.btnRow}>
                    <Link href={`/dashboard/quizzes/${quiz.id}`} className={styles.secondaryBtn}>
                      <MemberIcon name="eye" size={14} /> Open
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
                      title={quiz.attempt_count > 0 ? "Archive quiz" : "Delete quiz"}
                    >
                      <MemberIcon name="trash" size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* MODE 2: EDITOR */}
      {mode === "editor" && (
        <>
          {/* Bulk Importer outside <form> to avoid nested form submissions */}
          {!hasAttempts && (
            <div className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2 className={styles.sectionHeading}>Bulk Add Questions (Paste JSON / CSV)</h2>
                  <p className={styles.subtitle}>
                    Paste a JSON array or upload a `.json` / `.csv` file to append or replace questions instantly.
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setShowImport((v) => !v)}
                >
                  {showImport ? "Hide Bulk Add" : "Paste JSON / CSV"}
                </button>
              </div>
              {showImport && (
                <div className={styles.importBox}>
                  <div className={styles.btnRow}>
                    <select
                      className={styles.select}
                      style={{ width: "150px" }}
                      value={importFormat}
                      onChange={(e) => setImportFormat(e.target.value as "json" | "csv")}
                    >
                      <option value="json">JSON Format</option>
                      <option value="csv">CSV Format</option>
                    </select>
                    <label className={styles.fileUploadLabel}>
                      <MemberIcon name="download" size={14} />
                      <span>Upload .json / .csv</span>
                      <input
                        type="file"
                        accept=".csv,.json,.txt"
                        className={styles.hiddenInput}
                        onChange={handleFileUpload}
                      />
                    </label>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        setImportFormat("json");
                        setImportText(SAMPLE_JSON);
                      }}
                    >
                      Load Sample JSON
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        setImportFormat("csv");
                        setImportText(SAMPLE_CSV);
                      }}
                    >
                      Load Sample CSV
                    </button>
                  </div>
                  <textarea
                    className={styles.textarea}
                    style={{ minHeight: "150px", fontFamily: "var(--font-mono, monospace)" }}
                    placeholder={
                      importFormat === "json"
                        ? '[\n  {\n    "prompt": "Your question here?",\n    "options": ["Option A", "Option B", "Option C", "Option D"],\n    "correct_option_index": 0,\n    "explanation": "Optional explanation"\n  }\n]'
                        : "prompt,option_a,option_b,option_c,option_d,correct,explanation"
                    }
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                  />
                  <div className={styles.btnRow}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={importing || !importText.trim()}
                      onClick={() => void handleBulkImport("append")}
                    >
                      {importing ? "Parsing…" : "Append Questions"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={importing || !importText.trim()}
                      onClick={() => void handleBulkImport("replace")}
                    >
                      Replace All Questions
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {/* Card 1: Metadata & Schedule */}
            <div className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2 className={styles.sectionHeading}>
                  {editingId ? `Edit ${title || "Quiz"}` : `Schedule Week ${weekNumber} Quiz`}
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
                    <MemberIcon name="calendar" size={14} /> Next Mon–Sun (IST)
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
                    <option value="scheduled">Scheduled (Active in Window)</option>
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
                  <label className={styles.label}>Starts At (IST — Custom Range)</label>
                  <input
                    type="datetime-local"
                    className={styles.input}
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    required
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Ends At (IST — Custom Range)</label>
                  <input
                    type="datetime-local"
                    className={styles.input}
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    required
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Timer (mins, blank = untimed)</label>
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
                  <label className={styles.label}>Answer Reveal</label>
                  <select
                    className={styles.select}
                    value={revealAnswers}
                    onChange={(e) => setRevealAnswers(e.target.value as QuizRevealPolicy)}
                  >
                    <option value="on_submit">On Submit (Default)</option>
                    <option value="after_close">After Quiz Closes</option>
                  </select>
                </div>
              </div>

              <div className={styles.toggleGrid}>
                <div
                  role="switch"
                  aria-checked={shuffleQuestions}
                  tabIndex={0}
                  className={`${styles.toggleCard} ${
                    shuffleQuestions ? styles.toggleCardActive : ""
                  }`}
                  onClick={() => setShuffleQuestions((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      setShuffleQuestions((v) => !v);
                    }
                  }}
                >
                  <div>
                    <div className={styles.toggleTitle}>Shuffle Question Order</div>
                    <div className={styles.toggleDesc}>
                      Randomizes question sequence per student attempt.
                    </div>
                  </div>
                  <div
                    className={`${styles.switchTrack} ${
                      shuffleQuestions ? styles.switchTrackOn : ""
                    }`}
                  >
                    <div className={styles.switchThumb} />
                  </div>
                </div>

                <div
                  role="switch"
                  aria-checked={adminOnly}
                  tabIndex={0}
                  className={`${styles.toggleCard} ${adminOnly ? styles.toggleCardActive : ""}`}
                  onClick={() => setAdminOnly((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      setAdminOnly((v) => !v);
                    }
                  }}
                >
                  <div>
                    <div className={styles.toggleTitle}>Admin-Only Testing Mode</div>
                    <div className={styles.toggleDesc}>
                      Hides quiz &amp; event from students and skips auto-Discord announcement.
                    </div>
                  </div>
                  <div
                    className={`${styles.switchTrack} ${adminOnly ? styles.switchTrackOn : ""}`}
                  >
                    <div className={styles.switchThumb} />
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Questions Studio */}
            <div className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2 className={styles.sectionHeading}>
                    Questions Studio ({questions.length}){" "}
                    {hasAttempts ? "— Locked (attempts exist)" : ""}
                  </h2>
                  <p className={styles.subtitle}>
                    Click the A/B/C/D letter badge next to an option to mark it as the correct answer.
                  </p>
                </div>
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

              {questions.map((q, qIdx) => {
                const isReady =
                  q.prompt.trim().length > 0 &&
                  q.options.filter((o) => o.trim().length > 0).length >= 2;
                return (
                  <div key={qIdx} className={styles.questionCard}>
                    <div className={styles.questionTop}>
                      <div className={styles.btnRow}>
                        <span className={styles.questionTag}>
                          Q{String(qIdx + 1).padStart(2, "0")}
                        </span>
                        <span className={`${styles.badge} ${isReady ? styles.badgeDone : ""}`}>
                          {isReady ? "Ready" : "Draft"}
                        </span>
                      </div>
                      {!hasAttempts && questions.length > 1 && (
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          onClick={() =>
                            setQuestions((prev) => prev.filter((_, i) => i !== qIdx))
                          }
                        >
                          <MemberIcon name="trash" size={13} /> Remove
                        </button>
                      )}
                    </div>

                    <textarea
                      className={styles.textarea}
                      style={{ minHeight: "62px" }}
                      placeholder="Write the question prompt…"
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

                    <div className={styles.optionsGrid}>
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = q.correct_option_index === optIdx;
                        return (
                          <div
                            key={optIdx}
                            className={`${styles.optionItem} ${
                              isCorrect ? styles.optionItemCorrect : ""
                            }`}
                          >
                            <button
                              type="button"
                              disabled={hasAttempts}
                              title="Mark as correct option"
                              className={`${styles.correctToggleBtn} ${
                                isCorrect ? styles.correctToggleBtnActive : ""
                              }`}
                              onClick={() =>
                                setQuestions((prev) =>
                                  prev.map((item, i) =>
                                    i === qIdx ? { ...item, correct_option_index: optIdx } : item
                                  )
                                )
                              }
                            >
                              {LETTERS[optIdx] || optIdx + 1}
                            </button>
                            <input
                              type="text"
                              className={styles.optionBareInput}
                              placeholder={`Option ${LETTERS[optIdx] || optIdx + 1}`}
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
                          </div>
                        );
                      })}
                    </div>

                    <input
                      type="text"
                      className={styles.input}
                      placeholder="Optional explanation shown on answer review…"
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
                );
              })}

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
            </div>
          </form>
        </>
      )}

      {/* MODE 3: ANALYTICS */}
      {mode === "analytics" && analytics && (
        <>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Started</span>
              <span className={styles.kpiValue}>{analytics.total_attempts}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Submitted</span>
              <span className={`${styles.kpiValue} ${styles.kpiBrand}`}>
                {analytics.submitted_attempts}
              </span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Average Score</span>
              <span className={styles.kpiValue}>
                {analytics.average_score !== null && analytics.average_score !== undefined
                  ? `${analytics.average_score}/${analytics.max_score}`
                  : "—"}
              </span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Completion Rate</span>
              <span className={styles.kpiValue}>
                {analytics.total_attempts > 0
                  ? `${Math.round((analytics.submitted_attempts / analytics.total_attempts) * 100)}%`
                  : "—"}
              </span>
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <div>
                <h2 className={styles.sectionHeading}>
                  {analytics.title} — {analytics.topic}
                </h2>
                <p className={styles.subtitle}>Per-question accuracy breakdown</p>
              </div>
            </div>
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
                  {analytics.question_stats.map((stat, idx) => {
                    const fillClass =
                      stat.accuracy_pct >= 70
                        ? styles.barFillHigh
                        : stat.accuracy_pct >= 40
                        ? styles.barFillMid
                        : styles.barFillLow;
                    return (
                      <tr key={stat.question_id}>
                        <td style={{ fontFamily: "var(--font-mono, monospace)", color: "#8c8c96" }}>
                          {String(idx + 1).padStart(2, "0")}
                        </td>
                        <td>{stat.prompt.slice(0, 120)}</td>
                        <td>
                          {stat.correct_count}/{analytics.submitted_attempts}
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <div className={styles.barTrack}>
                              <div
                                className={fillClass}
                                style={{ width: `${stat.accuracy_pct}%` }}
                              />
                            </div>
                            <span style={{ fontFamily: "var(--font-mono, monospace)" }}>
                              {stat.accuracy_pct}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3 className={styles.sectionHeading}>
                Participants ({analytics.participants.length})
              </h3>
            </div>
            {analytics.participants.length === 0 ? (
              <div className={styles.emptyPanel}>No attempts recorded yet.</div>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Student</th>
                        <th>Status</th>
                        <th>Score</th>
                        <th>Merit Awarded</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.participants
                        .slice((analyticsPage - 1) * PAGE_SIZE, analyticsPage * PAGE_SIZE)
                        .map((p, i) => (
                          <tr key={p.user_id}>
                            <td style={{ fontFamily: "var(--font-mono, monospace)", color: "#8c8c96" }}>
                              {(analyticsPage - 1) * PAGE_SIZE + i + 1}
                            </td>
                            <td>
                              <div className={styles.studentCell}>
                                <span className={styles.avatarDot}>{initialsOf(p.full_name)}</span>
                                <div>
                                  <div style={{ fontWeight: 700 }}>{p.full_name}</div>
                                  {p.email && (
                                    <div style={{ fontSize: "0.75rem", color: "#8c8c96" }}>
                                      {p.email}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>
                              <span
                                className={`${styles.badge} ${
                                  p.status === "submitted" ? styles.badgeDone : styles.badgeLive
                                }`}
                              >
                                {p.status}
                              </span>
                            </td>
                            <td style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700 }}>
                              {p.score !== null && p.score !== undefined
                                ? `${p.score}/${p.max_score}`
                                : "—"}
                            </td>
                            <td
                              style={{
                                fontFamily: "var(--font-mono, monospace)",
                                color: "var(--brand, #e5b731)",
                                fontWeight: 800,
                              }}
                            >
                              +{p.points_awarded} pts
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
