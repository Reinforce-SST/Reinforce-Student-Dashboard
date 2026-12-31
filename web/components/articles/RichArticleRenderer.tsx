import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import "katex/dist/katex.min.css";
import CodeBlock from "./CodeBlock";
import InteractiveEmbed from "./InteractiveEmbed";
import styles from "./RichArticleRenderer.module.css";

/**
 * Strict HTML sanitization schema for author-written Markdown + safe inline HTML.
 *
 * Runs AFTER `rehype-raw` and BEFORE `rehype-katex` / `rehype-highlight`.
 * Explicitly allows safe semantic HTML (`details`, `summary`, `figure`,
 * `figcaption`, `kbd`, `mark`, `sup`, `sub`, `abbr`, `table`) while stripping
 * `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<style>`, and all
 * `on*` event attributes. Only http(s) and mailto protocols are permitted.
 */
const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "details",
    "summary",
    "figure",
    "figcaption",
    "kbd",
    "mark",
    "abbr",
    "sup",
    "sub",
    "section",
  ],
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ["className", /^language-[a-z0-9_+-]+$/i, "math-inline", "math-display"],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", "math-inline", "math-display"],
    ],
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ["className", "math-display"],
    ],
    details: ["open"],
    abbr: ["title"],
    img: ["src", "alt", "title", "width", "height", "loading"],
    a: ["href", "title"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
};

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 64);
}

export type TocEntry = { id: string; text: string; level: 2 | 3 };

/** Extract H1/H2/H3 markdown headings (shifted to h2/h3 in the article body) for the sticky TOC. */
export function extractToc(markdown: string): TocEntry[] {
  const entries: TocEntry[] = [];
  let inFence = false;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (!match) continue;
    const rawLevel = match[1].length;
    const text = match[2].replace(/\s+#+\s*$/, "").trim();
    const id = slugifyHeading(text);
    if (!id) continue;
    entries.push({ id, text, level: rawLevel <= 2 ? 2 : 3 });
  }
  return entries;
}

function extractText(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

const shift = (level: 2 | 3 | 4 | 5 | 6) => {
  const Heading = `h${level}` as const;
  return function ShiftedHeading({ children }: { children?: React.ReactNode }) {
    const id = level <= 3 ? slugifyHeading(extractText(children)) : undefined;
    return <Heading id={id || undefined}>{children}</Heading>;
  };
};

const components: Components = {
  h1: shift(2),
  h2: shift(3),
  h3: shift(4),
  h4: shift(5),
  h5: shift(6),
  h6: shift(6),
  a: ({ href, children }) => {
    const isExternal = typeof href === "string" && /^https?:\/\//i.test(href);
    return isExternal ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    ) : (
      <a href={href}>{children}</a>
    );
  },
  img: ({ src, alt, title }) => {
    const cleanSrc = typeof src === "string" ? src.trim() : "";
    if (!cleanSrc) return null;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- authors link images from arbitrary hosts.
      <img
        src={cleanSrc}
        alt={alt ?? ""}
        title={title}
        loading="lazy"
      />
    );
  },
  table: ({ children }) => (
    <div className={styles.tableScroll}>
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => {
    const child = React.Children.toArray(children)[0];
    if (
      React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)
    ) {
      const cls = typeof child.props.className === "string" ? child.props.className : "";
      const rawCode = extractText(child.props.children);
      if (/\blanguage-html-embed\b/.test(cls)) {
        return <InteractiveEmbed code={rawCode} />;
      }
      const langMatch = cls.match(/language-([a-z0-9_+-]+)/i);
      return (
        <CodeBlock language={langMatch?.[1]} rawCode={rawCode}>
          {children}
        </CodeBlock>
      );
    }
    return <pre>{children}</pre>;
  },
};

export default function RichArticleRenderer({ content }: { content: string }) {
  return (
    <div className={styles.prose}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, SANITIZE_SCHEMA],
          rehypeKatex,
          [rehypeHighlight, { detect: false, ignoreMissing: true }],
        ]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
