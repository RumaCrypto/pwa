import { notFound } from "next/navigation";
import { LinkPage } from "@/components/links/link-page";
import { FLAGS } from "@/lib/flags";

export default async function RequestLinkPage({ params }: { params: Promise<{ id: string }> }) {
  if (!FLAGS.requestLinks) notFound();
  const { id } = await params;
  return <LinkPage key={id} id={id} />;
}
