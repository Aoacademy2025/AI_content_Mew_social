import { ClipGate } from "@/components/clip/clip-gate";

/** The edit page of a finished clip (redesign step 4), optionally `?t=<seconds>`. */
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ClipGate projectId={projectId} page="edit" />;
}
