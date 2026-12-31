import type { MetadataRoute } from "next";

function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) {
    return raw.startsWith("http://") || raw.startsWith("https://")
      ? raw.replace(/\/$/, "")
      : `https://${raw.replace(/\/$/, "")}`;
  }
  return "https://reinforce-sst.com";
}

export default function robots(): MetadataRoute.Robots {
  const base = getSiteUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/articles", "/research", "/tracks", "/projects"],
        disallow: ["/dashboard", "/auth", "/write"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
