import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import "katex/dist/katex.min.css";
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
    code: [...(defaultSchema.attributes?.code ?? []), ["className"]],
    span: [...(defaultSchema.attributes?.span ?? []), ["className"]],
    div: [...(defaultSchema.attributes?.div ?? []), ["className"]],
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

const shift = (level: 2 | 3 | 4 | 5 | 6) => {
  const Heading = `h${level}` as const;
  return function ShiftedHeading({ children }: { children?: React.ReactNode }) {
    return <Heading>{children}</Heading>;
  };
};

function extractText(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

const components: Components = {
  h1: shift(2),
  h2: shift(3),
  h3: shift(4),
  h4: shift(5),
  h5: shift(6),
  h6: shift(6),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  ),
  img: ({ src, alt, title }) => (
    // eslint-disable-next-line @next/next/no-img-element -- authors link images from arbitrary hosts.
    <img
      src={typeof src === "string" ? src : undefined}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
    />
  ),
  table: ({ children }) => (
    <div className={styles.tableScroll}>
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => {
    const child = React.Children.toArray(children)[0];
    if (
      React.isValidElement<{ className?: string; children?: React.ReactNode }>(child) &&
      typeof child.props.className === "string" &&
      /\blanguage-html-embed\b/.test(child.props.className)
    ) {
      return <InteractiveEmbed code={extractText(child.props.children)} />;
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
