import { GuideFrame } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";
import { OldDocsLayout } from "./_components/old-docs-layout";
import { docsByCategory } from "./_content/registry";

/** The switch of the new public pages turns within a minute, as on the sign-in pages. */
export const revalidate = 60;

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  if (newHomeState() === "on") return <GuideFrame base="/docs" contents={docsByCategory}>{children}</GuideFrame>;
  return <OldDocsLayout>{children}</OldDocsLayout>;
}
