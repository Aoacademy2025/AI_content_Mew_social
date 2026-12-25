import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getStyleCommunityDetail } from "@/lib/style-community.server";
import {
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";
import { StyleCommunityDetailClient } from "@/components/style-community/StyleCommunityDetailClient";
import { StyleSwitch } from "@/components/style-community/styles-switch";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { item } = await getStyleCommunityDetail({ slug });
  if (!item) {
    return { title: "ไม่พบสไตล์ | HERO AI Creator Studio" };
  }
  return {
    title: `${item.thaiTitle} — คลังสไตล์ตัดต่อ | HERO AI Creator Studio`,
    description: item.tagline,
    openGraph: {
      title: `${item.thaiTitle} — HERO AI Creator Studio`,
      description: item.tagline,
      ...(item.previewPosterUrl ? { images: [item.previewPosterUrl] } : {}),
      type: "article",
    },
  };
}

export default async function StyleCommunityDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, query, userId] = await Promise.all([
    params,
    searchParams,
    resolveOptionalStyleViewerUserId(),
  ]);

  const { item, constituents, viewer } = await getStyleCommunityDetail({
    slug,
    userId,
  });

  if (!item) {
    notFound();
  }

  const autoApply = query.autoApply === "1";

  const person = toPublicStyleViewerInfo(viewer);
  const Detail = person.authenticated ? StyleSwitch : StyleCommunityDetailClient;

  return (
    <Detail
      key={JSON.stringify([slug, autoApply, !!userId, item.access?.canApply])}
      item={item}
      constituents={constituents}
      viewer={person}
      autoApply={autoApply}
      initialExample={typeof query.example === "string" ? query.example : undefined}
    />
  );
}
