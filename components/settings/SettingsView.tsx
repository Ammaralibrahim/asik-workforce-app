'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Save, KeyRound, UserPlus, Database } from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { apiFetch } from '@/lib/client-api';
import { PageHeader } from '@/components/ui/PagePrimitives';
import { ErrorState, LoadingState } from '@/components/ui/DataStates';
import type { ApplicationSettingsDTO } from '@/types/domain';

interface AccountUser {
  _id: string;
  name: string;
  email: string;
  role: 'admin' | 'operator';
  isActive: boolean;
  lastLoginAt?: string;
}

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

export function SettingsView() {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const notify = useAppStore((s) => s.notify);

  const [settingsDraft, setSettingsDraft] = useState<ApplicationSettingsDTO | null>(null);
  const [workerCatsOverride, setWorkerCatsOverride] = useState<string | null>(null);
  const [machineryCatsOverride, setMachineryCatsOverride] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Add operator
  const [newOpName, setNewOpName] = useState('');
  const [newOpEmail, setNewOpEmail] = useState('');
  const [newOpPassword, setNewOpPassword] = useState('');
  const [newOpRole, setNewOpRole] = useState<'operator' | 'admin'>('operator');

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const res = await apiFetch<{ settings: ApplicationSettingsDTO }>('/api/settings');
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not load settings.');
      }
      return res.data.settings;
    },
    placeholderData: keepPreviousData,
  });

  const accountsQuery = useQuery({
    queryKey: ['auth', 'accounts'],
    queryFn: async () => {
      const res = await apiFetch<{ users: AccountUser[] }>('/api/auth/account');
      if (!res.ok || !res.data) return [];
      return res.data.users;
    },
    placeholderData: keepPreviousData,
  });

  const settings = settingsDraft ?? settingsQuery.data ?? null;
  const workerCatsText =
    workerCatsOverride ?? (settings ? settings.workerCategories.join(', ') : '');
  const machineryCatsText =
    machineryCatsOverride ?? (settings ? settings.machineryCategories.join(', ') : '');
  const users = accountsQuery.data ?? [];

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    const res = await apiFetch<{ settings: ApplicationSettingsDTO }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        companyName: settings.companyName,
        projectName: settings.projectName,
        shiftName: settings.shiftName,
        timezone: settings.timezone,
        reportHeaderNote: settings.reportHeaderNote,
        preparedByDefault: settings.preparedByDefault,
        workerCategories: workerCatsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        machineryCategories: machineryCatsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    setSaving(false);
    if (!res.ok) {
      notify({ type: 'error', title: 'Could not save settings', message: res.error });
      return;
    }
    setSettingsDraft(null);
    setWorkerCatsOverride(null);
    setMachineryCatsOverride(null);
    void queryClient.invalidateQueries({ queryKey: ['settings'] });
    notify({ type: 'success', title: 'Application settings updated' });
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/auth/account', {
      method: 'POST',
      body: JSON.stringify({
        action: 'change_password',
        currentPassword,
        newPassword,
      }),
    });
    if (!res.ok) {
      notify({ type: 'error', title: 'Password change failed', message: res.error });
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    notify({ type: 'success', title: 'Password updated securely with Argon2id' });
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/auth/account', {
      method: 'POST',
      body: JSON.stringify({
        action: 'create_user',
        name: newOpName,
        email: newOpEmail,
        password: newOpPassword,
        role: newOpRole,
      }),
    });
    if (!res.ok) {
      notify({ type: 'error', title: 'Could not add account', message: res.error });
      return;
    }
    setNewOpName('');
    setNewOpEmail('');
    setNewOpPassword('');
    notify({ type: 'success', title: 'Authorized operator account created' });
    void queryClient.invalidateQueries({ queryKey: ['auth', 'accounts'] });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        meta={<span>Organization, Categories, Accounts &amp; Security</span>}
        title="Application Settings"
        description="Configure ASIK company/project report branding, operational categories, user security, and MongoDB backup practices."
      />

      {settingsQuery.isLoading ? (
        <LoadingState rows={5} />
      ) : settingsQuery.isError ? (
        <ErrorState
          message={
            settingsQuery.error instanceof Error
              ? settingsQuery.error.message
              : 'Could not load settings.'
          }
          onRetry={() => settingsQuery.refetch()}
        />
      ) : settings ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Organization & Report Configuration */}
          <form
            onSubmit={handleSaveSettings}
            className="space-y-4 rounded-lg border border-white/[0.08] bg-[#111318] p-5 lg:col-span-7"
          >
            <h2 className="font-display text-sm font-semibold text-zinc-100">
              Company, Project &amp; Report Configuration
            </h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Company Name
                </label>
                <input
                  type="text"
                  required
                  value={settings.companyName}
                  onChange={(e) =>
                    setSettingsDraft({ ...settings, companyName: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Project Name
                </label>
                <input
                  type="text"
                  required
                  value={settings.projectName}
                  onChange={(e) =>
                    setSettingsDraft({ ...settings, projectName: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Operational Shift Scope
                </label>
                <input
                  type="text"
                  required
                  value={settings.shiftName}
                  onChange={(e) =>
                    setSettingsDraft({ ...settings, shiftName: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Default Operational Timezone
                </label>
                <input
                  type="text"
                  value={settings.timezone}
                  onChange={(e) =>
                    setSettingsDraft({ ...settings, timezone: e.target.value })
                  }
                  className={`font-mono-tabular ${inputClass}`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Default Report Prepared-By Label
              </label>
              <input
                type="text"
                value={settings.preparedByDefault}
                onChange={(e) =>
                  setSettingsDraft({ ...settings, preparedByDefault: e.target.value })
                }
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Worker Trade Categories (comma-separated)
              </label>
              <textarea
                rows={2}
                value={workerCatsText}
                onChange={(e) => setWorkerCatsOverride(e.target.value)}
                className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Machinery Categories (comma-separated)
              </label>
              <textarea
                rows={2}
                value={machineryCatsText}
                onChange={(e) => setMachineryCatsOverride(e.target.value)}
                className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              />
            </div>

            <div className="flex justify-end border-t border-white/[0.08] pt-3">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>

          {/* Security & Accounts */}
          <div className="space-y-5 lg:col-span-5">
            <form
              onSubmit={handleChangePassword}
              className="space-y-3 rounded-lg border border-white/[0.08] bg-[#111318] p-5"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-violet-400" />
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Security — Rotate Password
                </h2>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  New Password (min 10 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                className="rounded-md border border-white/[0.09] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
              >
                Update Password
              </button>
            </form>

            {user?.role === 'admin' ? (
              <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#111318] p-5">
                <div className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-violet-400" />
                  <h2 className="font-display text-sm font-semibold text-zinc-100">
                    Authorized Operators ({users.length})
                  </h2>
                </div>
                <div className="divide-y divide-white/[0.06] text-xs">
                  {users.map((u) => (
                    <div key={u._id} className="flex items-center justify-between py-2">
                      <div>
                        <div className="font-medium text-zinc-100">{u.name}</div>
                        <div className="text-zinc-500">{u.email}</div>
                      </div>
                      <span className="font-mono-tabular uppercase text-zinc-400">
                        {u.role}
                      </span>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={handleCreateUser}
                  className="space-y-2.5 border-t border-white/[0.08] pt-3"
                >
                  <div className="text-xs font-medium text-zinc-300">
                    Add Authorized User
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="Full Name"
                    value={newOpName}
                    onChange={(e) => setNewOpName(e.target.value)}
                    className="h-8 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
                  />
                  <input
                    type="email"
                    required
                    placeholder="Email Address"
                    value={newOpEmail}
                    onChange={(e) => setNewOpEmail(e.target.value)}
                    className="h-8 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      required
                      minLength={10}
                      placeholder="Password (10+ chars)"
                      value={newOpPassword}
                      onChange={(e) => setNewOpPassword(e.target.value)}
                      className="h-8 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
                    />
                    <select
                      value={newOpRole}
                      onChange={(e) =>
                        setNewOpRole(e.target.value as 'operator' | 'admin')
                      }
                      className="h-8 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
                    >
                      <option value="operator">Operator</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500"
                  >
                    Create Account
                  </button>
                </form>
              </div>
            ) : null}

            <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#111318] p-5 text-xs text-zinc-400">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-zinc-100">
                <Database className="h-4 w-4 text-violet-400" />
                Backup &amp; Recovery Guidance
              </div>
              <p>
                Enable automated MongoDB Atlas Continuous Cloud Backups or daily snapshots on your cluster.
              </p>
              <p>
                For manual point-in-time archive exports, run{' '}
                <span className="font-mono-tabular text-zinc-300">
                  mongodump --uri=&quot;$MONGODB_URI&quot; --gzip --archive=asik-t2-backup.gz
                </span>{' '}
                and verify restore into a staging database quarterly.
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
