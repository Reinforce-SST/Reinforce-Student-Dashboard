/**
 * Browser-boundary fixtures for the end-to-end suite.
 *
 * Every Reinforce API call and every Firebase network call is fulfilled here.
 * Nothing in `app/`, `components/` or `lib/` is aware of this file, so the
 * build under test is the build that ships.
 *
 * The API base URL must match NEXT_PUBLIC_API_BASE_URL at build time, and
 * FIREBASE_API_KEY must match NEXT_PUBLIC_FIREBASE_API_KEY, because Next
 * inlines both into the client bundle.
 */
import { test as base, expect, type Page, type Route } from "@playwright/test";
import * as fixture from "./data";

export const API_BASE = "http://localhost:8080/api/v1";
export const FIREBASE_API_KEY = "e2e-api-key";

type Json = Record<string, unknown> | unknown[];

/** Per-test mutable world. Specs flip these to drive the UI into a state. */
export type World = {
  profile: Record<string, unknown>;
  token: string;
  /** Endpoints forced to fail, keyed by the suffix the router matches on. */
  fail: Set<string>;
  /** Collections the router serves. Specs may empty them. */
  tickets: Record<string, unknown>[];
  ideas: Record<string, unknown>[];
  articles: Record<string, unknown>[];
  events: Record<string, unknown>[];
  spgs: Record<string, unknown>[];
  /** Requests the browser actually made, for contract assertions. */
  calls: { method: string; path: string; body?: unknown; auth?: string }[];
  /** Bodies posted to /users/verify-discord. */
  links: Record<string, unknown>[];
  /** Whether the member currently holds an event registration. */
  registered: boolean;
  /** How many times /ideas/random has been drawn, so draws rotate. */
  draws: number;
  /** Registrations for every event, as the admin attendance console sees them. */
  registrations: Record<string, unknown>[];
  /** The contribution ledger, every status. */
  contributions: Record<string, unknown>[];
  /** When set, registering for an event fails with this response. */
  registerError?: { status: number; detail: string };
  /** Learning Resources, published and hidden. */
  resources: Record<string, unknown>[];
  /** Hero banners collection */
  banners: Record<string, unknown>[];
};

function freshWorld(): World {
  return {
    profile: { ...fixture.memberProfile },
    token: fixture.MEMBER_TOKEN,
    fail: new Set<string>(),
    tickets: [{ ...fixture.ticket }],
    ideas: [{ ...fixture.idea }, { ...fixture.pendingIdea }],
    articles: [{ ...fixture.article }],
    events: [{ ...fixture.upcomingEvent }, { ...fixture.pastEvent }],
    spgs: [{ ...fixture.spg }],
    calls: [],
    links: [],
    registered: false,
    draws: 0,
    registrations: [{ ...fixture.eventRegistration }],
    contributions: [{ ...fixture.contribution }],
    resources: fixture.learningResources.map(item => ({ ...item })),
    banners: [{ ...fixture.banner }],
  };
}

const page1 = (items: unknown[]) => ({ items, total: items.length, has_more: false, page: 1, page_size: 20 });

/**
 * Fulfils one API request.
 *
 * Matching is on the path suffix after /api/v1, so it stays readable next to
 * the paths in lib/api.ts. Anything unmatched returns 404 with a loud detail —
 * an unmatched call is a test bug, not a silent pass.
 */
