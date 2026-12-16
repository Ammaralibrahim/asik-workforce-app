export default function CalendarLoading() {
  return (
    <div className="space-y-4">
      <div className="h-36 animate-pulse rounded-lg border border-white/[0.08] bg-[#111318]" />
      <div className="grid grid-cols-7 gap-2 rounded-lg border border-white/[0.08] bg-[#111318] p-4">
        {Array.from({ length: 35 }).map((_, idx) => (
          <div
            key={idx}
            className="h-24 animate-pulse rounded-md border border-white/[0.05] bg-[#161920]"
          />
        ))}
      </div>
    </div>
  );
}
