import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import PublicationDetailView from "@/components/articles/PublicationDetailView";
import { fetchPublicPublication } from "@/lib/publications";

export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const post = await fetchPublicPublication(slug, revalidate);
  if (!post) {
    return { title: "Article not found", robots: { index: false, follow: false } };
  }

  return {
    title: post.title,
    description: post.summary,
    keywords: post.tags,
    alternates: { canonical: `/articles/${post.slug}` },
    openGraph: {
      type: "article",
      title: post.title,
      description: post.summary,
      publishedTime: post.published_at ?? undefined,
      modifiedTime: post.updated_at ?? undefined,
      authors: post.author_name ? [post.author_name] : undefined,
      tags: post.tags,
      images: post.cover_image_url ? [{ url: post.cover_image_url }] : undefined,
    },
    twitter: {
      card: post.cover_image_url ? "summary_large_image" : "summary",
      title: post.title,
      description: post.summary,
      images: post.cover_image_url ? [post.cover_image_url] : undefined,
    },
  };
}

export default async function ArticleDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = await fetchPublicPublication(slug, revalidate);
  if (!post) notFound();
  if (post.kind === "research_paper") {
    permanentRedirect(`/research/${post.slug}`);
  }

  return (
    <>
      <SiteNav />
      <main>
        <PublicationDetailView post={post} />
      </main>
      <SiteFooter />
    </>
  );
}