async function handleApi(route: Route, world: World) {
  const request = route.request();
  const method = request.method();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^.*\/api\/v1/, "");
  const search = url.searchParams;

  if (method === "OPTIONS") {
    return route.fulfill({
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization,content-type",
        "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      },
    });
  }

  let body: unknown;
  try {
    body = request.postDataJSON();
  } catch {
    body = undefined;
  }
  const auth = request.headers().authorization;
  world.calls.push({ method, path, body, auth });

  const ok = (json: Json) => route.fulfill({ json });
  const fail = (status: number, detail: string) => route.fulfill({ status, json: { detail } });

  for (const marker of world.fail) {
    if (path.endsWith(marker) || path === marker) return fail(503, `${marker} is unavailable`);
  }

  /* ------------------------------------------------------------- identity */
  if (path === "/users/sync") return ok(world.profile);
  if (path === "/users/me" && method === "GET") return ok(world.profile);
  if (path === "/users/me" && method === "PATCH") {
    world.profile = { ...world.profile, ...(body as object) };
    return ok(world.profile);
  }
  if (path === "/users/verify-discord") {
    const payload = body as Record<string, unknown>;
    // Recorded, not asserted. An assertion thrown here would abandon the route
    // without fulfilling it, so a real regression would surface as a page that
    // hangs until the test times out. auth.spec.ts asserts the contract against
    // world.links instead, where a failure names what actually went wrong.
    world.links.push(payload);
    return ok({
      success: true,
      user: world.profile,
      bot_response: {
        status: "bot_unreachable",
        detail: "The bot could not confirm your role. Run /auth in Discord again to retry.",
      },
    });
  }
  if (path === "/users/unlink-discord") {
    world.profile = { ...world.profile, discord_id: null, is_verified: false };
    return ok({ success: true, message: "Discord unlinked.", user: world.profile });
  }
  // Shape is { track, total, entries } — not an items list.
  if (path === "/users/leaderboard") {
    return ok({ track: search.get("track") ?? "total", total: fixture.leaderboardRows.length, entries: fixture.leaderboardRows });
  }
  if (path === "/users/admin-directory") return ok(page1(fixture.directoryRows));
  if (path === "/users/batch" && method === "POST") {
    const ids = Array.isArray((body as { ids?: unknown[] } | null)?.ids) ? (body as { ids: string[] }).ids : [];
    const profiles: Record<string, unknown> = {};
    for (const uid of ids) {
      const row = fixture.directoryRows.find(item => item.id === uid);
      profiles[uid] = row ?? (uid === world.profile.id ? world.profile : { ...world.profile, id: uid, full_name: uid });
    }
    return ok({ profiles });
  }
  if (path === "/users" && method === "GET") {
    // Like the API: search matches name, email or id, case-insensitively.
    const q = (search.get("search") ?? "").toLowerCase();
    const rows = fixture.directoryRows.filter(row =>
      !q || [row.full_name, row.email, row.id].some(value => value.toLowerCase().includes(q)));
    return ok(page1(rows));
  }
  if (/^\/users\/[^/]+\/status$/.test(path)) return ok({ ...world.profile, is_member: true });
  if (/^\/users\/[^/]+$/.test(path)) {
    const uid = decodeURIComponent(path.split("/")[2] ?? "");
    const row = fixture.directoryRows.find(item => item.id === uid);
    return ok(row ?? (uid === world.profile.id ? world.profile : { ...world.profile, id: uid, full_name: uid }));
  }

  /* -------------------------------------------------------------- tickets */
  if (path === "/tickets/my") return ok({ total: world.tickets.length, items: world.tickets });
  // The admin list. Mirrors list_all_tickets: equality filters, newest first,
  // then a page slice — so a UI that forgets to send a filter, or to reset the
  // page when one changes, shows the wrong rows here exactly as it would live.
  if (path === "/tickets" && method === "GET") {
    const equal = (field: string, param: string) => (item: Record<string, unknown>) =>
      !search.get(param) || item[field] === search.get(param);
    const matching = world.tickets
      .filter(equal("category", "category"))
      .filter(equal("status", "status"))
      .filter(equal("priority", "priority"))
      .filter(equal("assigned_to_uid", "assigned_to_uid"))
      .filter(equal("spg_id", "spg_id"));
    const page = Number(search.get("page") ?? 1);
    const size = Number(search.get("page_size") ?? 20);
    return ok({ total: matching.length, items: matching.slice((page - 1) * size, page * size) });
  }
  if (path === "/tickets" && method === "POST") {
    const created = { ...fixture.ticketDetail, id: "ticket-new", ...(body as object) };
    world.tickets = [created, ...world.tickets];
    return ok(created);
  }
  if (/^\/tickets\/[^/]+\/messages$/.test(path)) {
    if (method === "POST") return ok({ id: "message-new", ...(body as object) });
    return ok(fixture.ticketMessages);
  }
  if (/^\/tickets\/[^/]+\/(status|assign|close|approve-spg)$/.test(path)) {
    return ok({ ...fixture.ticketDetail, status: (body as Record<string, unknown>)?.status ?? "resolved" });
  }
  if (/^\/tickets\/[^/]+$/.test(path)) return ok(fixture.ticketDetail);

  /* ---------------------------------------------------------------- ideas */
  // world.ideas holds every idea, approved or not, as the server does. The
  // public list must only ever see approved ones; the admin list sees all.
  const isApproved = (item: Record<string, unknown>) => item.is_verified === true;
  const ideaStatus = (item: Record<string, unknown>) =>
    item.status === "closed" ? "closed" : isApproved(item) ? "approved" : "pending";
  if (path === "/ideas/my") return ok({ items: world.ideas.filter(item => !isApproved(item)) });
  if (path === "/ideas/pending") return ok({ items: world.ideas.filter(item => ideaStatus(item) === "pending") });
  if (path === "/ideas/admin") {
    const wanted = search.get("status");
    const term = (search.get("search") ?? "").toLowerCase();
    const matching = world.ideas
      .filter(item => !wanted || wanted === "all" || ideaStatus(item) === wanted)
      .filter(item => !search.get("track") || item.track === search.get("track"))
      .filter(item => !search.get("difficulty") || item.difficulty === search.get("difficulty"))
      .filter(item => !term || `${item.title} ${item.description}`.toLowerCase().includes(term));
    return ok(page1(matching));
  }
  if (path === "/ideas/random") {
    const live = world.ideas.filter(isApproved);
    if (!live.length) return fail(404, "No approved ideas yet.");
    return ok({ ...fixture.ideaDetail, ...live[world.draws++ % live.length] });
  }
  if (path === "/ideas" && method === "GET") {
    const term = (search.get("search") ?? "").toLowerCase();
    const track = search.get("track");
    const diff = search.get("difficulty");
    const matching = world.ideas
      .filter(isApproved)
      .filter(item => !track || track === "all" || item.track === track)
      .filter(item => !diff || diff === "all" || item.difficulty === diff)
      .filter(item => !term || String(item.title).toLowerCase().includes(term));
    return ok(page1(matching));
  }
  if (path === "/ideas" && method === "POST") {
    const created = { ...fixture.ideaDetail, ...(body as object), id: `idea-${world.ideas.length + 1}`, is_verified: false, status: "pending" };
    world.ideas = [...world.ideas, created];
    return ok(created);
  }
  if (/^\/ideas\/[^/]+\/upvote$/.test(path)) return ok({ upvoted: true, upvote_count: 10 });
  const ideaId = decodeURIComponent(path.split("/")[2] ?? "");
  const ideaIndex = world.ideas.findIndex(item => item.id === ideaId);
  if (/^\/ideas\/[^/]+\/approve$/.test(path)) {
    if (ideaIndex < 0) return fail(404, "Idea not found.");
    world.ideas[ideaIndex] = { ...world.ideas[ideaIndex], is_verified: true, status: "approved" };
    return ok({ ...fixture.ideaDetail, ...world.ideas[ideaIndex] });
  }
  // rejectIdea is a DELETE on the idea itself and answers { message, id }.
  if (/^\/ideas\/[^/]+$/.test(path) && method === "DELETE") {
    if (ideaIndex < 0) return fail(404, "Idea not found.");
    world.ideas = world.ideas.filter(item => item.id !== ideaId);
    return ok({ message: "Idea deleted successfully", id: ideaId });
  }
  if (/^\/ideas\/[^/]+$/.test(path) && method === "PATCH") {
    if (ideaIndex < 0) return fail(404, "Idea not found.");
    world.ideas[ideaIndex] = { ...world.ideas[ideaIndex], ...(body as object) };
    return ok({ ...fixture.ideaDetail, ...world.ideas[ideaIndex] });
  }
  if (/^\/ideas\/[^/]+$/.test(path)) {
    return ok({ ...fixture.ideaDetail, ...(ideaIndex >= 0 ? world.ideas[ideaIndex] : {}) });
  }

  /* -------------------------------------------------------------- quizzes */
  if (path === "/quizzes" && method === "GET") return ok([]);
  if (path === "/quizzes/admin" && method === "GET") return ok([]);

  /* ---------------------------------------------------------------- blogs */
  // Articles without a kind predate kinds and read as "article", as on the server.
  const kindOf = (item: Record<string, unknown>) => item.kind ?? "article";
  const statusOf = (item: Record<string, unknown>) => item.status ?? "published";
  if (path === "/blogs" && method === "GET") {
    const term = (search.get("search") ?? "").toLowerCase();
    const wanted = search.get("kind");
    const wantedStatus = search.get("status");
    const matching = world.articles
      .filter(item => !wanted || kindOf(item) === wanted)
      .filter(item => !wantedStatus || statusOf(item) === wantedStatus)
      .filter(item => !term || String(item.title).toLowerCase().includes(term));
    return ok(page1(matching));
  }
  if (path === "/blogs" && method === "POST") {
    const created = { ...fixture.articleDetail, ...(body as object), id: `article-${world.articles.length + 1}` };
    world.articles = [...world.articles, created];
    return ok(created);
  }
  if (/^\/blogs\/[^/]+\/review$/.test(path) && method === "POST") {
    const key = decodeURIComponent(path.split("/")[2] ?? "");
    const action = (body as { action?: string; reason?: string } | undefined)?.action;
    const reason = (body as { action?: string; reason?: string } | undefined)?.reason ?? null;
    const idx = world.articles.findIndex(item => item.id === key || item.slug === key);
    if (idx < 0) return fail(404, "Blog not found");
    const nextStatus = action === "reject" ? "rejected" : action === "archive" ? "archived" : "published";
    world.articles[idx] = {
      ...world.articles[idx],
      status: nextStatus,
      rejection_reason: action === "reject" ? reason : null,
    };
    return ok({ ...fixture.articleDetail, ...world.articles[idx] });
  }
  if (/^\/blogs\/[^/]+\/view$/.test(path) && method === "POST") return ok({ ok: true });
  if (/^\/blogs\/[^/]+\/comments$/.test(path) && method === "GET") {
    const key = decodeURIComponent(path.split("/")[2] ?? "");
    return ok({ blog_id: key, total_comments: 0, comments: [] });
  }
  if (/^\/blogs\/[^/]+\/upvote$/.test(path)) return ok({ upvoted: true, upvote_count: 13 });
  if (/^\/blogs\/[^/]+$/.test(path) && method === "DELETE") {
    const key = decodeURIComponent(path.split("/")[2] ?? "");
    world.articles = world.articles.filter(item => item.id !== key && item.slug !== key);
    return ok({ message: "Blog deleted successfully", id: key });
  }
  if (/^\/blogs\/[^/]+$/.test(path)) {
    const key = decodeURIComponent(path.split("/")[2] ?? "");
    const match = world.articles.find(item => item.slug === key || item.id === key);
    return ok({ ...fixture.articleDetail, ...(match ?? {}) });
  }

  /* --------------------------------------------------------------- events */
  // The list is keyed `events`, not `items`. Returning `items` here leaves the
  // dashboard filtering an undefined array.
  if (path === "/events" && method === "GET") {
    const timeline = search.get("timeline");
    const start = (item: Record<string, unknown>) =>
      Date.parse(String((item.schedule as { start_time: string }).start_time));
    const cutoff = Date.parse(fixture.NOW_ISO);
    const matching = world.events.filter(item =>
      timeline === "upcoming" ? start(item) >= cutoff : timeline === "past" ? start(item) < cutoff : true,
    );
    return ok({ events: matching, total: matching.length });
  }
  if (path === "/events" && method === "POST") return ok(fixture.upcomingEvent);
  const eventDetailPath = path.match(/^\/events\/([^/]+)$/);
  if (eventDetailPath && method === "PUT") {
    const index = world.events.findIndex(item => item.id === eventDetailPath[1] || item.slug === eventDetailPath[1]);
    if (index < 0) return fail(404, "Event not found");
    const update = body as Record<string, unknown>;
    const oldResources = (world.events[index].resources ?? {}) as Record<string, unknown>;
    world.events[index] = {
      ...world.events[index],
      ...update,
      resources: { ...oldResources, ...((update.resources ?? {}) as Record<string, unknown>) },
    };
    return ok(world.events[index]);
  }
  if (/^\/events\/[^/]+\/my-registration$/.test(path)) {
    if (!world.registered) {
      return ok({ is_registered: false, registration: null });
    }
    const eventId = path.split("/")[2];
    const match = world.registrations.find(
      r => r.event_id === eventId &&
           (r.user_id === world.profile.id || (r.member_uids as string[])?.includes(world.profile.id as string))
    );
    return ok({
      is_registered: true,
      registration: match ?? world.registrations[0] ?? { status: "registered", user_id: world.profile.id },
    });
  }
  if (/^\/events\/[^/]+\/register$/.test(path)) {
    if (method === "POST" && world.registerError) return fail(world.registerError.status, world.registerError.detail);
    world.registered = method !== "DELETE";
    if (method === "POST") {
      const eventId = path.split("/")[2];
      const req = body as { team_name?: string; member_uids?: string[] } | undefined;
      const newReg = {
        ...fixture.eventRegistration,
        id: `reg-${Date.now()}`,
        event_id: eventId,
        user_id: world.profile.id,
        team_name: req?.team_name ?? null,
        member_uids: req?.member_uids ? [world.profile.id, ...req.member_uids] : [world.profile.id],
        status: "registered",
      };
      world.registrations = [newReg, ...world.registrations];
    }
    return ok({ status: world.registered ? "registered" : "cancelled" });
  }
  if (/^\/events\/[^/]+\/registrations\/manual$/.test(path)) {
    const request = body as { user_id: string; status?: string; attendance_note?: string };
    const added = {
      ...fixture.eventRegistration,
      id: `registration-walk-in-${world.registrations.length + 1}`,
      user_id: request.user_id,
      member_uids: [request.user_id],
      status: request.status ?? "checked_in",
      attendance_note: request.attendance_note ?? null,
      user_profile: { id: request.user_id, full_name: "Walk-in Member" },
    };
    world.registrations = [...world.registrations, added];
    return ok(added);
  }
  if (/^\/events\/[^/]+\/registrations\/[^/]+\/attendance$/.test(path)) {
    const registrationId = decodeURIComponent(path.split("/")[4] ?? "");
    const update = body as { status: string; attendance_note?: string };
    world.registrations = world.registrations.map(item =>
      item.id === registrationId ? { ...item, status: update.status, attendance_note: update.attendance_note ?? item.attendance_note } : item,
    );
    return ok(world.registrations.find(item => item.id === registrationId) ?? fixture.eventRegistration);
  }
  // Registrations come back as a bare array.
  if (/^\/events\/[^/]+\/registrations\/csv$/.test(path)) {
    const csvHeader = "S.No,Name,Email,User ID,Attendance Status,Attendance Note,Checked In At\r\n";
    const csvRows = world.registrations.map((r, i) =>
      `${i + 1},"${(r.user_profile as any)?.full_name || r.user_id}","${(r.user_profile as any)?.email || ""}","${r.user_id}","${r.status}","${r.attendance_note || ""}","${r.checked_in_at || ""}"`
    ).join("\r\n");
    return new Response("\uFEFF" + csvHeader + csvRows, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="attendance.csv"',
      },
    });
  }
  if (/^\/events\/[^/]+\/registrations$/.test(path)) return ok(world.registrations);
  // Mirrors submit_attendance_roll_call: only a registered or already checked-in
  // registration can be checked in. Anyone else — waitlisted, absent — comes
  // back in failed_uids and is neither checked in nor awarded.
  if (/^\/events\/[^/]+\/attendance\/roll-call$/.test(path)) {
    const request = body as { attendee_uids: string[]; award_points: boolean };
    const awarded: string[] = [];
    const failed: string[] = [];
    for (const uid of request.attendee_uids) {
      const index = world.registrations.findIndex(item =>
        ["registered", "checked_in"].includes(String(item.status)) &&
        (item.user_id === uid || (item.member_uids as string[] | undefined)?.includes(uid)),
      );
      if (index < 0) { failed.push(uid); continue; }
      world.registrations[index] = { ...world.registrations[index], status: "checked_in" };
      awarded.push(uid);
    }
    return ok({
      event_id: path.split("/")[2],
      checked_in_count: world.registrations.filter(item => item.status === "checked_in").length,
      points_awarded_per_user: request.award_points ? 10 : 0,
      awarded_uids: awarded,
      failed_uids: failed,
    });
  }
  if (/^\/events\/[^/]+\/feedback$/.test(path)) return ok({ success: true });
  if (/^\/events\/[^/]+\/status$/.test(path)) return ok({ ...fixture.upcomingEvent, status: "published" });
  if (/^\/events\/[^/]+\/team\/lock$/.test(path)) {
    const eventId = path.split("/")[2];
    const idx = world.registrations.findIndex(r => r.event_id === eventId);
    if (idx >= 0) {
      world.registrations[idx] = { ...world.registrations[idx], roster_locked: true };
      return ok(world.registrations[idx]);
    }
    return ok({ status: "registered", roster_locked: true });
  }
  if (/^\/events\/[^/]+\/team\/unlock$/.test(path)) {
    const eventId = path.split("/")[2];
    const idx = world.registrations.findIndex(r => r.event_id === eventId);
    if (idx >= 0) {
      world.registrations[idx] = { ...world.registrations[idx], roster_locked: false };
      return ok(world.registrations[idx]);
    }
    return ok({ status: "registered", roster_locked: false });
  }
  if (/^\/events\/[^/]+\/teams\/[^/]+\/roster$/.test(path)) {
    return ok({ success: true, message: "Squad roster updated and synced successfully!" });
  }
  if (/^\/events\/[^/]+\/team-pool$/.test(path)) return ok({ pool: [], total: 0 });
  if (/^\/events\/[^/]+$/.test(path)) {
    const slug = path.split("/")[2];
    const match = world.events.find(item => item.id === slug || item.slug === slug);
    return ok(match ? { ...fixture.eventDetail, ...match } : fixture.eventDetail);
  }

  /* ------------------------------------------------------------- banners */
  if (path === "/banners" && method === "GET") {
    const wanted = search.get("status");
    const matching = world.banners.filter(item =>
      !wanted || wanted === "all" || item.status === wanted ||
      (wanted === "published" && item.status === "active") ||
      (wanted === "active" && item.status === "published")
    );
    return ok({ banners: matching, total: matching.length });
  }
  if (path === "/banners" && method === "POST") {
    const created = {
      ...fixture.banner,
      ...(body as object),
      id: `banner-${world.banners.length + 1}`,
      created_at: fixture.NOW_ISO,
      updated_at: fixture.NOW_ISO,
    };
    world.banners = [created, ...world.banners];
    return ok(created);
  }
  if (path === "/banners/media" && method === "POST") {
    return ok({ url: "https://reinforce-sst.com/media/uploaded-banner.png" });
  }
  const bannerIdMatch = path.match(/^\/banners\/([^/]+)$/);
  if (bannerIdMatch) {
    const id = bannerIdMatch[1];
    const index = world.banners.findIndex(item => item.id === id);
    if (method === "GET") {
      if (index < 0) return fail(404, "Banner not found");
      return ok(world.banners[index]);
    }
    if (method === "PUT" || method === "PATCH") {
      if (index < 0) return fail(404, "Banner not found");
      world.banners[index] = { ...world.banners[index], ...(body as object), updated_at: fixture.NOW_ISO };
      return ok(world.banners[index]);
    }
    if (method === "DELETE") {
      if (index >= 0) world.banners.splice(index, 1);
      return ok({ message: "Banner deleted successfully", id });
    }
  }

  /* ----------------------------------------------------------- invitations */
  if (path.startsWith("/invitations")) {
    if (method === "GET") return ok([]);
    return ok({ success: true });
  }

  /* ----------------------------------------------------------------- spgs */
  if (path === "/spgs" && method === "GET") return ok(page1(world.spgs));
  if (/^\/spgs\/[^/]+\/reports\/(form|pdf)$/.test(path)) return ok(fixture.spgReport);
  if (/^\/spgs\/[^/]+\/reports$/.test(path)) return ok(page1([fixture.spgReport]));
  if (/^\/spgs\/[^/]+\/milestones(\/.*)?$/.test(path)) {
    if (method === "GET") return ok([]);
    if (method === "POST") {
      const spgId = decodeURIComponent(path.split("/")[2] ?? "");
      const payload = (body as Record<string, unknown>) ?? {};
      return ok({
        id: "ms-1",
        spg_id: spgId,
        title: (payload.title as string) ?? "Milestone",
        description: (payload.description as string) ?? null,
        is_completed: false,
        completed_at: null,
        order: 0,
        submilestones: [],
      });
    }
    if (method === "PATCH") {
      const parts = path.split("/");
      return ok({
        id: parts[4] ?? "ms-1",
        spg_id: decodeURIComponent(parts[2] ?? ""),
        title: "Milestone",
        is_completed: true,
        completed_at: null,
        order: 0,
        submilestones: [],
      });
    }
    if (method === "DELETE") return ok({ success: true });
  }
  if (/^\/spgs\/[^/]+$/.test(path)) {
    const spgId = decodeURIComponent(path.split("/")[2] ?? "");
    return ok(world.spgs.find(item => item.id === spgId) ?? fixture.spg);
  }

  /* -------------------------------------------------------- contributions */
  // A bare array, unlike every other leaderboard response.
  if (path === "/contributions/leaderboard") {
    return ok(fixture.leaderboardRows.map(row => ({ user_id: row.id, points: row.points, contribution_count: 3 })));
  }
  const ledgerFor = (uid: unknown) => world.contributions.filter(item => item.user_id === uid);
  if (path.startsWith("/contributions/me")) return ok(page1(ledgerFor(world.profile.id)));
  // The public route only ever serves approved records.
  if (/^\/contributions\/public\/user\/[^/]+$/.test(path)) {
    return ok(page1(ledgerFor(path.split("/")[4]).filter(item => item.status === "approved")));
  }
  if (/^\/contributions\/user\/[^/]+$/.test(path)) return ok(page1(ledgerFor(path.split("/")[3])));
  if (/^\/contributions\/award\/user\/[^/]+$/.test(path)) return ok(fixture.contribution);
  if (/^\/contributions\/recalculate\/[^/]+$/.test(path)) return ok({ ...world.profile });
  if (path === "/contributions" && method === "GET") {
    const wanted = search.get("status");
    return ok({ items: world.contributions.filter(item => !wanted || item.status === wanted), next_cursor: null });
  }
  // Mirrors review_contribution: pending only; approving needs whole points,
  // rejecting needs a reason.
  if (/^\/contributions\/[^/]+\/review$/.test(path)) {
    const recordId = decodeURIComponent(path.split("/")[2] ?? "");
    const index = world.contributions.findIndex(item => item.id === recordId);
    if (index < 0) return fail(404, "Contribution not found.");
    if (world.contributions[index].status !== "pending") return fail(409, "Only a pending contribution can be reviewed.");
    const review = body as { action: string; points?: unknown; reason?: string };
    if (review.action === "approve") {
      if (typeof review.points !== "number" || !Number.isInteger(review.points) || review.points < 0) {
        return fail(400, "Approving needs a whole number of points, zero or more.");
      }
      world.contributions[index] = { ...world.contributions[index], status: "approved", points: review.points };
    } else {
      if (!review.reason?.trim()) return fail(400, "Rejecting needs a reason.");
      world.contributions[index] = { ...world.contributions[index], status: "rejected", status_reason: review.reason };
    }
    return ok(world.contributions[index]);
  }
  if (/^\/contributions\/[^/]+$/.test(path)) {
    return ok(world.contributions.find(item => item.id === path.split("/")[2]) ?? fixture.contribution);
  }

  /* --------------------------------------------------- learning resources */
  // Mirrors the API: without a token only published resources come back, and
  // saving an event's links is keyed per link so a second save adds nothing.
  if (path === "/learning-resources" && method === "GET") {
    const q = (search.get("q") ?? "").toLowerCase();
    const legacyCategory = (track: unknown) => ({ research: "theory", product: "product", kaggle: "kaggle", general: null }[String(track)] ?? null);
    const items = world.resources.map(item => item.category_id === undefined
      ? { ...item, category_id: legacyCategory(item.track) }
      : item).filter(item =>
      ((auth && Boolean(world.profile.is_admin)) || item.status === "published") &&
      (!search.get("status") || item.status === search.get("status")) &&
      (!search.get("track") || item.track === search.get("track")) &&
      (!search.get("type") || item.type === search.get("type")) &&
      (!search.get("event_id") || item.event_id === search.get("event_id")) &&
      (!q || [item.title, item.description, ...(item.tags as string[])].join(" ").toLowerCase().includes(q)));
    return ok({ resources: items, total: items.length });
  }
  const eventResourcesMatch = path.match(/^\/learning-resources\/for-event\/([^/]+)$/);
  if (eventResourcesMatch && method === "GET") {
    const event = world.events.find(item => item.id === eventResourcesMatch[1]);
    if (!event) return fail(404, "Event not found");
    const ids = ((event.resources as Record<string, unknown> | undefined)?.learning_resource_ids ?? []) as string[];
    const resources = ids.flatMap(id => {
      const resource = world.resources.find(item => item.id === id);
      return resource && ((auth && Boolean(world.profile.is_admin)) || resource.status === "published") ? [resource] : [];
    });
    return ok({ resources, total: resources.length });
  }
  if (path === "/learning-resources" && method === "POST") {
    const payload = body as Record<string, unknown>;
    const event = world.events.find(item => item.id === payload.event_id);
    const created = {
      description: "", tags: [], track: "general", type: "other", status: "published", ...payload,
      id: `lr-${world.resources.length + 1}`, event_title: event?.title ?? null,
    };
    world.resources.push(created);
    return route.fulfill({ status: 201, json: created });
  }
  const eventSave = path.match(/^\/learning-resources\/from-event\/([^/]+)$/);
  if (eventSave && method === "POST") {
    const event = world.events.find(item => item.id === eventSave[1]);
    if (!event) return fail(404, "Event not found");
    const links = (event.resources ?? {}) as Record<string, string | null>;
    const result = { created: [] as Record<string, unknown>[], already_saved: [] as string[], skipped: [] as string[] };
    for (const [field, type, label] of [["recording_url", "recording", "recording"], ["slides_url", "slides", "slides"], ["writeup_url", "article", "write-up"]]) {
      const url = links[field];
      if (!url) continue;
      if (!/^https?:\/\/[^/]/.test(url)) { result.skipped.push(field); continue; }
      const id = `lr_evt_${event.id}_${type}`;
      if (world.resources.some(item => item.id === id)) { result.already_saved.push(field); continue; }
      const created = {
        id, title: `${event.title}: ${label}`, url, description: "", track: "research", type, tags: [],
        category_id: "theory", event_id: event.id, event_title: event.title, status: "published",
      };
      world.resources.push(created);
      result.created.push(created);
    }
    return ok(result);
  }
  const resourceMatch = path.match(/^\/learning-resources\/([^/]+)$/);
  if (resourceMatch) {
    const index = world.resources.findIndex(item => item.id === resourceMatch[1]);
    if (index < 0) return fail(404, "Learning resource not found");
    if (method === "PUT") {
      world.resources[index] = { ...world.resources[index], ...(body as object) };
      return ok(world.resources[index]);
    }
    if (method === "DELETE") {
      world.resources.splice(index, 1);
      return ok({ message: "deleted" });
    }
  }

  return fail(404, `Unmocked API route: ${method} ${path}`);
}

