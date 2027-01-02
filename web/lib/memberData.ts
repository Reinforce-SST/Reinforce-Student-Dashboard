import { api, type EventSummaryItem } from "./api";
import type { SPGRecord } from "./spgData";
import { appCache } from "./cache";

export type SpgQueryFilters = {
  track?: string;
  status?: string;
  type?: string;
  event_id?: string;
  member_id?: string;
};

export async function loadAllSpgs(
  token: string,
  filterOrTrack?: string | SpgQueryFilters,
  force?: boolean
): Promise<SPGRecord[]> {
  const params: SpgQueryFilters =
    typeof filterOrTrack === "string" ? { track: filterOrTrack } : filterOrTrack || {};

  const sortedEntries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  const cacheKey = `spgs:all:${JSON.stringify(Object.fromEntries(sortedEntries))}`;

  return appCache.fetch(
    cacheKey,
    async () => {
      const items: SPGRecord[] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await api.listSpgs(token, { ...params, limit: 100, cursor });
        items.push(...page.items);
        if (!page.next_cursor) break;
        if (cursors.has(page.next_cursor)) throw new Error("Project group pagination did not advance.");
        cursor = page.next_cursor;
        cursors.add(cursor);
      } while (cursor);
      return items;
    },
    {
      ttl: 3 * 60 * 1000, // 3 minutes freshness
      tags: ["spgs", "dashboard"],
      force,
    }
  );
}

async function loadEventPages(
  token: string,
  opts: { cacheKey: string; tags: string[]; timeline?: "upcoming" | "past"; force?: boolean }
): Promise<EventSummaryItem[]> {
  return appCache.fetch(
    opts.cacheKey,
    async () => {
      const baseQuery = opts.timeline ? { timeline: opts.timeline, limit: 100 } : { limit: 100 };
      const first = await api.listEvents(token, { ...baseQuery, page: 1 });
      const events = [...first.events];
      for (let page = 2; events.length < first.total && page <= 20; page += 1) {
        const next = await api.listEvents(token, { ...baseQuery, page });
        if (!next.events || next.events.length === 0) break;
        events.push(...next.events);
      }
      return events;
    },
    {
      ttl: 3 * 60 * 1000,
      tags: opts.tags,
      force: opts.force,
    }
  );
}

export async function loadAllUpcomingEvents(token: string, force?: boolean): Promise<EventSummaryItem[]> {
  return loadEventPages(token, {
    cacheKey: "events:upcoming",
    tags: ["events", "dashboard"],
    timeline: "upcoming",
    force,
  });
}

export async function loadAllEvents(token: string, force?: boolean): Promise<EventSummaryItem[]> {
  return loadEventPages(token, {
    cacheKey: "events:all",
    tags: ["events"],
    force,
  });
}
