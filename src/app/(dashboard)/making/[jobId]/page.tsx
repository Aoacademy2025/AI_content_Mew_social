import { MakingGate } from "@/components/making/making-gate";

/** The waiting page of one clip (redesign step 3). Who may see it is decided where its answers come from. */
export default async function Page({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  return <MakingGate jobId={jobId} />;
}
