"use client";

import Link from "next/link";
import { useAuth } from "@/lib/useAuth";
import styles from "./Publications.module.css";

export default function EditPostButton({
  blogId,
  authorUid,
}: {
  blogId: string;
  authorUid: string;
}) {
  const { user } = useAuth();
  if (!user || user.uid !== authorUid) return null;
  return (
    <Link href={`/write/${blogId}`} className={styles.backLink}>
      Edit post →
    </Link>
  );
}
