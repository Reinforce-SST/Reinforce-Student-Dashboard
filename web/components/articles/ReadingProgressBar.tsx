"use client";

import { useEffect, useRef } from "react";
import styles from "./ReadingProgressBar.module.css";

/**
 * Scroll-driven reading progress bar.
 * Uses native CSS `animation-timeline: scroll()` where supported, with a
 * lightweight passive scroll listener fallback only when unsupported.
 */
export default function ReadingProgressBar() {
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof CSS === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (CSS.supports("animation-timeline", "scroll()")) return;

    const el = barRef.current;
    if (!el) return;

    const update = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      el.style.transform = `scaleX(${ratio})`;
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return <div ref={barRef} className={styles.bar} aria-hidden="true" />;
}
