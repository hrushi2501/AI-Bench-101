import { LibraryIndex } from "@/components/library";

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  return <LibraryIndex library="skills" query={typeof q === "string" ? q : undefined} />;
}
