import type { Metadata } from "next";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";
import PublicationEditor from "@/components/articles/PublicationEditor";

export const metadata: Metadata = {
  title: "Edit Publication",
  robots: { index: false, follow: false },
};

export default async function EditWritePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <>
      <SiteNav />
      <main>
        <PublicationEditor editId={id} />
      </main>
      <SiteFooter />
    </>
  );
}
