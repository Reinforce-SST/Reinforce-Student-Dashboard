import type { Metadata } from "next";
import PageHero from "@/components/PageHero";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import PublicationsCatalog from "@/components/articles/PublicationsCatalog";
import { fetchPublicPublications } from "@/lib/publications";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Articles",
  description:
    "Technical articles, deep dives, interactive ML visualizers, and engineering write-ups by members of Reinforce at Scaler School of Technology.",
  alternates: { canonical: "/articles" },
  openGraph: {
    title: "Articles · Reinforce",
    description:
      "Technical articles, deep dives, and interactive ML visualizers written by Reinforce members.",
    type: "website",
  },
};

export default async function ArticlesPage({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string; search?: string }>;
}) {
  const { tag, search } = await searchParams;
  const data = await fetchPublicPublications({
    kind: "article",
    tag,
    search,
    page: 1,
    pageSize: 18,
    revalidate,
  });

  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          index="03"
          eyebrow="Articles & Blogs"
          title={<>Notes from the <em>build log.</em></>}
          lede="Technical deep dives, tutorials, post-mortems, and interactive ML visualizers written by students at Scaler School of Technology."
        />
        <PublicationsCatalog
          kind="article"
          initialItems={data.items}
          initialTotal={data.total}
          initialHasMore={data.has_more}
        />
      </main>
      <SiteFooter />
    </>
  );
}
