import { LoadingState } from '@/components/ui/DataStates';

export default function ActivityLogLoading() {
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-4">
        <div className="h-3.5 w-40 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-7 w-56 animate-pulse rounded bg-white/[0.08]" />
      </div>
      <LoadingState rows={7} />
    </div>
  );
}
