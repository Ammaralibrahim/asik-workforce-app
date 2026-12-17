import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center p-4 text-center sm:p-6">
      <div className="w-full max-w-md rounded-lg border border-white/[0.08] bg-[#111318] p-6 shadow-2xl sm:p-7">
        <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-violet-400">
          404 Error
        </span>
        <h2 className="font-display mt-2 text-lg font-semibold text-zinc-100">
          Page Not Found
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
          The requested operational resource could not be found or has been moved.
        </p>
        <div className="mt-5">
          <Link
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-md bg-violet-600 px-4 text-xs font-medium text-white transition-colors hover:bg-violet-500"
          >
            Return to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
