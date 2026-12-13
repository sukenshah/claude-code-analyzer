import { PlansView } from "@/components/plans/PlansView";

export const dynamic = "force-dynamic";

export default async function PlanDetailPage({ params }: { params: Promise<{ filename: string }> }) {
  const { filename } = await params;
  return <PlansView selected={filename} />;
}
