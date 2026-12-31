import type { MetadataRoute } from "next";
import { fetchPublicPublications } from "@/lib/publications";

function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) {
    return raw.startsWith("http://") || raw.startsWith("https://")
      ? raw.replace(/\/$/, "")
      : `https://${raw.replace(/\/$/, "")}`;
  }
  return "https://reinforce-sst.com";
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getSiteUrl();
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1.0 },
    { url: `${base}/tracks`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${base}/projects`, changeFrequency: "daily", priority: 0.8 },
    { url: `${base}/articles`, changeFrequency: "daily", priority: 0.9 },
    { url: `${base}/research`, changeFrequency: "daily", priority: 0.9 },
  ];

  const [articles, research] = await Promise.all([
    fetchPublicPublications({ kind: "article", page: 1, pageSize: 50, revalidate: 300 }),
    fetchPublicPublications({ kind: "research_paper", page: 1, pageSize: 50, revalidate: 300 }),
  ]);

  const articleRoutes: MetadataRoute.Sitemap = articles.items.map((item) => ({
    url: `${base}/articles/${item.slug}`,
    lastModified: item.published_at ?? item.created_at ?? undefined,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  const researchRoutes: MetadataRoute.Sitemap = research.items.map((item) => ({
    url: `${base}/research/${item.slug}`,
    lastModified: item.published_at ?? item.created_at ?? undefined,
    changeFrequency: "monthly",
    priority: 0.85,
  }));

  return [...staticRoutes, ...articleRoutes, ...researchRoutes];
}
