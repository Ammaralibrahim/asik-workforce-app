import { MachineryHistoryView } from '@/components/machinery/MachineryHistoryView';

export default async function MachineryHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MachineryHistoryView machineryId={id} />;
}