/** Fulfils Firebase's own network calls so no request leaves the machine. */
async function mockFirebase(page: Page, world: World) {
  await page.route("https://securetoken.googleapis.com/**", route =>
    route.fulfill({
      json: {
        access_token: world.token,
        id_token: world.token,
        refresh_token: "e2e-refresh",
        expires_in: "3600",
        token_type: "Bearer",
        user_id: world.profile.id,
        project_id: "e2e",
      },
    }),
  );
  await page.route("https://identitytoolkit.googleapis.com/**", route =>
    route.fulfill({
      json: {
        users: [
          {
            localId: String(world.profile.id),
            email: String(world.profile.email),
            emailVerified: true,
            displayName: String(world.profile.full_name),
            providerUserInfo: [
              { providerId: "google.com", rawId: String(world.profile.id), email: String(world.profile.email) },
            ],
            validSince: "0",
            lastLoginAt: String(Date.parse(fixture.NOW_ISO)),
            createdAt: String(Date.parse(fixture.NOW_ISO)),
          },
        ],
      },
    }),
  );
  await page.route("https://www.googleapis.com/**", route => route.fulfill({ json: {} }));
}

/**
 * Writes a Firebase session into IndexedDB.
 *
 * Firebase reads its persisted user from `firebaseLocalStorageDb` before it
 * makes any network call, so this is what makes the app believe a member is
 * signed in. The page must already be on the app origin.
 */
