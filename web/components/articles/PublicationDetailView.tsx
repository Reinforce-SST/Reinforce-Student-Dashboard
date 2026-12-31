import Link from "next/link";
import { isSafeHttpUrl, type PublicationDetail } from "@/lib/publications";
import AuthorChip from "./AuthorChip";
import EditPostButton from "./EditPostButton";
import { detectPlatform, PlatformIcon } from "./PlatformIcons";
import PublicationEngagement from "./PublicationEngagement";
import ReadingProgressBar from "./ReadingProgressBar";
import RichArticleRenderer, { extractToc } from "./RichArticleRenderer";
import ShareAndCiteBar from "./ShareAndCiteBar";
import styles from "./Publications.module.css";

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) {
    return raw.startsWith("http://") || raw.startsWith("https://")
      ? raw.replace(/\/$/, "")
      : `https://${raw.replace(/\/$/, "")}`;
  }
  return "https://reinforce-sst.com";
}

export default function PublicationDetailView({
  post,
}: {
  post: PublicationDetail;
}) {
  const isResearch = post.kind === "research_paper";
  const basePath = isResearch ? "/research" : "/articles";
  const canonicalUrl = `${getSiteUrl()}${basePath}/${post.slug}`;
  const toc = extractToc(post.content);
  const showToc = toc.length >= 2;
  const externalLinks = (post.external_links ?? []).filter((l) => isSafeHttpUrl(l.url));

  const jsonLd = isResearch
    ? {
        "@context": "https://schema.org",
        "@type": "ScholarlyArticle",
        headline: post.title,
        description: post.summary,
        url: canonicalUrl,
        datePublished: post.published_at ?? post.created_at ?? undefined,
        dateModified: post.updated_at ?? post.published_at ?? undefined,
        image: post.cover_image_url ?? undefined,
        author: (post.paper?.authors ?? [post.author_name || "Reinforce Member"]).map(
          (name) => ({ "@type": "Person", name }),
        ),
        publisher: {
          "@type": "Organization",
          name: "Reinforce — AI/ML Club at Scaler School of Technology",
          url: getSiteUrl(),
        },
        sameAs: [post.paper?.paper_url, ...externalLinks.map((l) => l.url)].filter(Boolean),
        keywords: post.tags.join(", "),
      }
    : {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: post.title,
        description: post.summary,
        url: canonicalUrl,
        datePublished: post.published_at ?? post.created_at ?? undefined,
        dateModified: post.updated_at ?? post.published_at ?? undefined,
        image: post.cover_image_url ?? undefined,
        author: {
          "@type": "Person",
          name: post.author_name || "Reinforce Member",
        },
        publisher: {
          "@type": "Organization",
          name: "Reinforce — AI/ML Club at Scaler School of Technology",
          url: getSiteUrl(),
        },
        sameAs: externalLinks.length ? externalLinks.map((l) => l.url) : undefined,
        keywords: post.tags.join(", "),
      };

  return (
    <>
      <ReadingProgressBar />
      <div className={showToc ? styles.detailShellWithToc : styles.detailPage}>
        <article className={styles.detailMain}>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
            }}
          />

          <div className={styles.breadcrumb}>
            <Link href={basePath} className={styles.backLink}>
              ← All {isResearch ? "Research" : "Articles"}
            </Link>
            <EditPostButton blogId={post.id} authorUid={post.author_uid} />
          </div>

          <header>
            <div className={styles.detailEyebrow}>
              {isResearch ? (
                <span className={styles.kindBadge}>
                  {post.paper?.paper_type === "preprint" ? "Preprint" : "Published Paper"}
                </span>
              ) : (
                <span className={styles.kindBadge}>Article</span>
              )}
              <span>{post.reading_time_minutes} min read</span>
              {post.published_at && (
                <>
                  <span>·</span>
                  <time dateTime={post.published_at}>{formatDate(post.published_at)}</time>
                </>
              )}
            </div>

            <h1 className={styles.detailTitle}>{post.title}</h1>
            <p className={styles.detailSummary}>{post.summary}</p>

            <div className={styles.byline}>
              <div className={styles.bylineAuthor}>
                <AuthorChip
                  uid={post.author_uid}
                  name={post.author_name}
                  avatar={post.author_avatar}
                  isSst
                  className={styles.cardAuthor}
                />
                <span className={styles.bylineHint}>Click for profile &amp; links</span>
              </div>
              <ShareAndCiteBar
                title={post.title}
                slug={post.slug}
                kind={post.kind}
                publishedAt={post.published_at}
                authors={post.paper?.authors}
                venue={post.paper?.venue}
                paperUrl={post.paper?.paper_url}
              />
            </div>

            {externalLinks.length > 0 && (
              <div className={styles.externalLinksBar} aria-label="External links">
                <span className={styles.externalLinksLabel}>
                  {isResearch ? "Resources & Links" : "Also available on"}
                </span>
                <div className={styles.externalLinksList}>
                  {externalLinks.map((link, i) => (
                    <a
                      key={`${link.url}-${i}`}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.externalPill}
                    >
                      <PlatformIcon platform={detectPlatform(link.url, link.label)} size={14} />
                      <span>{link.label}</span>
                      <span aria-hidden="true" className={styles.extArrow}>↗</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </header>

          {post.cover_image_url && isSafeHttpUrl(post.cover_image_url) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={post.cover_image_url}
              alt={post.title}
              className={styles.detailCover}
            />
          )}

          {isResearch && post.paper && (
            <section className={styles.paperCard} aria-label="Paper metadata">
              <dl>
                <dt>Category</dt>
                <dd>{post.paper.paper_type === "preprint" ? "Preprint" : "Published Paper"}</dd>
                <dt>Authors</dt>
                <dd>{post.paper.authors.join(", ")}</dd>
                {post.paper.venue && (
                  <>
                    <dt>Venue</dt>
                    <dd>{post.paper.venue}</dd>
                  </>
                )}
              </dl>
              {isSafeHttpUrl(post.paper.paper_url) && (
                <a
                  href={post.paper.paper_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.paperAction}
                >
                  <PlatformIcon platform={detectPlatform(post.paper.paper_url)} size={15} />
                  <span>
                    Read Full {post.paper.paper_type === "preprint" ? "Preprint" : "Paper"} ↗
                  </span>
                </a>
              )}
            </section>
          )}

          <RichArticleRenderer content={post.content} />

          {post.tags.length > 0 && (
            <div className={styles.detailTags} aria-label="Tags">
              {post.tags.map((tag) => (
                <Link
                  key={tag}
                  href={`${basePath}?tag=${encodeURIComponent(tag)}`}
                  className={styles.detailTagLink}
                >
                  #{tag}
                </Link>
              ))}
            </div>
          )}

          <PublicationEngagement
            blogId={post.id}
            slug={post.slug}
            initialUpvotes={post.stats.upvote_count}
            initialCommentsCount={post.stats.comment_count}
            initialViews={post.stats.view_count}
          />
        </article>

        {showToc && (
          <aside className={styles.tocAside} aria-label="Table of contents">
            <div className={styles.tocSticky}>
              <p className={styles.tocHeading}>On this page</p>
              <nav>
                <ul className={styles.tocList}>
                  {toc.map((entry) => (
                    <li
                      key={entry.id}
                      className={entry.level === 3 ? styles.tocSubItem : styles.tocItem}
                    >
                      <a href={`#${entry.id}`}>{entry.text}</a>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
