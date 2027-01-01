import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LinkPage } from "@/components/links/link-page";
import { FLAGS } from "@/lib/flags";
import { linkPreview } from "@/lib/links/preview";
import { readPreview } from "@/lib/links/server";

type Props = { params: Promise<{ id: string }> };

// Next makes it absolute with Vercel's own domain variables, never with the request's Host.
const IMAGE = { url: "/og/request-link.png", width: 1200, height: 630, alt: "Ruma" };

/** What chats show. They keep a copy: the page itself always has the real state. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if (!FLAGS.requestLinks) return {};
  const preview = await readPreview((await params).id);
  const { title, description } = linkPreview(preview?.link ?? null, preview?.language ?? "es");
  return {
    title,
    // Null, or the app's own description would show instead.
    description: description ?? null,
    robots: { index: false },
    openGraph: { type: "website", siteName: "Ruma", title, description, images: [IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [IMAGE] },
  };
}

export default async function RequestLinkPage({ params }: Props) {
  if (!FLAGS.requestLinks) notFound();
  const { id } = await params;
  return <LinkPage key={id} id={id} />;
}
