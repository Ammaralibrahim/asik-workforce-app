'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Save, KeyRound, Database, Sliders, ShieldCheck, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { apiFetch, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { PageHeader } from '@/components/ui/PagePrimitives';
import { ErrorState, LoadingState } from '@/components/ui/DataStates';
import { AccessControlHub } from '@/components/settings/rbac/AccessControlHub';
import type { ApplicationSettingsDTO } from '@/types/domain';

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60';

export function SettingsView() {
  const queryClient = useQueryClient();
  const notify = useAppStore((s) => s.notify);
  const setUser = useAppStore((s) => s.setUser);
  const { user, can, canAny } = usePermissions();

  const canViewGeneral = can('settings.general.view');
  const canUpdateGeneral = can('settings.general.update');
  const canAccessControl = canAny([
    'users.accounts.view',
    'roles.definitions.view',
    'audit.logs.view',
  ]);

  const [selectedSection, setSelectedSection] = useState<'general' | 'access'>(
    () => (!canViewGeneral && canAccessControl ? 'access' : 'general')
  );
  const activeSection =
    selectedSection === 'access' && !canAccessControl ? 'general' : selectedSection;

  const [settingsDraft, setSettingsDraft] = useState<ApplicationSettingsDTO | null>(null);
  const [workerCatsOverride, setWorkerCatsOverride] = useState<string | null>(null);
  const [machineryCatsOverride, setMachineryCatsOverride] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    enabled: canViewGeneral,
    queryFn: async () => {
      const res = await apiFetch<{ settings: ApplicationSettingsDTO }>('/api/settings');
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load settings.');
      }
      return res.data.settings;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.referenceCatalog,
  });

  const settings = settingsDraft ?? settingsQuery.data ?? null;
  const workerCatsText =
    workerCatsOverride ?? (settings ? settings.workerCategories.join(', ') : '');
  const machineryCatsText =
    machineryCatsOverride ?? (settings ? settings.machineryCategories.join(', ') : '');

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || !canUpdateGeneral) return;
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
    if (changingPassword) return;
    setChangingPassword(true);
    try {
      const res = await apiFetch<{ updated?: boolean; user?: NonNullable<typeof user> }>(
        '/api/auth/account',
        {
          method: 'POST',
          body: JSON.stringify({
            action: 'change_password',
            currentPassword,
            newPassword,
          }),
        }
      );
      if (!res.ok) {
        notify({ type: 'error', title: 'Password change failed', message: res.error });
        return;
      }
      if (res.data?.user) {
        setUser(res.data.user);
      }
      setCurrentPassword('');
      setNewPassword('');
      notify({ type: 'success', title: 'Password updated securely with Argon2id' });
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        meta={<span>Organization, Categories, Accounts &amp; Dynamic RBAC</span>}
        title="Application Settings"
        description="Configure ASIK company/project branding, personal account security, and centralized Users & Access Control."
      />

      {/* Top Section Tabs */}
      <div className="flex w-full items-center gap-1.5 overflow-x-auto border-b border-white/[0.08] pb-3">
        <button
          type="button"
          onClick={() => setSelectedSection('general')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap',
            activeSection === 'general'
              ? 'border-violet-500/35 bg-violet-500/15 text-violet-200'
              : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
          )}
        >
          <Sliders className="h-3.5 w-3.5" />
          General &amp; Account Security
        </button>

        {canAccessControl ? (
          <button
            type="button"
            onClick={() => setSelectedSection('access')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap',
              activeSection === 'access'
                ? 'border-violet-500/35 bg-violet-500/15 text-violet-200'
                : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
            )}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Users &amp; Access Control
          </button>
        ) : null}
      </div>

      {activeSection === 'access' && canAccessControl ? (
        <AccessControlHub />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Organization & Report Configuration */}
          {canViewGeneral ? (
            <div className="lg:col-span-7">
              {settingsQuery.isLoading && !settingsQuery.data ? (
                <LoadingState rows={5} />
              ) : settingsQuery.isError && !settingsQuery.data ? (
                <ErrorState
                  error={settingsQuery.error}
                  onRetry={() => settingsQuery.refetch()}
                />
              ) : settings ? (
                <form
                  onSubmit={handleSaveSettings}
                  className="space-y-4 rounded-lg border border-white/[0.08] bg-[#111318] p-4 sm:p-5"
                >
                  {settingsQuery.isError ? (
                    <ErrorState
                      title="Background refresh delayed"
                      error={settingsQuery.error}
                      onRetry={() => settingsQuery.refetch()}
                    />
                  ) : null}
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-zinc-100">
                      Company, Project &amp; Report Configuration
                    </h2>
                    {!canUpdateGeneral ? (
                      <span className="text-[11px] text-zinc-500">Read-only</span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300">
                        Company Name
                      </label>
                      <input
                        type="text"
                        dir="auto"
                        required
                        disabled={!canUpdateGeneral}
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
                        dir="auto"
                        required
                        disabled={!canUpdateGeneral}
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
                        dir="auto"
                        required
                        disabled={!canUpdateGeneral}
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
                        disabled={!canUpdateGeneral}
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
                      dir="auto"
                      disabled={!canUpdateGeneral}
                      value={settings.preparedByDefault}
                      onChange={(e) =>
                        setSettingsDraft({
                          ...settings,
                          preparedByDefault: e.target.value,
                        })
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
                      dir="auto"
                      disabled={!canUpdateGeneral}
                      value={workerCatsText}
                      onChange={(e) => setWorkerCatsOverride(e.target.value)}
                      className="font-arabic mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300">
                      Machinery Categories (comma-separated)
                    </label>
                    <textarea
                      rows={2}
                      dir="auto"
                      disabled={!canUpdateGeneral}
                      value={machineryCatsText}
                      onChange={(e) => setMachineryCatsOverride(e.target.value)}
                      className="font-arabic mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  {canUpdateGeneral ? (
                    <div className="flex justify-end border-t border-white/[0.08] pt-3">
                      <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                      >
                        {saving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        {saving ? 'Saving...' : 'Save Configuration'}
                      </button>
                    </div>
                  ) : null}
                </form>
              ) : null}
            </div>
          ) : null}

          {/* Personal Security & Backup Guidance */}
          <div className={cn('space-y-5', canViewGeneral ? 'lg:col-span-5' : 'lg:col-span-12')}>
            <form
              onSubmit={handleChangePassword}
              className="space-y-3 rounded-lg border border-white/[0.08] bg-[#111318] p-4 sm:p-5"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-violet-400" />
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Security — Rotate Password
                </h2>
              </div>
              {user ? (
                <div className="rounded-md border border-white/[0.06] bg-[#0c0e12] px-3 py-2 text-xs text-zinc-400">
                  Signed in as <strong className="text-zinc-200">{user.name}</strong> ({user.roleName || user.role})
                </div>
              ) : null}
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
                disabled={changingPassword}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
              >
                {changingPassword ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {changingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </form>

            <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#111318] p-4 sm:p-5 text-xs text-zinc-400">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-zinc-100">
                <Database className="h-4 w-4 text-violet-400" />
                Backup &amp; Recovery Guidance
              </div>
              <p>
                Enable automated MongoDB Atlas Continuous Cloud Backups or daily snapshots on your cluster.
              </p>
              <p className="leading-relaxed">
                For manual point-in-time archive exports, run{' '}
                <code className="font-mono-tabular break-all text-zinc-300">
                  mongodump --uri=&quot;$MONGODB_URI&quot; --gzip --archive=asik-t2-backup.gz
                </code>{' '}
                and verify restore into a staging database quarterly.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
