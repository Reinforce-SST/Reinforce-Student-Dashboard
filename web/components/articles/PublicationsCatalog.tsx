"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { isSstEmail } from "@/lib/auth-flow";
import { useAuth } from "@/lib/useAuth";
import {
  isSafeHttpUrl,
  publicationsApi,
  type ArticleKind,
  type PaperCategory,
  type PublicationSummary,
} from "@/lib/publications";
import AuthorChip from "./AuthorChip";
import {
  CloseIcon,
  CommentIcon,
  detectPlatform,
  HeartIcon,
  PlatformIcon,
  SearchIcon,
} from "./PlatformIcons";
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

type SortMode = "latest" | "likes" | "views";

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
  const { user } = useAuth();
  const canPublish = Boolean(user && isSstEmail(user.email));

  const [items, setItems] = useState<PublicationSummary[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [page, setPage] = useState(1);

  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [paperType, setPaperType] = useState<PaperCategory | "all">("all");
  const [sortBy, setSortBy] = useState<SortMode>("latest");
  const [loading, setLoading] = useState(false);

  const mountedRef = useRef(false);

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

  // Live debounced search
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const handle = window.setTimeout(() => {
      void fetchFiltered({ nextSearch: search, nextPage: 1 });
    }, 300);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const sortedItems = useMemo(() => {
    const copy = [...items];
    if (sortBy === "likes") {
      copy.sort((a, b) => b.stats.upvote_count - a.stats.upvote_count);
    } else if (sortBy === "views") {
      copy.sort((a, b) => b.stats.view_count - a.stats.view_count);
    }
    return copy;
  }, [items, sortBy]);

  const hasActiveFilter = Boolean(search.trim() || activeTag || (isResearch && paperType !== "all"));
  const showFeatured = !hasActiveFilter && page === 1 && sortBy === "latest" && sortedItems.length >= 2;
  const featuredItem = showFeatured ? sortedItems[0] : null;
  const gridItems = showFeatured ? sortedItems.slice(1) : sortedItems;

  function renderCard(item: PublicationSummary, featured = false) {
    const extLinks = (item.external_links ?? []).filter((l) => isSafeHttpUrl(l.url)).slice(0, 3);
    return (
      <li key={item.id} className={featured ? styles.featuredCard : styles.card}>
        {item.cover_image_url && isSafeHttpUrl(item.cover_image_url) && (
          <Link
            href={`${basePath}/${item.slug}`}
            className={featured ? styles.featuredCoverLink : styles.coverLink}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.cover_image_url}
              alt={item.title}
              className={styles.cardCover}
              loading={featured ? "eager" : "lazy"}
            />
          </Link>
        )}

        <div className={styles.cardBody}>
          <div className={`mono ${styles.cardMetaTop}`}>
            <div className={styles.metaLeft}>
              {isResearch ? (
                <span className={styles.kindBadge}>
                  {item.paper?.paper_type === "preprint" ? "Preprint" : "Paper"}
                </span>
              ) : (
                <span className={styles.readingBadge}>{item.reading_time_minutes} min read</span>
              )}
              {featured && <span className={styles.featuredLabel}>Latest</span>}
            </div>
            {item.published_at && <span>{formatDate(item.published_at)}</span>}
          </div>

          <Link href={`${basePath}/${item.slug}`}>
            <h2 className={featured ? styles.featuredTitle : styles.cardTitle}>{item.title}</h2>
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

          {extLinks.length > 0 && (
            <div className={styles.cardLinks}>
              {extLinks.map((link, idx) => (
                <a
                  key={`${link.url}-${idx}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.cardLinkPill}
                >
                  <PlatformIcon platform={detectPlatform(link.url, link.label)} size={12} />
                  <span>{link.label}</span>
                </a>
              ))}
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
              <span className={styles.statInline}>
                <HeartIcon size={13} /> {item.stats.upvote_count}
              </span>
              <span className={styles.statInline}>
                <CommentIcon size={13} /> {item.stats.comment_count}
              </span>
            </span>
          </div>
        </div>
      </li>
    );
  }

  return (
    <section className={styles.catalogWrap}>
      <div className="page">
        <div className={styles.controlsBar}>
          <div className={styles.searchBox}>
            <SearchIcon size={16} className={styles.searchIcon} />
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
            {search && (
              <button
                type="button"
                className={styles.clearSearchBtn}
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <CloseIcon size={14} />
              </button>
            )}
          </div>

          <div className={styles.controlsRight}>
            <select
              className={styles.sortSelect}
              aria-label="Sort publications"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
            >
              <option value="latest">Latest</option>
              <option value="likes">Most Liked</option>
              <option value="views">Most Viewed</option>
            </select>

            {canPublish && (
              <Link
                href={isResearch ? "/write?kind=research_paper" : "/write?kind=article"}
                className={styles.writeCta}
              >
                {isResearch ? "+ Submit Research" : "+ Write an Article"}
              </Link>
            )}
          </div>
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
                {cat === "all" ? "All Research" : cat === "paper" ? "Published Papers" : "Preprints"}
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
            {hasActiveFilter && (
              <button
                type="button"
                className={styles.clearFiltersBtn}
                onClick={() => {
                  setSearch("");
                  setActiveTag(null);
                  setPaperType("all");
                  void fetchFiltered({ nextSearch: "", nextTag: null, nextPaperType: "all", nextPage: 1 });
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className={styles.skeletonGrid} aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className={styles.skeletonCard} />
            ))}
          </div>
        ) : sortedItems.length === 0 ? (
          <div className={styles.emptyBox}>
            <p className={styles.empty}>
              {isResearch
                ? "No published research work matches your filter yet."
                : "No published articles match your filter yet."}
            </p>
            {canPublish && (
              <Link
                href={isResearch ? "/write?kind=research_paper" : "/write?kind=article"}
                className={styles.writeCta}
              >
                {isResearch ? "Submit the first paper" : "Write the first article"}
              </Link>
            )}
          </div>
        ) : (
          <>
            <p className={`mono ${styles.resultCount}`}>
              Showing {sortedItems.length} of {total} {isResearch ? "research posts" : "articles"}
            </p>

            {featuredItem && (
              <ul className={styles.featuredWrap}>{renderCard(featuredItem, true)}</ul>
            )}

            <ul className={styles.grid}>
              {gridItems.map((item) => renderCard(item, false))}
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
