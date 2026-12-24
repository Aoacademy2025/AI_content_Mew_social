import { ClipGate } from "@/components/clip/clip-gate";

/** A finished clip (redesign step 4). Who may see it is decided where its answers come from. */
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ClipGate projectId={projectId} page="finished" />;
}
