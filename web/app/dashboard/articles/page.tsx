import Link from "next/link";
import styles from "./PublicationsHub.module.css";

export const metadata = { title: "Publications" };

export default function DashboardPublicationsPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Publications</h1>
        <p>
          Articles and research papers now live on the public Reinforce site so
          anyone can read and discover them via search.
        </p>
      </header>

      <div className={styles.grid}>
        <section className={styles.card}>
          <span className={styles.eyebrow}>Public · /articles</span>
          <h2>Articles &amp; Blogs</h2>
          <p>
            Technical deep dives, tutorials, and interactive ML visualizers.
            Signed-in SST members can publish directly.
          </p>
          <div className={styles.actions}>
            <Link href="/articles" className={styles.primary}>
              Browse Articles ↗
            </Link>
            <Link href="/write?kind=article" className={styles.secondary}>
              + Write an Article
            </Link>
          </div>
        </section>

        <section className={styles.card}>
          <span className={styles.eyebrow}>Public · /research</span>
          <h2>Research Archive</h2>
          <p>
            Peer-reviewed papers and preprints from Reinforce members.
            Submissions are reviewed by admins before going live.
          </p>
          <div className={styles.actions}>
            <Link href="/research" className={styles.primary}>
              Browse Research ↗
            </Link>
            <Link href="/write?kind=research_paper" className={styles.secondary}>
              + Submit Research
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
