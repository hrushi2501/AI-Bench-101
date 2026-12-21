import { LibraryIndex } from "@/components/library";

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  return <LibraryIndex library="coding" query={typeof q === "string" ? q : undefined} />;
}
