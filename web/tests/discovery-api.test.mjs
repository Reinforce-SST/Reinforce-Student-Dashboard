import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../.test-build/lib/api.js";

test("discovery reads use the published endpoints without a member token", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return { ok: true, json: async () => ({ items: [], total: 0, has_more: false }) };
  };

  try {
    await api.listArticles("ml", 2);
    await api.listIdeas("agents", 1);
    assert.match(requests[0].url, /\/blogs\?page=2&page_size=20&search=ml$/);
    assert.match(requests[1].url, /\/ideas\?page=1&page_size=20&search=agents$/);
    assert.equal(requests[0].init.headers.Authorization, undefined);
    assert.equal(requests[1].init.headers.Authorization, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("idea submission and ticket status changes use member and admin authentication", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return { ok: true, json: async () => ({ id: "saved" }) };
  };

  try {
    await api.createIdea("member-token", { title: "A new project", description: "Build it", track: "research" });
    await api.adminUpdateTicketStatus("admin-token", "tkt_one", "in_progress");
    assert.match(requests[0].url, /\/ideas$/);
    assert.equal(requests[0].init.method, "POST");
    assert.equal(requests[0].init.headers.Authorization, "Bearer member-token");
    assert.match(requests[1].url, /\/tickets\/tkt_one\/status$/);
    assert.equal(requests[1].init.method, "PATCH");
    assert.equal(requests[1].init.headers.Authorization, "Bearer admin-token");
    assert.deepEqual(JSON.parse(requests[1].init.body), { status: "in_progress" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("drawing from the jar asks the server for one random approved idea", async () => {
  const originalFetch = globalThis.fetch;
  let requested;
  globalThis.fetch = async (url) => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ id: "idea-1", title: "Drawn", is_verified: true }) };
  };
  try {
    const idea = await api.randomIdea("member-token");
    assert.equal(idea.id, "idea-1");
    assert.equal(requested.pathname.endsWith("/ideas/random"), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("adminDirectory and adminExportDirectoryCsv serialize all member filters", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    if (String(url).includes("/admin-directory/export")) {
      return { ok: true, blob: async () => new Blob(["UID,Full Name\n"], { type: "text/csv" }) };
    }
    return {
      ok: true,
      json: async () => ({ items: [], total: 0, page: 1, page_size: 20, has_more: false, available_batches: [2028] }),
    };
  };

  try {
    const filters = {
      search: "alice",
      is_member: true,
      is_admin: false,
      tier: "advanced",
      is_verified: true,
      batch_year: 2028,
      track: "research",
      min_points: 50,
      max_points: 500,
      skill: "PyTorch",
      has_github: true,
      has_linkedin: false,
      sort_by: "points_desc",
      page: 2,
      page_size: 50,
    };
    await api.adminDirectory("admin-token", filters);
    await api.adminExportDirectoryCsv("admin-token", filters);

    const dirUrl = new URL(requests[0].url);
    assert.equal(dirUrl.pathname.endsWith("/users/admin-directory"), true);
    assert.equal(dirUrl.searchParams.get("search"), "alice");
    assert.equal(dirUrl.searchParams.get("is_member"), "true");
    assert.equal(dirUrl.searchParams.get("is_admin"), "false");
    assert.equal(dirUrl.searchParams.get("tier"), "advanced");
    assert.equal(dirUrl.searchParams.get("is_verified"), "true");
    assert.equal(dirUrl.searchParams.get("batch_year"), "2028");
    assert.equal(dirUrl.searchParams.get("track"), "research");
    assert.equal(dirUrl.searchParams.get("min_points"), "50");
    assert.equal(dirUrl.searchParams.get("max_points"), "500");
    assert.equal(dirUrl.searchParams.get("skill"), "PyTorch");
    assert.equal(dirUrl.searchParams.get("has_github"), "true");
    assert.equal(dirUrl.searchParams.get("has_linkedin"), "false");
    assert.equal(dirUrl.searchParams.get("sort_by"), "points_desc");
    assert.equal(dirUrl.searchParams.get("page"), "2");
    assert.equal(dirUrl.searchParams.get("page_size"), "50");

    const expUrl = new URL(requests[1].url);
    assert.equal(expUrl.pathname.endsWith("/users/admin-directory/export"), true);
    assert.equal(expUrl.searchParams.get("batch_year"), "2028");
    assert.equal(requests[1].init.headers.Authorization, "Bearer admin-token");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getUserProfilesBatch fetches uncached UIDs in one POST and serves subsequent hits from cache", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      json: async () => ({
        profiles: {
          "batch-u1": { id: "batch-u1", full_name: "Batch One", is_verified: false, skills: [], social_links: {} },
          "batch-u2": { id: "batch-u2", full_name: "Batch Two", is_verified: true, skills: [], social_links: {} },
        },
      }),
    };
  };

  try {
    const first = await api.getUserProfilesBatch("member-token", ["batch-u1", "batch-u2", "batch-u1"]);
    assert.equal(first["batch-u1"].full_name, "Batch One");
    assert.equal(first["batch-u2"].full_name, "Batch Two");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/users\/batch$/);
    assert.deepEqual(JSON.parse(calls[0].init.body), { ids: ["batch-u1", "batch-u2"] });

    const second = await api.getUserProfilesBatch("member-token", ["batch-u1", "batch-u2"]);
    assert.equal(second["batch-u2"].full_name, "Batch Two");
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
