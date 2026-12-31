"use client";

import AdminIdeaReviewPanel from "./AdminIdeaReviewPanel";
import AdminPublicationsPanel from "./AdminPublicationsPanel";
import styles from "./AdminWorkflows.module.css";

export default function AdminContentPanel({
  token,
  kind,
}: {
  token: string;
  kind: "articles" | "ideas";
}) {
  return (
    <section className={styles.panel}>
      {kind === "ideas" ? (
        <AdminIdeaReviewPanel token={token} />
      ) : (
        <AdminPublicationsPanel token={token} />
      )}
    </section>
  );
}
