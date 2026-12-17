import { LoadingState } from '@/components/ui/DataStates';

export default function RouteLoading() {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-3.5">
        <div className="h-3 w-32 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-6 w-56 animate-pulse rounded bg-white/[0.08]" />
        <div className="h-3.5 w-80 max-w-full animate-pulse rounded bg-white/[0.05]" />
      </div>
      <LoadingState rows={6} />
    </div>
  );
}
