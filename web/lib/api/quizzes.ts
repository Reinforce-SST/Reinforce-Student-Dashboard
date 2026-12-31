import { appCache, request } from "./client";

export type QuizStatus = "draft" | "scheduled" | "archived";
export type QuizPhase = "draft" | "upcoming" | "live" | "ended" | "archived";
export type QuizRevealPolicy = "on_submit" | "after_close";

export type QuizQuestionInput = {
  id?: string | null;
  prompt: string;
  options: string[];
  correct_option_index: number;
  explanation?: string | null;
};

export type QuizQuestionPublic = {
  id: string;
  prompt: string;
  options: string[];
};

export type QuizQuestionReview = QuizQuestionPublic & {
  correct_option_index: number;
  explanation?: string | null;
  selected_option_index?: number | null;
  is_correct?: boolean | null;
};

export type QuizQuestionAdmin = QuizQuestionPublic & {
  correct_option_index: number;
  explanation?: string | null;
};

export type QuizAttemptSummary = {
  id: string;
  quiz_id: string;
  user_id: string;
  status: "in_progress" | "submitted";
  score?: number | null;
  max_score: number;
  points_awarded: number;
  contribution_id?: string | null;
  started_at: string;
  expires_at?: string | null;
  submitted_at?: string | null;
};

export type QuizSummary = {
  id: string;
  week_number: number;
  title: string;
  topic: string;
  description?: string | null;
  event_id?: string | null;
  starts_at: string;
  ends_at: string;
  status: QuizStatus;
  phase: QuizPhase;
  points_per_question: number;
  question_count: number;
  max_points: number;
  time_limit_minutes?: number | null;
  reveal_answers: QuizRevealPolicy;
  shuffle_questions: boolean;
  admin_only?: boolean;
  announced_at?: string | null;
  my_attempt?: QuizAttemptSummary | null;
};

export type QuizDetail = QuizSummary & {
  answers_revealed: boolean;
  questions: QuizQuestionPublic[];
  review?: QuizQuestionReview[] | null;
  saved_answers: Record<string, number>;
};

export type QuizStartResponse = {
  attempt: QuizAttemptSummary;
  questions: QuizQuestionPublic[];
  saved_answers: Record<string, number>;
};

export type QuizSubmitResponse = {
  attempt: QuizAttemptSummary;
  answers_revealed: boolean;
  review?: QuizQuestionReview[] | null;
};

