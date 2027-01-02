"use client";

import { useMemo, useState } from "react";
import styles from "./InteractiveEmbed.module.css";

const MIN_HEIGHT = 180;
const MAX_HEIGHT = 900;
const DEFAULT_HEIGHT = 400;

/**
 * Security-hardened sandboxed HTML/CSS/JS visualizer container.
 *
 * Security invariants:
 * - `sandbox="allow-scripts"` intentionally OMITS `allow-same-origin`,
 *   `allow-top-navigation`, `allow-forms`, and `allow-popups`.
 * - The iframe runs in an opaque origin and cannot read cookies, localStorage,
 *   IndexedDB (Firebase Auth tokens), or the parent DOM.
 * - Inner CSP blocks outbound network calls (`connect-src 'none'`) and framing
 *   while allowing inline JS/CSS/Canvas/SVG for interactive ML visualizers.
 */
function parseEmbedDirectives(raw: string): {
  code: string;
  height: number;
  caption: string | null;
} {
  let height = DEFAULT_HEIGHT;
  let caption: string | null = null;
  let code = raw;

  // Optional first-line directive: <!-- height: 460; caption: Softmax temperature -->
  const match = raw.match(/^\s*<!--\s*([^>]+?)\s*-->\s*\n?/);
  if (match) {
    const body = match[1];
    const hMatch = body.match(/height\s*:\s*(\d+)/i);
    if (hMatch) {
      height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number(hMatch[1])));
    }
    const cMatch = body.match(/caption\s*:\s*([^;]+)/i);
    if (cMatch) {
      caption = cMatch[1].trim();
    }
    if (hMatch || cMatch) {
      code = raw.slice(match[0].length);
    }
  }
  return { code, height, caption };
}

function buildSrcDoc(code: string): string {
  const csp =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
    "img-src data: blob: https:; font-src data: https:; connect-src 'none'; " +
    "form-action 'none'; base-uri 'none';";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 14px;
    background: #141414;
    color: #f4f4f2;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    font-size: 14px;
    line-height: 1.5;
  }
  button, input, select { font: inherit; }
  a { color: #e5b731; }
</style>
</head>
<body>${code}</body>
</html>`;
}

export default function InteractiveEmbed({ code }: { code: string }) {
  const [reloadKey, setReloadKey] = useState(0);
  const parsed = useMemo(() => parseEmbedDirectives(code), [code]);
  const srcDoc = useMemo(() => buildSrcDoc(parsed.code), [parsed.code]);

  return (
    <figure className={styles.wrap}>
      <div className={styles.bar}>
        <span className={styles.badge}>Interactive visualizer · Sandboxed</span>
        <button
          type="button"
          className={styles.reload}
          onClick={() => setReloadKey((k) => k + 1)}
        >
          Reset
        </button>
      </div>
      <iframe
        key={reloadKey}
        title={parsed.caption ?? "Interactive article visualizer"}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        srcDoc={srcDoc}
        className={styles.frame}
        style={{ height: `${parsed.height}px` }}
      />
      {parsed.caption && (
        <figcaption className={styles.caption}>{parsed.caption}</figcaption>
      )}
    </figure>
  );
}
