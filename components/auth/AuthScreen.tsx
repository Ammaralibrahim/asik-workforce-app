'use client';

import React, { useState } from 'react';
import { Lock, ShieldCheck, AlertCircle, Database, Loader2, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/client-api';
import type { UserSession } from '@/types/domain';

export function AuthScreen({
  requiresSetup,
  dbConfigured,
  dbConnected,
  dbError,
  onAuthenticated,
  onRetryHealth,
}: {
  requiresSetup: boolean;
  dbConfigured: boolean;
  dbConnected: boolean;
  dbError?: string | null;
  onAuthenticated: (user: UserSession, permissions: string[]) => void;
  onRetryHealth: () => Promise<void> | void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryingHealth, setRetryingHealth] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!dbConfigured || !dbConnected) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b] p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-lg border border-white/[0.08] bg-[#111318] p-5 shadow-2xl sm:p-7">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold text-zinc-100 sm:text-lg">
                MongoDB Atlas Connection Required
              </h1>
              <p className="text-xs text-zinc-400">
                ASIK Workforce &amp; Machinery Management · Morning T2
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3 text-xs leading-relaxed text-zinc-400 sm:text-[13px]">
            <p>
              {!dbConfigured
                ? 'This operational system stores all workforce, attendance, distribution, and machinery records in MongoDB Atlas. The MONGODB_URI environment variable is not configured yet.'
                : 'MONGODB_URI is configured, but the server could not establish a connection to MongoDB Atlas.'}
            </p>
            {dbError ? (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {dbError}
              </div>
            ) : null}
            <div className="space-y-1.5 rounded-md border border-white/[0.08] bg-[#0c0e12] p-3.5 text-xs text-zinc-300">
              <div className="font-semibold text-zinc-100">Setup steps:</div>
              <p>1. Open AI Studio Settings → Secrets (or your deployment environment variables).</p>
              <p>
                2. Add <span className="font-mono-tabular font-semibold text-violet-300">MONGODB_URI</span> with your MongoDB Atlas connection string.
              </p>
              <p>3. Ensure Atlas Network Access allows connections from your deployment host.</p>
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="button"
              disabled={retryingHealth}
              onClick={async () => {
                if (retryingHealth) return;
                setRetryingHealth(true);
                try {
                  await onRetryHealth();
                } finally {
                  setRetryingHealth(false);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retryingHealth ? 'animate-spin' : ''}`} />
              {retryingHealth ? 'Retrying...' : 'Retry Connection'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (requiresSetup) {
        const res = await apiFetch<{ user: UserSession; permissions?: string[] }>(
          '/api/auth/setup',
          {
            method: 'POST',
            body: JSON.stringify({
              name,
              email,
              password,
              bootstrapPasscode: bootstrapPasscode || undefined,
            }),
          }
        );
        if (!res.ok || !res.data) {
          setError(res.error || 'Could not complete administrator setup.');
          return;
        }
        onAuthenticated(res.data.user, res.data.permissions ?? []);
      } else {
        const res = await apiFetch<{ user: UserSession; permissions?: string[] }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          }
        );
        if (!res.ok || !res.data) {
          setError(res.error || 'Sign in failed.');
          return;
        }
        onAuthenticated(res.data.user, res.data.permissions ?? []);
      }
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'AbortError'
          ? 'Authentication request timed out. Please try again.'
          : 'Network error while signing in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090b] p-4 sm:p-6">
      <div className="relative w-full max-w-md overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318] p-5 shadow-2xl sm:p-7">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-violet-500/80" aria-hidden="true" />
        <div className="border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-violet-500/35 bg-violet-600/20 font-display text-xs font-bold text-violet-300">
              A
            </span>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                ASIK OPS · Damascus Airport T2
              </div>
              <div className="text-[11px] text-zinc-500">Morning Shift Workspace</div>
            </div>
          </div>
          <h1 className="mt-3 font-display text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
            {requiresSetup
              ? 'Initialize Morning T2 Operator Account'
              : 'Operator Sign In'}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            {requiresSetup
              ? 'Create the primary administrator account to lock initial setup and begin daily operations.'
              : 'Sign in with your authorized ASIK Engineering Construction operator credentials.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {error ? (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          ) : null}

          {requiresSetup ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Operator Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Eng. Tareq Al-Masri"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Email Address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@asik-engineering.com"
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Password {requiresSetup ? '(minimum 10 characters)' : ''}
            </label>
            <input
              type="password"
              required
              minLength={requiresSetup ? 10 : 8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
          </div>

          {requiresSetup ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Bootstrap Passcode (only if configured in server secrets)
              </label>
              <input
                type="password"
                value={bootstrapPasscode}
                onChange={(e) => setBootstrapPasscode(e.target.value)}
                placeholder="Optional unless ADMIN_BOOTSTRAP_PASSCODE is set"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-violet-600 px-4 text-xs font-medium text-white transition-colors hover:bg-violet-500 disabled:opacity-50 sm:text-[13px]"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : requiresSetup ? (
              <ShieldCheck className="h-4 w-4" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
            <span>
              {submitting
                ? 'Authenticating...'
                : requiresSetup
                  ? 'Create Administrator Account'
                  : 'Sign In to Workspace'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
