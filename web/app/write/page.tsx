import type { Metadata } from "next";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";
import PublicationEditor from "@/components/articles/PublicationEditor";
import type { ArticleKind } from "@/lib/publications";

export const metadata: Metadata = {
  title: "Write",
  description: "Publish an article or submit research work to Reinforce.",
  robots: { index: false, follow: false },
};

export default async function WritePage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const { kind } = await searchParams;
  const initialKind: ArticleKind = kind === "research_paper" ? "research_paper" : "article";

  return (
    <>
      <SiteNav />
      <main>
        <PublicationEditor initialKind={initialKind} />
      </main>
      <SiteFooter />
    </>
  );
}
