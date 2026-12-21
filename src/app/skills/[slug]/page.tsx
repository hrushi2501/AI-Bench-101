import { LibraryDetail } from "@/components/library";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <LibraryDetail library="skills" slug={(await params).slug} />;
}
