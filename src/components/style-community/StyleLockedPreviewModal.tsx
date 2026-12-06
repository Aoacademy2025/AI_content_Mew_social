"use client";

import Link from "next/link";
import { Lock, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import {
  lockReasonCopyThai,
  resourceBadgeLabel,
} from "@/components/style-community/style-community-labels";

export function StyleLockedPreviewModal({
  item,
  open,
  onClose,
  onFilterFreeOnly,
}: {
  item: Pick<
    PublicStyleCommunitySummary,
    "slug" | "thaiTitle" | "tagline" | "previewVideoUrl" | "previewPosterUrl" | "resourceBadge" | "access"
  > | null;
  open: boolean;
  onClose: () => void;
  onFilterFreeOnly?: () => void;
}) {
  if (!item) return null;
  const copy = lockReasonCopyThai(item.access?.reason);
  const pricingHref = `/pricing?source=style_community&style=${encodeURIComponent(item.slug)}`;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        className="max-w-md border sm:rounded-2xl"
        style={{
          background: "var(--ui-card-bg)",
          borderColor: "var(--ui-card-border)",
          color: "var(--ui-text-primary)",
        }}
      >
        <DialogHeader>
          <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#C4B5FD]">
            <Lock className="h-3 w-3" />
            Locked Feature Preview · PRO
          </div>
          <DialogTitle
            className="text-left text-lg"
            style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
          >
            {copy.title}
          </DialogTitle>
          <DialogDescription
            className="text-left text-xs leading-relaxed"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            {copy.body}
          </DialogDescription>
        </DialogHeader>

        <div
          className="flex items-center gap-3.5 rounded-xl border p-3"
          style={{
            background: "var(--ui-card-bg-2)",
            borderColor: "var(--ui-card-border)",
          }}
        >
          <div className="relative h-24 w-[54px] shrink-0 overflow-hidden rounded-lg bg-black/50">
            {item.previewPosterUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={item.previewPosterUrl}
                alt={item.thaiTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#181824] text-[#C4B5FD]">
                <Lock className="h-4 w-4" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p
              className="truncate text-sm font-semibold"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
            >
              {item.thaiTitle}
            </p>
            <p
              className="line-clamp-2 text-xs leading-relaxed"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              {item.tagline}
            </p>
            <span
              className="inline-block rounded-md border px-2 py-0.5 text-[10px] font-medium"
              style={{
                background: "var(--ui-btn-bg)",
                borderColor: "var(--ui-btn-border)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {resourceBadgeLabel(item.resourceBadge)}
            </span>
          </div>
        </div>

        <DialogFooter className="mt-2 flex flex-col gap-2 sm:flex-col">
          <Link
            href={pricingHref}
            onClick={onClose}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED]"
          >
            <Sparkles className="h-4 w-4" />
            อัปเกรดเป็น PRO เพื่อใช้สไตล์นี้
          </Link>
          <div className="flex items-center gap-2">
            {onFilterFreeOnly ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onFilterFreeOnly();
                }}
                className="flex-1 rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-white/5"
                style={{
                  borderColor: "var(--ui-btn-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                ดูเฉพาะสไตล์ FREE ที่ใช้ได้ทันที
              </button>
            ) : (
              <Link
                href="/styles?accessTier=FREE"
                onClick={onClose}
                className="flex flex-1 items-center justify-center rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-white/5"
                style={{
                  borderColor: "var(--ui-btn-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                ดูเฉพาะสไตล์ FREE
              </Link>
            )}
            <Link
              href={`/styles/${encodeURIComponent(item.slug)}`}
              onClick={onClose}
              className="rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-white/5"
              style={{
                borderColor: "var(--ui-btn-border)",
                color: "var(--ui-text-primary)",
              }}
            >
              ผ่าโครงสไตล์
            </Link>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
