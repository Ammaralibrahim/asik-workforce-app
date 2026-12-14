import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center p-6 text-center">
      <div className="w-full max-w-md rounded-lg border border-white/[0.08] bg-[#111318] p-8 shadow-2xl">
        <span className="font-mono-tabular text-xs font-semibold uppercase tracking-wider text-violet-400">
          404 Error
        </span>
        <h2 className="font-display mt-2 text-lg font-bold text-zinc-100">
          Page Not Found
        </h2>
        <p className="mt-2 text-xs text-zinc-400">
          The requested operational resource could not be found or has been moved.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 transition-colors"
          >
            Return to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
