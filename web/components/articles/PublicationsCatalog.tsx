"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  isSafeHttpUrl,
  publicationsApi,
  type ArticleKind,
  type PaperCategory,
  type PublicationSummary,
} from "@/lib/publications";
import AuthorChip from "./AuthorChip";
import styles from "./Publications.module.css";

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function PublicationsCatalog({
  kind,
  initialItems,
  initialTotal,
  initialHasMore,
}: {
  kind: ArticleKind;
  initialItems: PublicationSummary[];
  initialTotal: number;
  initialHasMore: boolean;
}) {
  const isResearch = kind === "research_paper";
  const basePath = isResearch ? "/research" : "/articles";

  const [items, setItems] = useState<PublicationSummary[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [page, setPage] = useState(1);

  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [paperType, setPaperType] = useState<PaperCategory | "all">("all");
  const [loading, setLoading] = useState(false);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const t of item.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([tag]) => tag);
  }, [items]);

  async function fetchFiltered(opts: {
    nextSearch?: string;
    nextTag?: string | null;
    nextPaperType?: PaperCategory | "all";
    nextPage?: number;
  }) {
    const s = opts.nextSearch ?? search;
    const t = opts.nextTag !== undefined ? opts.nextTag : activeTag;
    const pt = opts.nextPaperType ?? paperType;
    const p = opts.nextPage ?? 1;

    setLoading(true);
    try {
      const res = await publicationsApi.list({
        kind,
        paperType: isResearch && pt !== "all" ? pt : undefined,
        tag: t ?? undefined,
        search: s.trim() || undefined,
        page: p,
        pageSize: 18,
      });
      setItems(res.items);
      setTotal(res.total);
      setHasMore(res.has_more);
      setPage(res.page);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className={styles.catalogWrap}>
      <div className="page">
        <div className={styles.controlsBar}>
          <form
            className={styles.searchForm}
            onSubmit={(e) => {
              e.preventDefault();
              void fetchFiltered({ nextPage: 1 });
            }}
          >
            <input
              type="search"
              className={styles.searchInput}
              placeholder={
                isResearch
                  ? "Search papers, preprints, authors, venues, tags…"
                  : "Search articles, topics, authors, tags…"
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="submit" className={styles.searchBtn}>
              Search
            </button>
          </form>

          <Link
            href={isResearch ? "/write?kind=research_paper" : "/write?kind=article"}
            className={styles.writeCta}
          >
            {isResearch ? "+ Submit Research" : "+ Write an Article"}
          </Link>
        </div>

        {isResearch && (
          <div className={styles.categoryTabs} role="tablist" aria-label="Research category">
            {(["all", "paper", "preprint"] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={paperType === cat}
                className={`${styles.catTab} ${paperType === cat ? styles.catTabActive : ""}`}
                onClick={() => {
                  setPaperType(cat);
                  void fetchFiltered({ nextPaperType: cat, nextPage: 1 });
                }}
              >
                {cat === "all" ? "All Research" : cat === "paper" ? "Papers" : "Preprints"}
              </button>
            ))}
          </div>
        )}

        {allTags.length > 0 && (
          <div className={styles.tagBar} aria-label="Filter by tag">
            <button
              type="button"
              className={`${styles.tagPill} ${activeTag === null ? styles.tagPillActive : ""}`}
              onClick={() => {
                setActiveTag(null);
                void fetchFiltered({ nextTag: null, nextPage: 1 });
              }}
            >
              All tags
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`${styles.tagPill} ${activeTag === tag ? styles.tagPillActive : ""}`}
                onClick={() => {
                  const next = activeTag === tag ? null : tag;
                  setActiveTag(next);
                  void fetchFiltered({ nextTag: next, nextPage: 1 });
                }}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <p className={styles.empty}>Loading…</p>
        ) : items.length === 0 ? (
          <div className={styles.emptyBox}>
            <p className={styles.empty}>
              {isResearch
                ? "No published research work matches your filter yet."
                : "No published articles match your filter yet."}
            </p>
            <Link
              href={isResearch ? "/write?kind=research_paper" : "/write?kind=article"}
              className={styles.writeCta}
            >
              {isResearch ? "Submit the first paper" : "Write the first article"}
            </Link>
          </div>
        ) : (
          <>
            <p className={`mono ${styles.resultCount}`}>
              Showing {items.length} of {total} {isResearch ? "research posts" : "articles"}
            </p>
            <ul className={styles.grid}>
              {items.map((item) => (
                <li key={item.id} className={styles.card}>
                  {item.cover_image_url && isSafeHttpUrl(item.cover_image_url) && (
                    <Link href={`${basePath}/${item.slug}`} className={styles.coverLink}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.cover_image_url}
                        alt={item.title}
                        className={styles.cardCover}
                        loading="lazy"
                      />
                    </Link>
                  )}

                  <div className={styles.cardBody}>
                    <div className={`mono ${styles.cardMetaTop}`}>
                      {isResearch ? (
                        <span className={styles.kindBadge}>
                          {item.paper?.paper_type === "preprint" ? "Preprint" : "Paper"}
                        </span>
                      ) : (
                        <span>{item.reading_time_minutes} min read</span>
                      )}
                      {item.published_at && <span>{formatDate(item.published_at)}</span>}
                    </div>

                    <Link href={`${basePath}/${item.slug}`}>
                      <h2 className={styles.cardTitle}>{item.title}</h2>
                    </Link>

                    <p className={styles.cardSummary}>{item.summary}</p>

                    {isResearch && item.paper && (
                      <div className={styles.paperMini}>
                        <span>{item.paper.authors.join(", ")}</span>
                        {item.paper.venue && (
                          <span className={styles.venueChip}>{item.paper.venue}</span>
                        )}
                      </div>
                    )}

                    {item.tags.length > 0 && (
                      <div className={styles.cardTags}>
                        {item.tags.slice(0, 5).map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className={styles.cardTag}
                            onClick={() => {
                              setActiveTag(tag);
                              void fetchFiltered({ nextTag: tag, nextPage: 1 });
                            }}
                          >
                            #{tag}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className={styles.cardFooter}>
                      <AuthorChip
                        uid={item.author_uid}
                        name={item.author_name}
                        avatar={item.author_avatar}
                        isSst
                        className={styles.cardAuthor}
                      />
                      <span className={`mono ${styles.cardStats}`}>
                        ★ {item.stats.upvote_count} · 💬 {item.stats.comment_count}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            {(page > 1 || hasMore) && (
              <div className={styles.pagination}>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={page <= 1}
                  onClick={() => void fetchFiltered({ nextPage: page - 1 })}
                >
                  ← Previous
                </button>
                <span className="mono">Page {page}</span>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={!hasMore}
                  onClick={() => void fetchFiltered({ nextPage: page + 1 })}
                >
                  Next →
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
