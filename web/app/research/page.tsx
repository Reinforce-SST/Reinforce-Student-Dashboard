import type { Metadata } from "next";
import PageHero from "@/components/PageHero";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import PublicationsCatalog from "@/components/articles/PublicationsCatalog";
import { fetchPublicPublications, type PaperCategory } from "@/lib/publications";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Research",
  description:
    "Peer-reviewed papers, preprints, and research write-ups from Reinforce — the AI/ML club at Scaler School of Technology.",
  alternates: { canonical: "/research" },
  openGraph: {
    title: "Research · Reinforce",
    description:
      "Published papers, preprints, and AI/ML research work by Reinforce members at SST.",
    type: "website",
  },
};

export default async function ResearchPage({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string; search?: string; category?: string }>;
}) {
  const { tag, search, category } = await searchParams;
  const paperType: PaperCategory | undefined =
    category === "paper" || category === "preprint" ? category : undefined;

  const data = await fetchPublicPublications({
    kind: "research_paper",
    paperType,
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
          index="04"
          eyebrow="Research Archive"
          title={<>Papers, preprints, <em>open inquiry.</em></>}
          lede="Reviewed research papers and preprints authored by Reinforce students. Every submission is reviewed before publication."
        />
        <PublicationsCatalog
          kind="research_paper"
          initialItems={data.items}
          initialTotal={data.total}
          initialHasMore={data.has_more}
        />
      </main>
      <SiteFooter />
    </>
  );
}