export async function signIn(page: Page, world: World) {
  const now = Date.parse(fixture.NOW_ISO);
  const user = {
    uid: String(world.profile.id),
    email: String(world.profile.email),
    emailVerified: true,
    displayName: String(world.profile.full_name),
    isAnonymous: false,
    providerData: [
      {
        providerId: "google.com",
        uid: String(world.profile.id),
        displayName: String(world.profile.full_name),
        email: String(world.profile.email),
        photoURL: null,
        phoneNumber: null,
      },
    ],
    stsTokenManager: {
      refreshToken: "e2e-refresh",
      accessToken: world.token,
      expirationTime: now + 3_600_000,
    },
    createdAt: String(now),
    lastLoginAt: String(now),
    apiKey: FIREBASE_API_KEY,
    appName: "[DEFAULT]",
  };

  await page.evaluate(
    async ({ user, key }) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("firebaseLocalStorageDb", 1);
        open.onupgradeneeded = () =>
          open.result.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("firebaseLocalStorage", "readwrite");
          tx.objectStore("firebaseLocalStorage").put({ fbase_key: key, value: user });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { user, key: `firebase:authUser:${FIREBASE_API_KEY}:[DEFAULT]` },
  );
}

/** Replaces the stored access token, which is how the app sees a refresh. */
export async function rotateToken(page: Page, world: World, next: string) {
  world.token = next;
  await page.evaluate(
    async ({ key, next }) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("firebaseLocalStorageDb", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("firebaseLocalStorage", "readwrite");
          const store = tx.objectStore("firebaseLocalStorage");
          const read = store.get(key);
          read.onsuccess = () => {
            read.result.value.stsTokenManager.accessToken = next;
            read.result.value.stsTokenManager.expirationTime = Date.now() + 3_600_000;
            store.put(read.result);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { key: `firebase:authUser:${FIREBASE_API_KEY}:[DEFAULT]`, next },
  );
}

export type AppFixture = {
  world: World;
  /** Page errors and failed console messages seen so far. */
  problems: string[];
  /** Signs a member in and lands on the given path. */
  enter: (path?: string) => Promise<void>;
};

export const test = base.extend<{ app: AppFixture }>({
  app: async ({ page }, use) => {
    const world = freshWorld();
    const problems: string[] = [];

    page.on("pageerror", error => problems.push(`pageerror: ${error.message}`));
    page.on("console", message => {
      if (message.type() !== "error") return;
      const text = message.text();
      // React's devtools notice is not a defect. Neither is the browser's own
      // log line for a response the test deliberately failed — the point of an
      // outage test is that the UI copes, and the console entry is unavoidable.
      if (/Download the React DevTools/.test(text)) return;
      if (/Failed to load resource/.test(text)) return;
      problems.push(`console: ${text}`);
    });

    await page.clock.setFixedTime(new Date(fixture.NOW_ISO));
    await mockFirebase(page, world);
    await page.route(`${API_BASE}/**`, route => handleApi(route, world));

    const enter = async (path = "/dashboard") => {
      await page.goto("/");
      await signIn(page, world);
      await page.waitForTimeout(50);
      await page.goto(path);
    };

    await use({ world, problems, enter });
  },
});

export { expect };
export const data = fixture;

/** Fails when the document scrolls sideways at the current viewport. */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "horizontal overflow in pixels").toBeLessThanOrEqual(1);
}