export type AdminQuizSummary = QuizSummary & {
  attempt_count: number;
  submitted_count: number;
  average_score?: number | null;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type AdminQuizDetail = AdminQuizSummary & {
  questions: QuizQuestionAdmin[];
};

export type QuizCreatePayload = {
  week_number?: number | null;
  title?: string | null;
  topic: string;
  description?: string | null;
  starts_at: string;
  ends_at: string;
  status: QuizStatus;
  points_per_question?: number;
  time_limit_minutes?: number | null;
  reveal_answers?: QuizRevealPolicy;
  shuffle_questions?: boolean;
  admin_only?: boolean;
  questions: QuizQuestionInput[];
};

export type QuizUpdatePayload = Partial<QuizCreatePayload> & {
  clear_time_limit?: boolean;
};

export type QuizQuestionStat = {
  question_id: string;
  prompt: string;
  correct_count: number;
  total_answered: number;
  accuracy_pct: number;
};

export type QuizParticipantResult = {
  user_id: string;
  full_name: string;
  email?: string | null;
  avatar_url?: string | null;
  status: "in_progress" | "submitted";
  score?: number | null;
  max_score: number;
  points_awarded: number;
  started_at: string;
  submitted_at?: string | null;
};

export type QuizAnalytics = {
  quiz_id: string;
  week_number: number;
  title: string;
  topic: string;
  total_attempts: number;
  submitted_attempts: number;
  average_score?: number | null;
  max_score: number;
  question_stats: QuizQuestionStat[];
  participants: QuizParticipantResult[];
};

export const quizzesApi = {
  listQuizzes: (token: string, force?: boolean) =>
    appCache.fetch(
      "quizzes:list",
      () => request<QuizSummary[]>("/quizzes", token),
      { ttl: 60 * 1000, tags: ["quizzes"], force },
    ),

  getQuiz: (token: string, quizId: string, force?: boolean) =>
    appCache.fetch(
      `quizzes:detail:${quizId}`,
      () => request<QuizDetail>(`/quizzes/${encodeURIComponent(quizId)}`, token),
      { ttl: 30 * 1000, tags: ["quizzes", `quiz:${quizId}`], force },
    ),

  startQuiz: async (token: string, quizId: string) => {
    const res = await request<QuizStartResponse>(`/quizzes/${encodeURIComponent(quizId)}/start`, token, {
      method: "POST",
    });
    appCache.invalidateTags(["quizzes", `quiz:${quizId}`]);
    return res;
  },

  saveQuizProgress: async (token: string, quizId: string, answers: Record<string, number>) => {
    const res = await request<{ saved_answers: Record<string, number>; updated_at: string }>(
      `/quizzes/${encodeURIComponent(quizId)}/progress`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ answers }),
      },
    );
    appCache.invalidateTags([`quiz:${quizId}`]);
    return res;
  },

  submitQuiz: async (token: string, quizId: string, answers: Record<string, number>) => {
    const res = await request<QuizSubmitResponse>(`/quizzes/${encodeURIComponent(quizId)}/submit`, token, {
      method: "POST",
      body: JSON.stringify({ answers }),
    });
    appCache.invalidateTags(["quizzes", `quiz:${quizId}`, "contributions", "leaderboard", "profile", "dashboard"]);
    return res;
  },

  adminListQuizzes: (token: string, force?: boolean) =>
    appCache.fetch(
      "quizzes:admin:list",
      () => request<AdminQuizSummary[]>("/quizzes/admin", token),
      { ttl: 30 * 1000, tags: ["quizzes", "admin:quizzes"], force },
    ),

  adminGetNextQuizWeek: (token: string) =>
    request<{ next_week_number: number }>("/quizzes/admin/next-week", token),

  adminGetQuiz: (token: string, quizId: string) =>
    request<AdminQuizDetail>(`/quizzes/admin/${encodeURIComponent(quizId)}`, token),

  adminCreateQuiz: async (token: string, payload: QuizCreatePayload) => {
    const res = await request<AdminQuizDetail>("/quizzes", token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["quizzes", "admin:quizzes", "events", "dashboard"]);
    return res;
  },

  adminUpdateQuiz: async (token: string, quizId: string, payload: QuizUpdatePayload) => {
    const res = await request<AdminQuizDetail>(`/quizzes/${encodeURIComponent(quizId)}`, token, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`, "events", "dashboard"]);
    return res;
  },

  adminDeleteQuiz: async (token: string, quizId: string) => {
    const res = await request<{ deleted: boolean; archived: boolean; quiz_id: string }>(
      `/quizzes/${encodeURIComponent(quizId)}`,
      token,
      { method: "DELETE" },
    );
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`, "events", "dashboard"]);
    return res;
  },

  adminParseQuizImport: (token: string, format: "json" | "csv", content: string) =>
    request<{ questions: QuizQuestionInput[]; count: number }>("/quizzes/parse-import", token, {
      method: "POST",
      body: JSON.stringify({ format, content }),
    }),

  adminGetQuizAnalytics: (token: string, quizId: string) =>
    request<QuizAnalytics>(`/quizzes/${encodeURIComponent(quizId)}/analytics`, token),

  adminAnnounceQuiz: async (token: string, quizId: string, force = true) => {
    const res = await request<{
      success: boolean;
      announced: boolean;
      skipped: boolean;
      detail?: string | null;
      announced_at?: string | null;
    }>(
      `/quizzes/${encodeURIComponent(quizId)}/announce?force=${force ? "true" : "false"}`,
      token,
      { method: "POST" },
    );
    appCache.invalidateTags(["quizzes", "admin:quizzes", `quiz:${quizId}`]);
    return res;
  },
};
