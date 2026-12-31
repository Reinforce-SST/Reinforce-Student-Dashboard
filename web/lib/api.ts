/**
 * Unified Reinforce API client facade.
 *
 * Domain implementations live under `web/lib/api/`:
 * - `client.ts`: HTTP transport, timeouts, AbortSignal merging, 401 refresh
 * - `types.ts`: shared DTO types, display label maps, ticket field normalization
 * - `articles-ideas.ts`: blogs/articles and Idea Jar endpoints
 * - `users-tickets.ts`: auth sync, profiles, directory, and ticket endpoints
 * - `spgs.ts`: SPGs, milestones, submilestones, and progress reports
 * - `events-banners.ts`: events, teams, Event Matrix, attendance, and banners
 * - `contributions-resources-invitations.ts`: merits, learning resources, and invitations
 * - `quizzes.ts`: Weekly Quizzes student runner & admin builder endpoints
 *
 * This file preserves all existing `@/lib/api` and Node test imports.
 */
import { appCache } from "./api/client";
import { articlesIdeasApi } from "./api/articles-ideas";
import { usersTicketsApi } from "./api/users-tickets";
import { spgsApi } from "./api/spgs";
import { eventsBannersApi } from "./api/events-banners";
import { contributionsResourcesInvitationsApi } from "./api/contributions-resources-invitations";
import { quizzesApi } from "./api/quizzes";

export { ApiError, appCache, formatApiErrorMessage } from "./api/client";
export * from "./api/types";
export * from "./api/quizzes";

export const api = {
  invalidate: (tags: string | string[]) => appCache.invalidateTags(tags),
  ...articlesIdeasApi,
  ...usersTicketsApi,
  ...spgsApi,
  ...eventsBannersApi,
  ...contributionsResourcesInvitationsApi,
  ...quizzesApi,
};
