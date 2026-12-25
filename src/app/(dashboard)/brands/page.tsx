import { Brands } from "@/components/brands/brands-switch";

/** Route shell only. Auth + Brand Visual rollout gating live in layout.tsx;
 * every interactive surface is a client island under ./_components
 * and, for the new look, src/components/brands. */
export default function BrandLibraryPage() {
  return <Brands />;
}
