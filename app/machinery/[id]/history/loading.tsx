import { LoadingState } from '@/components/ui/DataStates';

export default function MachineryHistoryLoading() {
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-4">
        <div className="h-3.5 w-40 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-7 w-64 animate-pulse rounded bg-white/[0.08]" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-lg border border-white/[0.08] bg-[#111318]" />
        ))}
      </div>
      <LoadingState rows={6} />
    </div>
  );
}
