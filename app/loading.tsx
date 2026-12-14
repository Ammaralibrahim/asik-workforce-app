import { LoadingState } from '@/components/ui/DataStates';

export default function RouteLoading() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-5">
        <div className="h-3.5 w-36 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-7 w-64 animate-pulse rounded bg-white/[0.08]" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-white/[0.05]" />
      </div>
      <LoadingState rows={6} />
    </div>
  );
}
