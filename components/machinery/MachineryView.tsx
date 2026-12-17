'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Plus,
  Edit3,
  Trash2,
  History,
  FileSpreadsheet,
  Download,
  Printer,
  CheckCircle2,
  Eye,
  ChevronDown,
  ChevronRight,
  Save,
  RotateCcw,
  AlertTriangle,
  Layers,
  Moon,
  ArrowUpRight,
  Loader2,
} from 'lucide-react';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import {
  apiFetch,
  downloadReportFile,
  resilientMutate,
  throwApiError,
} from '@/lib/client-api';
import {
  calculateMachineryWorkingMinutes,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import {
  deleteOfflineDraft,
  getOfflineDraft,
  saveOfflineDraft,
} from '@/lib/offline/indexeddb';
import { cn } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/ui/PagePrimitives';
import { DataTable, DataColumn } from '@/components/ui/DataTable';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  SearchInput,
} from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { TimeField24 } from '@/components/ui/TimeField24';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';
import { usePermissions } from '@/hooks/use-permissions';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import type {
  MachineryDTO,
  MachineryDailyRecordDTO,
  MachineryDailyStatus,
  MachineryPermanentStatus,
  MachineryTimesheetDTO,
} from '@/types/domain';

type TabKey = 'daily' | 'weekly' | 'registry';

interface DailyResponse {
  operationalDate: string;
  records: MachineryDailyRecordDTO[];
  companies: string[];
  summary: {
    totalLogged: number;
    workingCount: number;
    notWorkingCount: number;
    maintenanceCount: number;
    standbyCount: number;
    incompleteCount: number;
    totalWorkingMinutes: number;
  };
}

interface WeeklyMachineRow {
  machineryId: string;
  machineryCode: string;
  name: string;
  owningCompany: string;
  driverName: string;
  status: string;
  totalWorkingMinutes: number;
  workingDaysCount: number;
  incompleteDaysCount: number;
  hasIncomplete: boolean;
  days: Array<{
    date: string;
    dayLabel: string;
    hasRecord: boolean;
    dailyStatus: string;
    entryTime: string;
    break1Time: string;
    break2Time: string;
    exitTime: string;
    breakMinutes: number;
    netWorkingMinutes: number | null;
    isComplete: boolean;
    recordStatus: string;
    notes: string;
  }>;
}

interface WeeklyResponse {
  anchorDate: string;
  weekStartDate: string;
  weekEndDate: string;
  dates: Array<{ date: string; dayLabel: string }>;
  companies: string[];
  rows: WeeklyMachineRow[];
  summary: {
    machinesCount: number;
    grandTotalMinutes: number;
    totalIncompleteDays: number;
  };
}

interface DraftRowEdit {
  dailyStatus: MachineryDailyStatus;
  entryTime: string;
  break1Time: string;
  break2Time: string;
  exitTime: string;
  allowOvernight: boolean;
  notes: string;
}

export function MachineryView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const notify = useAppStore((s) => s.notify);
  const { can, canAny } = usePermissions();

  const canViewFleet = can('machinery.fleet.view');
  const canCreateFleet = can('machinery.fleet.create');
  const canUpdateFleet = can('machinery.fleet.update');
  const canDeleteFleet = can('machinery.fleet.delete');
  const canViewDaily = can('machinery.daily.view');
  const canCreateDaily = can('machinery.daily.create');
  const canUpdateDaily = can('machinery.daily.update');
  const canDeleteDaily = can('machinery.daily.delete');
  const canViewHistory = can('machinery.history.view');
  const canViewTimesheets = can('machinery.timesheets.view');
  const canGenerateTimesheets = can('machinery.timesheets.generate');
  const canReviewTimesheets = can('machinery.timesheets.review');
  const canExportDailyReport =
    can('reports.center.generate') && can('reports.center.download');
  const canExportTimesheet = canAny([
    'machinery.timesheets.generate',
    'reports.center.download',
  ]);
  const canViewAnyMachinery = canViewDaily || canViewFleet || canViewTimesheets;

  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const [tab, setTab] = useState<TabKey>('daily');
  const availableTabs: Array<{ id: TabKey; label: string }> = [];
  // populated cleanly once counts are derived; determine activeTab safely below

  // Daily Filters
  const [search, setSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Registered Fleet Filters
  const [registrySearch, setRegistrySearch] = useState('');
  const [registryCompanyFilter, setRegistryCompanyFilter] = useState('all');

  // Weekly filters
  const [customAnchorDate, setCustomAnchorDate] = useState<string | null>(null);
  const tsAnchorDate = customAnchorDate ?? operationalDate;
  const [weeklyCompanyFilter, setWeeklyCompanyFilter] = useState('all');
  const [weeklyMachineFilter, setWeeklyMachineFilter] = useState('all');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlTab = params.get('tab');
      const urlDate = params.get('date');
      const urlSearch = params.get('search');
      if (urlTab === 'daily' || urlTab === 'weekly' || urlTab === 'registry') {
        setTab(urlTab);
      }
      if (urlDate && isValidDateString(urlDate)) {
        setOperationalDate(urlDate);
        setCustomAnchorDate(urlDate);
      }
      if (urlSearch) {
        if (urlTab === 'registry') {
          setRegistrySearch(urlSearch);
        } else {
          setSearch(urlSearch);
        }
      }
    }, 0);
    return () => clearTimeout(t);
  }, [setOperationalDate]);

  // Collapsed company sections in daily sheet
  const [collapsedCompanies, setCollapsedCompanies] = useState<Record<string, boolean>>({});

  // Sparse inline draft edits keyed by MachineryDailyRecord _id
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftRowEdit>>({});

  // Machine Registry Modal (Simplified 3-field Create, Full Edit)
  const [machineModalOpen, setMachineModalOpen] = useState(false);
  const [editingMachine, setEditingMachine] = useState<MachineryDTO | null>(null);
  const [mName, setMName] = useState('');
  const [mOwningCompany, setMOwningCompany] = useState('');
  const [mDriverName, setMDriverName] = useState('');
  const [mCode, setMCode] = useState('');
  const [mCategory, setMCategory] = useState('General');
  const [mPlate, setMPlate] = useState('');
  const [mStatus, setMStatus] = useState<MachineryPermanentStatus>('active');
  const [mNotes, setMNotes] = useState('');

  // Add / Edit Single Daily Log Modal
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [editingDaily, setEditingDaily] = useState<MachineryDailyRecordDTO | null>(null);
  const [dMachineryId, setDMachineryId] = useState('');
  const [dSession, setDSession] = useState(1);
  const [dStatus, setDStatus] = useState<MachineryDailyStatus>('working');
  const [dEntry, setDEntry] = useState('07:30');
  const [dBreak1, setDBreak1] = useState('');
  const [dBreak2, setDBreak2] = useState('');
  const [dExit, setDExit] = useState('');
  const [dOvernight, setDOvernight] = useState(false);
  const [dDriver, setDDriver] = useState('');
  const [dLocation, setDLocation] = useState('');
  const [dNotes, setDNotes] = useState('');

  // Submission locks preventing duplicate concurrent creates/updates
  const [savingMachine, setSavingMachine] = useState(false);
  const [savingDaily, setSavingDaily] = useState(false);
  const [issuingTimesheetId, setIssuingTimesheetId] = useState<string | null>(null);
  const [updatingTsStatus, setUpdatingTsStatus] = useState<'reviewed' | 'approved' | null>(
    null
  );
  const [downloadingTsKey, setDownloadingTsKey] = useState<string | null>(null);
  const [deletingMachine, setDeletingMachine] = useState(false);
  const [deletingDaily, setDeletingDaily] = useState(false);

  // Preview Modal
  const [previewTs, setPreviewTs] = useState<MachineryTimesheetDTO | null>(null);

  // Delete confirmations
  const [deleteMachineTarget, setDeleteMachineTarget] = useState<MachineryDTO | null>(null);
  const [deleteDailyTarget, setDeleteDailyTarget] =
    useState<MachineryDailyRecordDTO | null>(null);

  // Queries
  const registryQuery = useQuery({
    queryKey: ['machinery', 'registry'],
    queryFn: async () => {
      const res = await apiFetch<{ machines: MachineryDTO[]; companies: string[] }>(
        '/api/machinery'
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load registered fleet.');
      }
      return res.data;
    },
    enabled: canViewFleet || canCreateDaily,
    ...CACHE_POLICY.referenceCatalog,
    placeholderData: keepPreviousData,
  });

  const dailyQuery = useQuery({
    queryKey: [
      'machinery',
      'daily',
      operationalDate,
      statusFilter,
      companyFilter,
      search,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({ date: operationalDate });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (companyFilter !== 'all') params.set('company', companyFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiFetch<DailyResponse>(`/api/machinery/daily?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load daily machinery sheet.');
      }
      return res.data;
    },
    enabled: canViewDaily,
    ...CACHE_POLICY.realtimeOperational,
    placeholderData: keepPreviousData,
  });

  const weeklyQuery = useQuery({
    queryKey: [
      'machinery',
      'weekly',
      tsAnchorDate,
      weeklyCompanyFilter,
      weeklyMachineFilter,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({ anchorDate: tsAnchorDate });
      if (weeklyCompanyFilter !== 'all') params.set('company', weeklyCompanyFilter);
      if (weeklyMachineFilter !== 'all') params.set('machineryId', weeklyMachineFilter);
      const res = await apiFetch<WeeklyResponse>(`/api/machinery/weekly?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load weekly aggregation.');
      }
      return res.data;
    },
    enabled: canViewDaily || canViewTimesheets,
    ...CACHE_POLICY.historicalAnalytics,
    placeholderData: keepPreviousData,
  });

  const timesheetsQuery = useQuery({
    queryKey: ['machinery', 'timesheets'],
    queryFn: async () => {
      const res = await apiFetch<{ timesheets: MachineryTimesheetDTO[] }>('/api/timesheets');
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load timesheet snapshots.');
      }
      return res.data.timesheets;
    },
    enabled: canViewTimesheets,
    ...CACHE_POLICY.historicalAnalytics,
    placeholderData: keepPreviousData,
  });

  const machines = useMemo(() => registryQuery.data?.machines ?? [], [registryQuery.data]);
  const allCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const c of registryQuery.data?.companies ?? []) set.add(c);
    for (const c of dailyQuery.data?.companies ?? []) set.add(c);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [registryQuery.data, dailyQuery.data]);

  const filteredRegistryMachines = useMemo(() => {
    const q = registrySearch.trim().toLowerCase();
    return machines.filter((m) => {
      if (
        registryCompanyFilter !== 'all' &&
        (m.owningCompany || 'ASIK') !== registryCompanyFilter
      ) {
        return false;
      }
      if (!q) return true;
      return [
        m.name,
        m.category || '',
        m.machineryCode,
        m.owningCompany || '',
        m.driverName || m.defaultOperatorName || '',
        m.plateNumber || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [machines, registrySearch, registryCompanyFilter]);

  const dailyRecords = useMemo(
    () => dailyQuery.data?.records ?? [],
    [dailyQuery.data]
  );

  // Restore IndexedDB inline draft edits when operationalDate changes
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const draft = await getOfflineDraft(`machinery-sheet:${operationalDate}`);
      if (cancelled) return;
      const saved = draft?.payload?.edits as Record<string, DraftRowEdit> | undefined;
      setDraftEdits(saved && typeof saved === 'object' ? saved : {});
    })();
    return () => {
      cancelled = true;
    };
  }, [operationalDate]);

  const persistDraftToIdb = (next: Record<string, DraftRowEdit>) => {
    if (Object.keys(next).length === 0) {
      void deleteOfflineDraft(`machinery-sheet:${operationalDate}`);
      return;
    }
    void saveOfflineDraft({
      id: `machinery-sheet:${operationalDate}`,
      module: 'machinery',
      operationalDate,
      payload: { edits: next },
      updatedAt: new Date().toISOString(),
    });
  };

  const getEffectiveRow = (r: MachineryDailyRecordDTO): DraftRowEdit => {
    const draft = draftEdits[r._id];
    if (draft) return draft;
    return {
      dailyStatus: r.dailyStatus,
      entryTime: r.entryTime ?? r.startTime ?? '',
      break1Time: r.break1Time ?? '',
      break2Time: r.break2Time ?? '',
      exitTime: r.exitTime ?? r.endTime ?? '',
      allowOvernight: Boolean(r.allowOvernight),
      notes: r.notes ?? '',
    };
  };

  const updateRowDraft = (
    r: MachineryDailyRecordDTO,
    patch: Partial<DraftRowEdit>
  ) => {
    setDraftEdits((prev) => {
      const current = prev[r._id] ?? {
        dailyStatus: r.dailyStatus,
        entryTime: r.entryTime ?? r.startTime ?? '',
        break1Time: r.break1Time ?? '',
        break2Time: r.break2Time ?? '',
        exitTime: r.exitTime ?? r.endTime ?? '',
        allowOvernight: Boolean(r.allowOvernight),
        notes: r.notes ?? '',
      };
      const nextRow: DraftRowEdit = { ...current, ...patch };
      const isSameAsServer =
        nextRow.dailyStatus === r.dailyStatus &&
        nextRow.entryTime === (r.entryTime ?? r.startTime ?? '') &&
        nextRow.break1Time === (r.break1Time ?? '') &&
        nextRow.break2Time === (r.break2Time ?? '') &&
        nextRow.exitTime === (r.exitTime ?? r.endTime ?? '') &&
        nextRow.allowOvernight === Boolean(r.allowOvernight) &&
        nextRow.notes === (r.notes ?? '');

      const next = { ...prev };
      if (isSameAsServer) {
        delete next[r._id];
      } else {
        next[r._id] = nextRow;
      }
      persistDraftToIdb(next);
      return next;
    });
  };

  // Group daily records by owningCompanySnapshot with 1..N per company
  const groupedDailySections = useMemo(() => {
    const groups = new Map<string, MachineryDailyRecordDTO[]>();
    for (const rec of dailyRecords) {
      const comp =
        rec.owningCompanySnapshot || rec.machinery?.owningCompany || 'ASIK';
      const arr = groups.get(comp) ?? [];
      arr.push(rec);
      groups.set(comp, arr);
    }

    return Array.from(groups.keys())
      .sort((a, b) => a.localeCompare(b, 'ar'))
      .map((company) => {
        const rows = groups.get(company) ?? [];
        let companyMinutes = 0;
        let incompleteCount = 0;
        let invalidCount = 0;

        for (const r of rows) {
          const eff = draftEdits[r._id]
            ? draftEdits[r._id]
            : {
                dailyStatus: r.dailyStatus,
                entryTime: r.entryTime ?? r.startTime ?? '',
                break1Time: r.break1Time ?? '',
                break2Time: r.break2Time ?? '',
                exitTime: r.exitTime ?? r.endTime ?? '',
                allowOvernight: Boolean(r.allowOvernight),
                notes: r.notes ?? '',
              };
          const calc = calculateMachineryWorkingMinutes({
            dailyStatus: eff.dailyStatus,
            entryTime: eff.entryTime,
            break1Time: eff.break1Time,
            break2Time: eff.break2Time,
            exitTime: eff.exitTime,
            allowOvernight: eff.allowOvernight,
          });
          if (calc.recordStatus === 'invalid') invalidCount += 1;
          else if (calc.recordStatus === 'incomplete') incompleteCount += 1;
          else if (
            eff.dailyStatus === 'working' &&
            calc.isComplete &&
            calc.netWorkingMinutes !== null
          ) {
            companyMinutes += calc.netWorkingMinutes;
          }
        }

        return {
          company,
          rows,
          companyMinutes,
          incompleteCount,
          invalidCount,
        };
      });
  }, [dailyRecords, draftEdits]);

  const draftEditIds = Object.keys(draftEdits);
  const hasInvalidDraft = useMemo(() => {
    return draftEditIds.some((id) => {
      const d = draftEdits[id];
      const calc = calculateMachineryWorkingMinutes({
        dailyStatus: d.dailyStatus,
        entryTime: d.entryTime,
        break1Time: d.break1Time,
        break2Time: d.break2Time,
        exitTime: d.exitTime,
        allowOvernight: d.allowOvernight,
      });
      return !calc.isValid;
    });
  }, [draftEditIds, draftEdits]);

  const invalidateMachineryQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['machinery'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  // Batch save inline edits mutation
  const batchSaveMutation = useMutation({
    mutationFn: async () => {
      const payloadRecords = draftEditIds.map((id) => {
        const rec = dailyRecords.find((r) => r._id === id);
        const d = draftEdits[id];
        return {
          id,
          dailyStatus: d.dailyStatus,
          entryTime: d.dailyStatus === 'working' ? d.entryTime : '',
          break1Time: d.dailyStatus === 'working' ? d.break1Time : '',
          break2Time: d.dailyStatus === 'working' ? d.break2Time : '',
          exitTime: d.dailyStatus === 'working' ? d.exitTime : '',
          allowOvernight: d.allowOvernight,
          notes: d.notes,
          expectedVersion: rec?.version,
        };
      });

      const res = await resilientMutate<{ updatedCount: number }>({
        endpoint: '/api/machinery/daily/batch',
        method: 'POST',
        body: {
          operationalDate,
          records: payloadRecords,
        },
        entityLabel: `Machinery sheet (${payloadRecords.length} rows)`,
        operationalDate,
        allowOfflineQueue: true,
      });
      return res;
    },
    onSuccess: async (res) => {
      if (res.ok) {
        setDraftEdits({});
        void deleteOfflineDraft(`machinery-sheet:${operationalDate}`);
        await invalidateMachineryQueries();
        notify({
          type: 'success',
          title: 'Daily sheet saved',
          message: `${res.data?.updatedCount ?? draftEditIds.length} record(s) persisted to MongoDB.`,
        });
      } else if (res.queuedOffline) {
        setDraftEdits({});
        void deleteOfflineDraft(`machinery-sheet:${operationalDate}`);
        notify({ type: 'warning', title: 'Queued offline', message: res.error });
      } else {
        notify({ type: 'error', title: 'Validation error', message: res.error });
      }
    },
  });

  // Populate all active unlogged fleet machines onto today's sheet
  const unloggedActiveMachines = useMemo(() => {
    const loggedIds = new Set(dailyRecords.map((r) => r.machineryId));
    return machines.filter((m) => m.status === 'active' && !loggedIds.has(m._id));
  }, [machines, dailyRecords]);

  const populateActiveMutation = useMutation({
    mutationFn: async () => {
      let created = 0;
      let firstError: string | undefined;
      for (const m of unloggedActiveMachines) {
        const res = await apiFetch('/api/machinery/daily', {
          method: 'POST',
          body: JSON.stringify({
            operationalDate,
            machineryId: m._id,
            sessionNumber: 1,
            dailyStatus: 'working',
            entryTime: '',
            break1Time: '',
            break2Time: '',
            exitTime: '',
            operatorName: m.driverName || m.defaultOperatorName || '',
          }),
        });
        if (res.ok) {
          created += 1;
        } else if (!firstError) {
          firstError = res.error;
          if (res.status === 401 || res.status === 403) {
            throwApiError(res, 'Could not initialize machinery rows.');
          }
        }
      }
      if (created === 0 && firstError) {
        throw new Error(firstError);
      }
      return { created, firstError };
    },
    onSuccess: async ({ created, firstError }) => {
      await invalidateMachineryQueries();
      notify({
        type: firstError ? 'warning' : 'success',
        title: 'Active fleet initialized on sheet',
        message: firstError
          ? `Added ${created} row(s), with warning: ${firstError}`
          : `Added ${created} active machine row(s) for ${operationalDate}.`,
      });
    },
    onError: (err) => {
      notify({
        type: 'error',
        title: 'Could not initialize fleet rows',
        message: err instanceof Error ? err.message : 'Request failed.',
      });
    },
  });

  // Export daily_machinery RTL XLSX/PDF via verified binary download
  const [exporting, setExporting] = useState(false);
  const handleExportDailySheet = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      const res = await apiFetch<{ downloadUrl: string; report?: { fileName?: string } }>(
        '/api/reports',
        {
          method: 'POST',
          body: JSON.stringify({
            reportType: 'daily_machinery',
            format,
            operationalDate,
            company: companyFilter !== 'all' ? companyFilter : undefined,
          }),
        }
      );
      if (!res.ok || !res.data) {
        notify({ type: 'error', title: 'Export failed', message: res.error });
        return;
      }
      const dl = await downloadReportFile({
        url: res.data.downloadUrl,
        format,
        fallbackFileName:
          res.data.report?.fileName || `ASIK-T2-daily_machinery-${operationalDate}.${format}`,
      });
      if (!dl.ok) {
        notify({ type: 'error', title: 'Download failed', message: dl.error });
        return;
      }
      notify({
        type: 'success',
        title: `Daily machinery ${format.toUpperCase()} downloaded`,
        message: dl.fileName,
      });
    } finally {
      setExporting(false);
    }
  };

  // Machine Registry Actions
  const openCreateMachine = () => {
    setEditingMachine(null);
    setMName('');
    setMOwningCompany(allCompanies[0] || '');
    setMDriverName('');
    setMCode('');
    setMCategory('General');
    setMPlate('');
    setMStatus('active');
    setMNotes('');
    setMachineModalOpen(true);
  };

  const openEditMachine = (m: MachineryDTO) => {
    setEditingMachine(m);
    setMName(m.name);
    setMOwningCompany(m.owningCompany || 'ASIK');
    setMDriverName(m.driverName || m.defaultOperatorName || '');
    setMCode(m.machineryCode);
    setMCategory(m.category || 'General');
    setMPlate(m.plateNumber || '');
    setMStatus(m.status);
    setMNotes(m.notes || '');
    setMachineModalOpen(true);
  };

  const handleSaveMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMachine) return;
    setSavingMachine(true);
    try {
      const payload = editingMachine
        ? {
            machineryCode: mCode,
            name: mName,
            owningCompany: mOwningCompany,
            driverName: mDriverName,
            category: mCategory,
            plateNumber: mPlate,
            status: mStatus,
            notes: mNotes,
          }
        : {
            name: mName,
            owningCompany: mOwningCompany,
            driverName: mDriverName,
            category: mCategory || 'General',
          };

      const res = editingMachine
        ? await apiFetch(`/api/machinery/${editingMachine._id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch('/api/machinery', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      if (!res.ok) {
        notify({ type: 'error', title: 'Could not save machine', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: editingMachine ? 'Machine updated' : 'Machine registered',
      });
      setMachineModalOpen(false);
      await invalidateMachineryQueries();
    } catch (err) {
      notify({
        type: 'error',
        title: 'Could not save machine',
        message: err instanceof Error ? err.message : 'Network error.',
      });
    } finally {
      setSavingMachine(false);
    }
  };

  // Single Daily Log Modal
  const openCreateDaily = () => {
    setEditingDaily(null);
    const first = unloggedActiveMachines[0] || machines[0];
    setDMachineryId(first?._id || '');
    setDSession(1);
    setDStatus('working');
    setDEntry('07:30');
    setDBreak1('');
    setDBreak2('');
    setDExit('');
    setDOvernight(false);
    setDDriver(first?.driverName || first?.defaultOperatorName || '');
    setDLocation('');
    setDNotes('');
    setDailyModalOpen(true);
  };

  const openEditDaily = (rec: MachineryDailyRecordDTO) => {
    setEditingDaily(rec);
    const eff = getEffectiveRow(rec);
    setDMachineryId(rec.machineryId);
    setDSession(rec.sessionNumber);
    setDStatus(eff.dailyStatus);
    setDEntry(eff.entryTime);
    setDBreak1(eff.break1Time);
    setDBreak2(eff.break2Time);
    setDExit(eff.exitTime);
    setDOvernight(eff.allowOvernight);
    setDDriver(rec.driverNameSnapshot || rec.operatorName || '');
    setDLocation(rec.workLocation || '');
    setDNotes(eff.notes);
    setDailyModalOpen(true);
  };

  const handleSaveDailyModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingDaily) return;
    setSavingDaily(true);
    try {
      const body: Record<string, unknown> = {
        dailyStatus: dStatus,
        entryTime: dStatus === 'working' ? dEntry : '',
        break1Time: dStatus === 'working' ? dBreak1 : '',
        break2Time: dStatus === 'working' ? dBreak2 : '',
        exitTime: dStatus === 'working' ? dExit : '',
        allowOvernight: dOvernight,
        operatorName: dDriver,
        workLocation: dLocation,
        notes: dNotes,
      };

      const res = editingDaily
        ? await resilientMutate({
            endpoint: `/api/machinery/daily/${editingDaily._id}`,
            method: 'PATCH',
            body: { ...body, expectedVersion: editingDaily.version },
            entityLabel: `${editingDaily.machineryNameSnapshot || 'Machine'} daily log`,
            operationalDate,
            baseVersion: editingDaily.version,
            allowOfflineQueue: true,
          })
        : await resilientMutate({
            endpoint: '/api/machinery/daily',
            method: 'POST',
            body: {
              ...body,
              operationalDate,
              machineryId: dMachineryId,
              sessionNumber: Number(dSession) || 1,
            },
            entityLabel: `Machinery daily log (${operationalDate})`,
            operationalDate,
            allowOfflineQueue: true,
          });

      if (res.ok) {
        if (editingDaily) {
          setDraftEdits((prev) => {
            const next = { ...prev };
            delete next[editingDaily._id];
            persistDraftToIdb(next);
            return next;
          });
        }
        notify({ type: 'success', title: 'Machinery daily record saved' });
        setDailyModalOpen(false);
        await invalidateMachineryQueries();
      } else if (res.queuedOffline) {
        notify({ type: 'warning', title: 'Saved offline', message: res.error });
        setDailyModalOpen(false);
      } else {
        notify({ type: 'error', title: 'Validation error', message: res.error });
      }
    } finally {
      setSavingDaily(false);
    }
  };

  const openMachineHistory = (m: MachineryDTO) => {
    router.push(`/machinery/${m._id}/history`);
  };

  const handleGenerateTimesheet = async (machineryId: string) => {
    if (!machineryId) {
      notify({ type: 'warning', title: 'Select a machine first' });
      return;
    }
    if (issuingTimesheetId) return;
    setIssuingTimesheetId(machineryId);
    try {
      const res = await apiFetch<{ timesheet: MachineryTimesheetDTO }>('/api/timesheets', {
        method: 'POST',
        body: JSON.stringify({
          machineryId,
          anchorDate: tsAnchorDate,
        }),
      });
      if (!res.ok || !res.data) {
        notify({ type: 'error', title: 'Timesheet generation failed', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Weekly timesheet snapshot issued',
        message: res.data.timesheet.timesheetCode,
      });
      setPreviewTs(res.data.timesheet);
      await invalidateMachineryQueries();
    } finally {
      setIssuingTimesheetId(null);
    }
  };

  const handleUpdateTimesheetStatus = async (
    ts: MachineryTimesheetDTO,
    nextStatus: 'reviewed' | 'approved'
  ) => {
    if (updatingTsStatus) return;
    setUpdatingTsStatus(nextStatus);
    try {
      const res = await apiFetch<{ timesheet: MachineryTimesheetDTO }>(
        `/api/timesheets/${ts._id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      if (!res.ok || !res.data) {
        notify({ type: 'error', title: 'Status update failed', message: res.error });
        return;
      }
      notify({ type: 'success', title: `Timesheet marked ${nextStatus}` });
      setPreviewTs(res.data.timesheet);
      await invalidateMachineryQueries();
    } finally {
      setUpdatingTsStatus(null);
    }
  };

  const handleDownloadTimesheet = async (
    ts: MachineryTimesheetDTO,
    format: 'xlsx' | 'pdf'
  ) => {
    const key = `${ts._id}:${format}`;
    if (downloadingTsKey) return;
    setDownloadingTsKey(key);
    try {
      const dl = await downloadReportFile({
        url: `/api/timesheets/${ts._id}/export?format=${format}`,
        format,
        fallbackFileName: `${ts.timesheetCode}.${format}`,
      });
      if (!dl.ok) {
        notify({ type: 'error', title: 'Timesheet download failed', message: dl.error });
        return;
      }
      notify({
        type: 'success',
        title: `Timesheet ${format.toUpperCase()} downloaded`,
        message: dl.fileName,
      });
    } finally {
      setDownloadingTsKey(null);
    }
  };

  const registryColumns: DataColumn<MachineryDTO>[] = [
    {
      key: 'code',
      header: 'ID',
      render: (m) => (
        <span className="font-mono-tabular text-xs font-medium text-zinc-400">
          {m.machineryCode}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Machinery Name',
      render: (m) => (
        <div className="flex items-center gap-2">
          <span dir="auto" className="font-medium text-zinc-100">
            {m.name}
          </span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Type',
      render: (m) => (
        <span dir="auto" className="text-zinc-300">
          {m.category || 'General'}
        </span>
      ),
    },
    {
      key: 'company',
      header: 'Owning Company',
      render: (m) => (
        <span dir="auto" className="text-zinc-200">
          {m.owningCompany || 'ASIK'}
        </span>
      ),
    },
    {
      key: 'driver',
      header: 'Driver',
      render: (m) => (
        <span dir="auto" className="text-zinc-400">
          {m.driverName || m.defaultOperatorName || 'Not specified'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Registry Status',
      render: (m) => <StatusBadge status={m.status} />,
    },
    ...(canViewHistory || canUpdateFleet || canDeleteFleet
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (m: MachineryDTO) => (
              <div
                className="inline-flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                {canViewHistory ? (
                  <Link
                    href={`/machinery/${m._id}/history`}
                    title="Open Activity History"
                    className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] font-medium text-violet-300 hover:bg-violet-500/15"
                  >
                    <History className="h-3 w-3" />
                    History
                  </Link>
                ) : null}
                {canUpdateFleet ? (
                  <button
                    type="button"
                    onClick={() => openEditMachine(m)}
                    title="Edit Machine"
                    className="rounded p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
                {canDeleteFleet ? (
                  <button
                    type="button"
                    onClick={() => setDeleteMachineTarget(m)}
                    title="Delete Machine"
                    className="rounded p-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            ),
          },
        ]
      : []),
  ];

  if (!canViewAnyMachinery) {
    return (
      <div className="space-y-5">
        <PageHeader
          meta={
            <>
              <span>Machinery Timesheet &amp; Fleet Operations</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{operationalDate}</span>
            </>
          }
          title="Machinery Operations"
          description="Company-grouped daily working sheets with 24-hour Entry / Break 1 / Break 2 / Exit time logging and automated weekly totals."
        />
        <AccessDeniedState
          title="Machinery Access Restricted"
          description="You do not have permission to view machinery daily sheets, weekly timesheets, or the fleet registry."
          requiredPermission="machinery.daily.view / machinery.fleet.view"
        />
      </div>
    );
  }

  if (canViewDaily) {
    availableTabs.push({ id: 'daily', label: `Daily Sheet (${dailyRecords.length})` });
  }
  if (canViewDaily || canViewTimesheets) {
    availableTabs.push({ id: 'weekly', label: 'Weekly Timesheet' });
  }
  if (canViewFleet) {
    availableTabs.push({ id: 'registry', label: `Registered Fleet (${machines.length})` });
  }
  const activeTab: TabKey = availableTabs.some((t) => t.id === tab)
    ? tab
    : availableTabs[0]?.id ?? 'daily';

  const isLoading =
    (activeTab === 'daily' && canViewDaily && dailyQuery.isLoading && !dailyQuery.data) ||
    (activeTab === 'registry' && canViewFleet && registryQuery.isLoading && !registryQuery.data);

  const blockingError =
    activeTab === 'daily'
      ? canViewDaily && !dailyQuery.data
        ? dailyQuery.error
        : null
      : activeTab === 'registry'
        ? canViewFleet && !registryQuery.data
          ? registryQuery.error
          : null
        : null;

  const backgroundRefreshError =
    activeTab === 'daily'
      ? (canViewDaily && dailyQuery.data ? dailyQuery.error : null) ||
        (canViewFleet && !registryQuery.data ? registryQuery.error : null)
      : activeTab === 'weekly'
        ? (weeklyQuery.data ? weeklyQuery.error : null) ||
          (canViewTimesheets && timesheetsQuery.data ? timesheetsQuery.error : null)
        : activeTab === 'registry'
          ? canViewFleet && registryQuery.data
            ? registryQuery.error
            : null
          : null;

  return (
    <div className="space-y-5 pb-20">
      <PageHeader
        meta={
          <>
            <span>Machinery Timesheet &amp; Fleet Operations</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{operationalDate}</span>
          </>
        }
        title="Machinery Operations"
        description="Company-grouped daily working sheets with 24-hour Entry / Break 1 / Break 2 / Exit time logging and automated weekly totals."
        actions={
          canCreateFleet || canCreateDaily ? (
            <>
              {canCreateFleet ? (
                <button
                  type="button"
                  onClick={openCreateMachine}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Machinery
                </button>
              ) : null}
              {canCreateDaily ? (
                <button
                  type="button"
                  onClick={openCreateDaily}
                  disabled={machines.length === 0}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Log Machine Row
                </button>
              ) : null}
            </>
          ) : null
        }
      />

      {/* Segmented Dark Navigation Tabs */}
      <div className="flex w-full items-center gap-1 overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] p-1 sm:inline-flex sm:w-auto">
        {availableTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap',
              activeTab === item.id
                ? 'bg-violet-500/20 text-violet-200 border border-violet-500/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {backgroundRefreshError ? (
        <ErrorState
          title="Background refresh delayed"
          error={backgroundRefreshError}
          onRetry={() => {
            if (canViewDaily) void dailyQuery.refetch();
            if (canViewFleet || canCreateDaily) void registryQuery.refetch();
            if (canViewDaily || canViewTimesheets) void weeklyQuery.refetch();
            if (canViewTimesheets) void timesheetsQuery.refetch();
          }}
        />
      ) : null}

      {isLoading ? (
        <LoadingState rows={6} />
      ) : blockingError ? (
        <ErrorState
          error={blockingError}
          onRetry={() => {
            if (canViewDaily) void dailyQuery.refetch();
            if (canViewFleet || canCreateDaily) void registryQuery.refetch();
          }}
        />
      ) : activeTab === 'daily' ? (
        <>
          {dailyQuery.data ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              <StatCard
                variant="compact"
                label="Logged Today"
                value={dailyQuery.data.summary.totalLogged}
              />
              <StatCard
                variant="compact"
                tone="emerald"
                label="Working"
                value={dailyQuery.data.summary.workingCount}
              />
              <StatCard
                variant="compact"
                tone={dailyQuery.data.summary.incompleteCount > 0 ? 'amber' : 'default'}
                label="Incomplete"
                value={dailyQuery.data.summary.incompleteCount}
                subtext={
                  dailyQuery.data.summary.incompleteCount > 0
                    ? 'Missing Exit or Break 2'
                    : 'All working logs valid'
                }
              />
              <StatCard
                variant="compact"
                label="Non-Working"
                value={
                  dailyQuery.data.summary.notWorkingCount +
                  dailyQuery.data.summary.maintenanceCount +
                  dailyQuery.data.summary.standbyCount
                }
              />
              <StatCard
                variant="compact"
                tone="violet"
                label="Net Working Hours"
                value={formatMinutesToHHMM(dailyQuery.data.summary.totalWorkingMinutes)}
                className="col-span-2 sm:col-span-1"
              />
            </div>
          ) : null}

          <FilterBar>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search machine, company, driver, or notes..."
              className="w-full sm:min-w-[220px] sm:flex-1"
            />
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 sm:w-auto"
            >
              <option value="all">All Owning Companies</option>
              {allCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 sm:w-auto"
            >
              <option value="all">All Statuses</option>
              <option value="working">Working</option>
              <option value="not_working">Not Working</option>
              <option value="maintenance">Maintenance</option>
              <option value="standby">Standby</option>
            </select>
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              {canCreateDaily && unloggedActiveMachines.length > 0 ? (
                <button
                  type="button"
                  disabled={populateActiveMutation.isPending}
                  onClick={() => populateActiveMutation.mutate()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-violet-500/30 bg-violet-500/10 px-3 text-xs font-medium text-violet-200 hover:bg-violet-500/20 disabled:opacity-50 whitespace-nowrap"
                >
                  {populateActiveMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Layers className="h-3.5 w-3.5" />
                  )}
                  {populateActiveMutation.isPending
                    ? 'Loading Fleet...'
                    : `Load Active Fleet (${unloggedActiveMachines.length})`}
                </button>
              ) : null}
              {canExportDailyReport ? (
                <>
                  <button
                    type="button"
                    disabled={exporting || dailyRecords.length === 0}
                    onClick={() => void handleExportDailySheet('xlsx')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-45 whitespace-nowrap"
                  >
                    {exporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    Sheet XLSX
                  </button>
                  <button
                    type="button"
                    disabled={exporting || dailyRecords.length === 0}
                    onClick={() => void handleExportDailySheet('pdf')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-45 whitespace-nowrap"
                  >
                    {exporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-violet-400" />
                    )}
                    Sheet PDF
                  </button>
                </>
              ) : null}
            </div>
          </FilterBar>

          <SavedFilterBar
            module="machinery"
            currentConfig={{
              tab: activeTab,
              search: search.trim() || undefined,
              company: companyFilter !== 'all' ? companyFilter : undefined,
              status: statusFilter as
                | 'all'
                | 'working'
                | 'not_working'
                | 'maintenance'
                | 'standby',
              registrySearch: registrySearch.trim() || undefined,
              registryCompany:
                registryCompanyFilter !== 'all' ? registryCompanyFilter : undefined,
              weeklyCompany:
                weeklyCompanyFilter !== 'all' ? weeklyCompanyFilter : undefined,
              weeklyMachine:
                weeklyMachineFilter !== 'all' ? weeklyMachineFilter : undefined,
              dateMode: 'fixed',
              fixedDate: operationalDate,
            }}
            hasActiveFilters={
              Boolean(search.trim()) ||
              companyFilter !== 'all' ||
              statusFilter !== 'all' ||
              Boolean(registrySearch.trim()) ||
              registryCompanyFilter !== 'all' ||
              weeklyCompanyFilter !== 'all' ||
              weeklyMachineFilter !== 'all'
            }
            onApplyFilter={(cfg) => {
              if (cfg.tab === 'daily' || cfg.tab === 'weekly' || cfg.tab === 'registry') {
                setTab(cfg.tab);
              }
              setSearch(typeof cfg.search === 'string' ? cfg.search : '');
              setCompanyFilter(
                typeof cfg.company === 'string' && cfg.company ? cfg.company : 'all'
              );
              setStatusFilter(
                cfg.status === 'working' ||
                  cfg.status === 'not_working' ||
                  cfg.status === 'maintenance' ||
                  cfg.status === 'standby'
                  ? cfg.status
                  : 'all'
              );
              setRegistrySearch(
                typeof cfg.registrySearch === 'string' ? cfg.registrySearch : ''
              );
              setRegistryCompanyFilter(
                typeof cfg.registryCompany === 'string' && cfg.registryCompany
                  ? cfg.registryCompany
                  : 'all'
              );
              setWeeklyCompanyFilter(
                typeof cfg.weeklyCompany === 'string' && cfg.weeklyCompany
                  ? cfg.weeklyCompany
                  : 'all'
              );
              setWeeklyMachineFilter(
                typeof cfg.weeklyMachine === 'string' && cfg.weeklyMachine
                  ? cfg.weeklyMachine
                  : 'all'
              );
              if (cfg.dateMode === 'today') {
                setOperationalDate(getDamascusToday());
              } else if (
                cfg.dateMode === 'fixed' &&
                typeof cfg.fixedDate === 'string' &&
                isValidDateString(cfg.fixedDate)
              ) {
                setOperationalDate(cfg.fixedDate);
              }
            }}
            onResetFilters={() => {
              setSearch('');
              setCompanyFilter('all');
              setStatusFilter('all');
              setRegistrySearch('');
              setRegistryCompanyFilter('all');
              setWeeklyCompanyFilter('all');
              setWeeklyMachineFilter('all');
            }}
          />

          {groupedDailySections.length === 0 ? (
            <EmptyState
              title={`No machinery rows logged for ${operationalDate}`}
              description="Register machinery in your fleet, then load active machines onto today's sheet or add a single machine log."
              action={
                machines.length === 0 ? (
                  canCreateFleet ? (
                    <button
                      type="button"
                      onClick={openCreateMachine}
                      className="rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500"
                    >
                      Add First Machine
                    </button>
                  ) : undefined
                ) : canCreateDaily ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {unloggedActiveMachines.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => populateActiveMutation.mutate()}
                        className="rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500"
                      >
                        Load Active Fleet ({unloggedActiveMachines.length})
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={openCreateDaily}
                      className="rounded-md border border-white/[0.08] bg-[#161920] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                    >
                      Log Single Machine
                    </button>
                  </div>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-4">
              {groupedDailySections.map((sec) => {
                const isCollapsed = Boolean(collapsedCompanies[sec.company]);
                return (
                  <section
                    key={sec.company}
                    className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedCompanies((prev) => ({
                          ...prev,
                          [sec.company]: !prev[sec.company],
                        }))
                      }
                      className="flex w-full flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] bg-[#161920] px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isCollapsed ? (
                          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
                        )}
                        <span
                          dir="auto"
                          className="font-arabic font-display text-sm font-semibold text-zinc-100 truncate"
                        >
                          {sec.company}
                        </span>
                        <span className="text-xs text-zinc-400 tabular-nums shrink-0">
                          {sec.rows.length} machine{sec.rows.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                        {sec.incompleteCount > 0 ? (
                          <StatusBadge
                            status="incomplete"
                            label={`${sec.incompleteCount} incomplete`}
                          />
                        ) : null}
                        {sec.invalidCount > 0 ? (
                          <StatusBadge
                            status="invalid"
                            label={`${sec.invalidCount} invalid`}
                          />
                        ) : null}
                        <span className="font-mono-tabular text-xs font-semibold text-zinc-200">
                          {formatMinutesToHHMM(sec.companyMinutes)} hrs
                        </span>
                      </div>
                    </button>

                    {!isCollapsed ? (
                      <>
                        {/* Mobile Stacked Shift Cards */}
                        <div className="divide-y divide-white/[0.06] lg:hidden">
                          {sec.rows.map((rec, idx) => {
                            const eff = getEffectiveRow(rec);
                            const isDirty = Boolean(draftEdits[rec._id]);
                            const calc = calculateMachineryWorkingMinutes({
                              dailyStatus: eff.dailyStatus,
                              entryTime: eff.entryTime,
                              break1Time: eff.break1Time,
                              break2Time: eff.break2Time,
                              exitTime: eff.exitTime,
                              allowOvernight: eff.allowOvernight,
                            });
                            const isWorking = eff.dailyStatus === 'working';
                            const machineName =
                              rec.machineryNameSnapshot || rec.machinery?.name || 'Unknown';

                            return (
                              <div
                                key={rec._id}
                                className={cn(
                                  'p-3.5 space-y-2.5 transition-colors',
                                  isDirty && 'bg-violet-500/[0.06]',
                                  !calc.isValid && 'bg-rose-500/[0.06]'
                                )}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono-tabular text-[11px] text-zinc-500">
                                        #{idx + 1}
                                      </span>
                                      {canViewHistory ? (
                                        <Link
                                          href={`/machinery/${rec.machineryId}/history`}
                                          dir="auto"
                                          className="font-arabic text-sm font-medium text-zinc-100 hover:text-violet-300 truncate"
                                        >
                                          {machineName}
                                        </Link>
                                      ) : (
                                        <span
                                          dir="auto"
                                          className="font-arabic text-sm font-medium text-zinc-100 truncate"
                                        >
                                          {machineName}
                                        </span>
                                      )}
                                    </div>
                                    {rec.driverNameSnapshot ? (
                                      <div dir="auto" className="text-[11px] text-zinc-400 truncate">
                                        Driver: {rec.driverNameSnapshot}
                                      </div>
                                    ) : null}
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <div className="text-right font-mono-tabular">
                                      {!calc.isValid ? (
                                        <span className="text-xs font-semibold text-rose-400">
                                          Error
                                        </span>
                                      ) : calc.recordStatus === 'incomplete' ? (
                                        <span className="text-xs text-amber-400">—</span>
                                      ) : (
                                        <span className="text-xs font-semibold text-zinc-100">
                                          {formatMinutesToHHMM(calc.netWorkingMinutes)}
                                        </span>
                                      )}
                                    </div>
                                    <StatusBadge status={calc.recordStatus} />
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    disabled={!canUpdateDaily}
                                    value={eff.dailyStatus}
                                    onChange={(e) =>
                                      updateRowDraft(rec, {
                                        dailyStatus: e.target.value as MachineryDailyStatus,
                                      })
                                    }
                                    className="h-8 rounded-md border border-white/[0.08] bg-[#0c0e12] px-2 text-xs text-zinc-200 focus:border-violet-500 focus:outline-none disabled:opacity-60"
                                  >
                                    <option value="working">Working</option>
                                    <option value="maintenance">Maintenance</option>
                                    <option value="standby">Standby</option>
                                    <option value="not_working">Not Working</option>
                                  </select>
                                  {isWorking && canUpdateDaily ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateRowDraft(rec, {
                                          allowOvernight: !eff.allowOvernight,
                                        })
                                      }
                                      className={cn(
                                        'inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors',
                                        eff.allowOvernight
                                          ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                                          : 'border-white/[0.08] bg-[#0c0e12] text-zinc-400'
                                      )}
                                    >
                                      <Moon className="h-3 w-3" />
                                      {eff.allowOvernight ? 'Overnight' : '24h'}
                                    </button>
                                  ) : null}
                                  {(canUpdateDaily || canDeleteDaily) ? (
                                    <div className="ml-auto flex items-center gap-1">
                                      {canUpdateDaily ? (
                                        <button
                                          type="button"
                                          onClick={() => openEditDaily(rec)}
                                          className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                                        >
                                          <Edit3 className="h-3 w-3" />
                                          Edit
                                        </button>
                                      ) : null}
                                      {canDeleteDaily ? (
                                        <button
                                          type="button"
                                          onClick={() => setDeleteDailyTarget(rec)}
                                          aria-label="Delete row"
                                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <span className="mb-0.5 block text-[10px] font-medium text-zinc-500">
                                      Entry
                                    </span>
                                    <TimeField24
                                      ariaLabel="Entry time"
                                      value={eff.entryTime}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { entryTime: v })}
                                    />
                                  </div>
                                  <div>
                                    <span className="mb-0.5 block text-[10px] font-medium text-zinc-500">
                                      Exit
                                    </span>
                                    <TimeField24
                                      ariaLabel="Exit time"
                                      value={eff.exitTime}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { exitTime: v })}
                                    />
                                  </div>
                                  <div>
                                    <span className="mb-0.5 block text-[10px] font-medium text-zinc-500">
                                      Break 1
                                    </span>
                                    <TimeField24
                                      ariaLabel="Break 1 time"
                                      value={eff.break1Time}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { break1Time: v })}
                                    />
                                  </div>
                                  <div>
                                    <span className="mb-0.5 block text-[10px] font-medium text-zinc-500">
                                      Break 2
                                    </span>
                                    <TimeField24
                                      ariaLabel="Break 2 time"
                                      value={eff.break2Time}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { break2Time: v })}
                                    />
                                  </div>
                                </div>

                                <input
                                  type="text"
                                  dir="auto"
                                  disabled={!canUpdateDaily}
                                  value={eff.notes}
                                  onChange={(e) =>
                                    updateRowDraft(rec, { notes: e.target.value })
                                  }
                                  placeholder="Notes..."
                                  className="h-8 w-full rounded-md border border-white/[0.08] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-violet-500/70 focus:outline-none disabled:opacity-60"
                                />
                              </div>
                            );
                          })}
                        </div>

                        {/* Desktop Inline Spreadsheet */}
                        <div className="hidden overflow-x-auto lg:block">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead className="border-b border-white/[0.07] bg-[#12141a] text-[11px] font-medium text-zinc-400">
                              <tr>
                                <th className="w-10 px-3 py-2 text-center">No.</th>
                              <th className="min-w-[185px] px-3 py-2">Machinery</th>
                              <th className="w-28 px-2 py-2">Entry</th>
                              <th className="w-28 px-2 py-2">Break 1</th>
                              <th className="w-28 px-2 py-2">Break 2</th>
                              <th className="w-28 px-2 py-2">Exit</th>
                              <th className="min-w-[160px] px-2 py-2">Notes</th>
                              <th className="w-24 px-3 py-2 text-right">Net Hrs</th>
                              <th className="w-28 px-2 py-2">Status</th>
                              {canUpdateDaily || canDeleteDaily ? (
                                <th className="w-24 px-3 py-2 text-right">Actions</th>
                              ) : null}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.05]">
                            {sec.rows.map((rec, idx) => {
                              const eff = getEffectiveRow(rec);
                              const isDirty = Boolean(draftEdits[rec._id]);
                              const calc = calculateMachineryWorkingMinutes({
                                dailyStatus: eff.dailyStatus,
                                entryTime: eff.entryTime,
                                break1Time: eff.break1Time,
                                break2Time: eff.break2Time,
                                exitTime: eff.exitTime,
                                allowOvernight: eff.allowOvernight,
                              });
                              const isWorking = eff.dailyStatus === 'working';

                              return (
                                <tr
                                  key={rec._id}
                                  className={cn(
                                    'transition-colors hover:bg-white/[0.02]',
                                    isDirty && 'bg-violet-500/[0.06]',
                                    !calc.isValid && 'bg-rose-500/[0.06]'
                                  )}
                                >
                                  <td className="px-3 py-2 text-center font-mono-tabular text-zinc-400">
                                    {idx + 1}
                                  </td>
                                  <td className="px-3 py-2">
                                    {canViewHistory ? (
                                      <Link
                                        href={`/machinery/${rec.machineryId}/history`}
                                        dir="auto"
                                        className="font-medium text-zinc-100 leading-snug hover:text-violet-300 transition-colors"
                                      >
                                        {rec.machineryNameSnapshot || rec.machinery?.name || 'Unknown'}
                                      </Link>
                                    ) : (
                                      <span dir="auto" className="font-medium text-zinc-100 leading-snug">
                                        {rec.machineryNameSnapshot || rec.machinery?.name || 'Unknown'}
                                      </span>
                                    )}
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                                      <select
                                        disabled={!canUpdateDaily}
                                        value={eff.dailyStatus}
                                        onChange={(e) =>
                                          updateRowDraft(rec, {
                                            dailyStatus: e.target.value as MachineryDailyStatus,
                                          })
                                        }
                                        className="rounded border border-white/[0.08] bg-[#0c0e12] px-1.5 py-0.5 text-[11px] text-zinc-300 focus:border-violet-500 focus:outline-none disabled:opacity-60"
                                      >
                                        <option value="working">Working</option>
                                        <option value="maintenance">Maintenance</option>
                                        <option value="standby">Standby</option>
                                        <option value="not_working">Not Working</option>
                                      </select>
                                      {rec.driverNameSnapshot ? (
                                        <span dir="auto" className="truncate max-w-[120px]">
                                          {rec.driverNameSnapshot}
                                        </span>
                                      ) : null}
                                      {isWorking && canUpdateDaily ? (
                                        <button
                                          type="button"
                                          title="Toggle overnight shift"
                                          onClick={() =>
                                            updateRowDraft(rec, {
                                              allowOvernight: !eff.allowOvernight,
                                            })
                                          }
                                          className={cn(
                                            'inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] border transition-colors',
                                            eff.allowOvernight
                                              ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                                              : 'border-white/[0.07] text-zinc-500 hover:text-zinc-300'
                                          )}
                                        >
                                          <Moon className="h-2.5 w-2.5" />
                                          {eff.allowOvernight ? 'Overnight' : '24h'}
                                        </button>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td className="px-2 py-2">
                                    <TimeField24
                                      ariaLabel="Entry time"
                                      value={eff.entryTime}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { entryTime: v })}
                                    />
                                  </td>
                                  <td className="px-2 py-2">
                                    <TimeField24
                                      ariaLabel="Break 1 time"
                                      value={eff.break1Time}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { break1Time: v })}
                                    />
                                  </td>
                                  <td className="px-2 py-2">
                                    <TimeField24
                                      ariaLabel="Break 2 time"
                                      value={eff.break2Time}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { break2Time: v })}
                                    />
                                  </td>
                                  <td className="px-2 py-2">
                                    <TimeField24
                                      ariaLabel="Exit time"
                                      value={eff.exitTime}
                                      disabled={!canUpdateDaily || !isWorking}
                                      onChange={(v) => updateRowDraft(rec, { exitTime: v })}
                                    />
                                  </td>
                                  <td className="px-2 py-2">
                                    <input
                                      type="text"
                                      dir="auto"
                                      disabled={!canUpdateDaily}
                                      value={eff.notes}
                                      onChange={(e) =>
                                        updateRowDraft(rec, { notes: e.target.value })
                                      }
                                      placeholder="Notes..."
                                      className="h-8 w-full rounded-md border border-white/[0.08] bg-[#0c0e12] px-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-violet-500/70 focus:outline-none disabled:opacity-60"
                                    />
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono-tabular">
                                    {!calc.isValid ? (
                                      <span
                                        title={calc.error}
                                        className="font-semibold text-rose-400"
                                      >
                                        Error
                                      </span>
                                    ) : calc.recordStatus === 'incomplete' ? (
                                      <span
                                        title={calc.validationNote}
                                        className="text-amber-400"
                                      >
                                        —
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-zinc-100">
                                        {formatMinutesToHHMM(calc.netWorkingMinutes)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-2 py-2">
                                    <div title={calc.error || calc.validationNote || ''}>
                                      <StatusBadge status={calc.recordStatus} />
                                    </div>
                                  </td>
                                  {canUpdateDaily || canDeleteDaily ? (
                                    <td className="px-3 py-2 text-right">
                                      <div className="inline-flex items-center gap-1">
                                        {canUpdateDaily ? (
                                          <button
                                            type="button"
                                            onClick={() => openEditDaily(rec)}
                                            title="Full edit dialog"
                                            className="rounded p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
                                          >
                                            <Edit3 className="h-3.5 w-3.5" />
                                          </button>
                                        ) : null}
                                        {canDeleteDaily ? (
                                          <button
                                            type="button"
                                            onClick={() => setDeleteDailyTarget(rec)}
                                            title="Delete row"
                                            className="rounded p-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        ) : null}
                                      </div>
                                    </td>
                                  ) : null}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        </div>
                      </>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : activeTab === 'weekly' ? (
        /* Weekly Timesheet Tab: Live 7-Day Matrix + Issued Snapshots */
        <div className="space-y-6">
          <FilterBar>
            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-medium text-zinc-400">
                Week Containing Date
              </label>
              <input
                type="date"
                value={tsAnchorDate}
                onChange={(e) => setCustomAnchorDate(e.target.value)}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 sm:w-auto"
              />
            </div>
            <div className="w-full sm:min-w-[180px] sm:w-auto">
              <label className="block text-[11px] font-medium text-zinc-400">
                Filter Company
              </label>
              <select
                value={weeklyCompanyFilter}
                onChange={(e) => setWeeklyCompanyFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-200"
              >
                <option value="all">All Owning Companies</option>
                {(weeklyQuery.data?.companies ?? allCompanies).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-full sm:min-w-[200px] sm:flex-1">
              <label className="block text-[11px] font-medium text-zinc-400">
                Filter Machine
              </label>
              <select
                value={weeklyMachineFilter}
                onChange={(e) => setWeeklyMachineFilter(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-200"
              >
                <option value="all">All Machinery</option>
                {machines.map((m) => (
                  <option key={m._id} value={m._id}>
                    {m.name} ({m.owningCompany || 'ASIK'})
                  </option>
                ))}
              </select>
            </div>
          </FilterBar>

          {weeklyQuery.isLoading && !weeklyQuery.data ? (
            <LoadingState rows={5} />
          ) : weeklyQuery.error && !weeklyQuery.data ? (
            <ErrorState
              error={weeklyQuery.error}
              onRetry={() => void weeklyQuery.refetch()}
            />
          ) : weeklyQuery.data ? (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <StatCard
                  variant="compact"
                  label="Operational Week"
                  value={`${weeklyQuery.data.weekStartDate} → ${weeklyQuery.data.weekEndDate}`}
                  className="col-span-2"
                />
                <StatCard
                  variant="compact"
                  tone="violet"
                  label="Weekly Grand Total"
                  value={formatMinutesToHHMM(weeklyQuery.data.summary.grandTotalMinutes)}
                  subtext={`${formatMinutesToDecimalHours(
                    weeklyQuery.data.summary.grandTotalMinutes
                  )} decimal hrs`}
                />
                <StatCard
                  variant="compact"
                  tone={weeklyQuery.data.summary.totalIncompleteDays > 0 ? 'amber' : 'emerald'}
                  label="Incomplete Days"
                  value={weeklyQuery.data.summary.totalIncompleteDays}
                  subtext={
                    weeklyQuery.data.summary.totalIncompleteDays > 0
                      ? 'Excluded from total until completed'
                      : 'All logged days complete'
                  }
                />
              </div>

              {weeklyQuery.data.rows.length === 0 ? (
                <EmptyState
                  title="No machines match weekly filters"
                  description="Clear the company or machine filter to view weekly working totals."
                />
              ) : (
                <>
                  {/* Mobile Weekly Matrix Cards */}
                  <div className="space-y-2.5 md:hidden">
                    {weeklyQuery.data.rows.map((row) => (
                      <div
                        key={row.machineryId}
                        className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {canViewHistory ? (
                              <Link
                                href={`/machinery/${row.machineryId}/history`}
                                dir="auto"
                                className="font-arabic text-sm font-medium text-zinc-100 hover:text-violet-300"
                              >
                                {row.name}
                              </Link>
                            ) : (
                              <div dir="auto" className="font-arabic text-sm font-medium text-zinc-100">
                                {row.name}
                              </div>
                            )}
                            <div dir="auto" className="text-[11px] text-zinc-500 truncate">
                              {row.owningCompany}
                              {row.driverName ? ` · ${row.driverName}` : ''}
                            </div>
                          </div>
                          <div className="text-right font-mono-tabular shrink-0">
                            <div className="text-sm font-semibold text-zinc-100">
                              {formatMinutesToHHMM(row.totalWorkingMinutes)}
                            </div>
                            {row.hasIncomplete ? (
                              <div className="text-[10px] text-amber-400">
                                {row.incompleteDaysCount} inc.
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-7 gap-1">
                          {row.days.map((day, idx) => {
                            const hdr = weeklyQuery.data!.dates[idx];
                            return (
                              <div
                                key={day.date}
                                className="rounded border border-white/[0.06] bg-[#0c0e12] px-1 py-1.5 text-center"
                              >
                                <div className="text-[9px] text-zinc-500">
                                  {hdr ? hdr.dayLabel.slice(0, 2) : ''}
                                </div>
                                <div className="mt-0.5 font-mono-tabular text-[10px]">
                                  {!day.hasRecord ? (
                                    <span className="text-zinc-600">—</span>
                                  ) : !day.isComplete ? (
                                    <span className="text-amber-300">Inc</span>
                                  ) : day.dailyStatus !== 'working' ? (
                                    <span className="text-zinc-500">
                                      {day.dailyStatus.slice(0, 3)}
                                    </span>
                                  ) : (
                                    <span className="text-zinc-200 font-medium">
                                      {formatMinutesToHHMM(day.netWorkingMinutes)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {canGenerateTimesheets ? (
                          <div className="flex justify-end pt-0.5">
                            <button
                              type="button"
                              disabled={issuingTimesheetId !== null}
                              onClick={() => void handleGenerateTimesheet(row.machineryId)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                            >
                              {issuingTimesheetId === row.machineryId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                              ) : (
                                <FileSpreadsheet className="h-3.5 w-3.5 text-violet-400" />
                              )}
                              {issuingTimesheetId === row.machineryId
                                ? 'Issuing...'
                                : 'Issue Snapshot'}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] md:block">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="border-b border-white/[0.08] bg-[#161920] text-[11px] font-medium text-zinc-400">
                        <tr>
                          <th className="px-3 py-2.5">Machine / Company</th>
                        {weeklyQuery.data.dates.map((d) => (
                          <th key={d.date} className="px-2 py-2.5 text-center whitespace-nowrap">
                            <div>{d.dayLabel.slice(0, 3)}</div>
                            <div className="font-mono-tabular text-[10px] text-zinc-500">
                              {d.date.slice(5)}
                            </div>
                          </th>
                        ))}
                        <th className="px-3 py-2.5 text-right">Weekly Total</th>
                        {canGenerateTimesheets ? (
                          <th className="px-3 py-2.5 text-right">Snapshot</th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {weeklyQuery.data.rows.map((row) => (
                        <tr key={row.machineryId} className="hover:bg-white/[0.02]">
                          <td className="px-3 py-2.5">
                            {canViewHistory ? (
                              <Link
                                href={`/machinery/${row.machineryId}/history`}
                                dir="auto"
                                className="font-medium text-zinc-100 hover:text-violet-300 transition-colors"
                              >
                                {row.name}
                              </Link>
                            ) : (
                              <span dir="auto" className="font-medium text-zinc-100">
                                {row.name}
                              </span>
                            )}
                            <div className="text-[11px] text-zinc-500">
                              <span dir="auto">{row.owningCompany}</span>
                              {row.driverName ? ` · ${row.driverName}` : ''}
                            </div>
                          </td>
                          {row.days.map((day) => (
                            <td
                              key={day.date}
                              className="px-2 py-2.5 text-center font-mono-tabular"
                              title={
                                day.hasRecord
                                  ? `Entry ${day.entryTime || '—'} · Exit ${day.exitTime || '—'}`
                                  : 'No daily entry'
                              }
                            >
                              {!day.hasRecord ? (
                                <span className="text-zinc-600">—</span>
                              ) : !day.isComplete ? (
                                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                                  Inc.
                                </span>
                              ) : day.dailyStatus !== 'working' ? (
                                <span className="text-[11px] text-zinc-500">
                                  {day.dailyStatus.slice(0, 4)}
                                </span>
                              ) : (
                                <span className="text-zinc-200">
                                  {formatMinutesToHHMM(day.netWorkingMinutes)}
                                </span>
                              )}
                            </td>
                          ))}
                          <td className="px-3 py-2.5 text-right font-mono-tabular">
                            <div className="font-semibold text-zinc-100">
                              {formatMinutesToHHMM(row.totalWorkingMinutes)}
                            </div>
                            {row.hasIncomplete ? (
                              <div className="text-[10px] text-amber-400">
                                {row.incompleteDaysCount} incomplete
                              </div>
                            ) : null}
                          </td>
                          {canGenerateTimesheets ? (
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                disabled={issuingTimesheetId !== null}
                                onClick={() => void handleGenerateTimesheet(row.machineryId)}
                                className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
                              >
                                {issuingTimesheetId === row.machineryId ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-violet-400" />
                                ) : (
                                  <FileSpreadsheet className="h-3 w-3 text-violet-400" />
                                )}
                                {issuingTimesheetId === row.machineryId ? 'Issuing...' : 'Issue'}
                              </button>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          ) : null}

          {/* Issued Formal Snapshot Archive */}
          {canViewTimesheets ? (
            <div className="space-y-3 pt-2">
              <h2 className="font-display text-sm font-semibold text-zinc-200">
                Issued Weekly Timesheet Snapshots ({timesheetsQuery.data?.length ?? 0})
              </h2>
              {timesheetsQuery.isLoading && !timesheetsQuery.data ? (
                <LoadingState rows={3} />
              ) : timesheetsQuery.error && !timesheetsQuery.data ? (
                <ErrorState
                  error={timesheetsQuery.error}
                  onRetry={() => void timesheetsQuery.refetch()}
                />
              ) : !timesheetsQuery.data || timesheetsQuery.data.length === 0 ? (
                <EmptyState
                  title="No formal weekly snapshots issued yet"
                  description="Click Issue on any machine row above to archive and export a formal weekly timesheet."
                />
              ) : (
                <DataTable
                  compact
                  rowKey={(t) => t._id}
                  data={timesheetsQuery.data}
                  mobileRender={(t) => (
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono-tabular text-[11px] text-zinc-400">
                            {t.timesheetCode}
                          </div>
                          <div dir="auto" className="font-arabic text-sm font-medium text-zinc-100 truncate">
                            {t.machineryName}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {t.owningCompany || 'ASIK'}
                            {t.operatorName ? ` · ${t.operatorName}` : ''}
                          </div>
                        </div>
                        <StatusBadge status={t.status} />
                      </div>
                      <div className="flex items-center justify-between text-xs border-t border-white/[0.05] pt-2">
                        <span className="font-mono-tabular text-zinc-400">
                          {t.weekStartDate} → {t.weekEndDate}
                        </span>
                        <span className="font-mono-tabular font-semibold text-zinc-100">
                          {formatMinutesToHHMM(t.totalWorkingMinutes)} (
                          {formatMinutesToDecimalHours(t.totalWorkingMinutes)}h)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewTs(t)}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                        >
                          <Eye className="h-3 w-3" />
                          Preview
                        </button>
                        {canExportTimesheet ? (
                          <>
                            <button
                              type="button"
                              disabled={downloadingTsKey !== null}
                              onClick={() => void handleDownloadTimesheet(t, 'xlsx')}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                            >
                              {downloadingTsKey === `${t._id}:xlsx` ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              XLSX
                            </button>
                            <button
                              type="button"
                              disabled={downloadingTsKey !== null}
                              onClick={() => void handleDownloadTimesheet(t, 'pdf')}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                            >
                              {downloadingTsKey === `${t._id}:pdf` ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              PDF
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  )}
                  columns={[
                    {
                      key: 'code',
                      header: 'Timesheet ID',
                      render: (t) => (
                        <span className="font-mono-tabular text-xs font-medium text-zinc-200">
                          {t.timesheetCode}
                        </span>
                      ),
                    },
                    {
                      key: 'machine',
                      header: 'Machinery / Company',
                      render: (t) => (
                        <div>
                          <div dir="auto" className="font-medium text-zinc-100">
                            {t.machineryName}
                          </div>
                          <div className="text-xs text-zinc-500">
                            {t.owningCompany || 'ASIK'}
                            {t.operatorName ? ` · ${t.operatorName}` : ''}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'week',
                      header: 'Week Range',
                      render: (t) => (
                        <span className="font-mono-tabular text-xs text-zinc-300">
                          {t.weekStartDate} → {t.weekEndDate}
                        </span>
                      ),
                    },
                    {
                      key: 'total',
                      header: 'Total Hours',
                      align: 'right',
                      render: (t) => (
                        <span className="font-mono-tabular font-semibold text-zinc-100">
                          {formatMinutesToHHMM(t.totalWorkingMinutes)} (
                          {formatMinutesToDecimalHours(t.totalWorkingMinutes)}h)
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (t) => <StatusBadge status={t.status} />,
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      align: 'right',
                      render: (t) => (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewTs(t)}
                            className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                          >
                            <Eye className="h-3 w-3" />
                            Preview
                          </button>
                          {canExportTimesheet ? (
                            <>
                              <button
                                type="button"
                                disabled={downloadingTsKey !== null}
                                onClick={() => void handleDownloadTimesheet(t, 'xlsx')}
                                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                              >
                                {downloadingTsKey === `${t._id}:xlsx` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Download className="h-3 w-3" />
                                )}
                                XLSX
                              </button>
                              <button
                                type="button"
                                disabled={downloadingTsKey !== null}
                                onClick={() => void handleDownloadTimesheet(t, 'pdf')}
                                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                              >
                                {downloadingTsKey === `${t._id}:pdf` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Download className="h-3 w-3" />
                                )}
                                PDF
                              </button>
                            </>
                          ) : null}
                        </div>
                      ),
                    },
                  ]}
                />
              )}
            </div>
          ) : null}
        </div>
      ) : machines.length === 0 ? (
        <EmptyState
          title="No machinery registered yet"
          description="Register equipment with just Machinery Name, Owning Company, and optional Driver Name."
          action={
            canCreateFleet ? (
              <button
                type="button"
                onClick={openCreateMachine}
                className="rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500"
              >
                Add Machinery
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          <FilterBar>
            <SearchInput
              value={registrySearch}
              onChange={setRegistrySearch}
              placeholder="Search by machinery name, type, ID, or driver..."
              className="w-full sm:min-w-[240px] sm:flex-1"
            />
            <select
              value={registryCompanyFilter}
              onChange={(e) => setRegistryCompanyFilter(e.target.value)}
              className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 sm:w-auto"
            >
              <option value="all">All Owner Companies</option>
              {allCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {(registrySearch || registryCompanyFilter !== 'all') ? (
              <button
                type="button"
                onClick={() => {
                  setRegistrySearch('');
                  setRegistryCompanyFilter('all');
                }}
                className="h-9 w-full rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] sm:w-auto"
              >
                Clear filters
              </button>
            ) : null}
          </FilterBar>

          {filteredRegistryMachines.length === 0 ? (
            <EmptyState
              title="No matching machinery records"
              description="Try adjusting your name, type, or owner company filter."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setRegistrySearch('');
                    setRegistryCompanyFilter('all');
                  }}
                  className="rounded-md border border-white/[0.08] bg-[#161920] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                >
                  Clear Filters
                </button>
              }
            />
          ) : (
            <DataTable
              compact
              columns={registryColumns}
              data={filteredRegistryMachines}
              rowKey={(m) => m._id}
              onRowClick={canViewHistory ? openMachineHistory : undefined}
              mobileRender={(m) => (
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                        <span className="font-mono-tabular">{m.machineryCode}</span>
                        <span aria-hidden="true">·</span>
                        <span dir="auto" className="truncate">
                          {m.category || 'General'}
                        </span>
                      </div>
                      <div dir="auto" className="font-arabic text-sm font-medium text-zinc-100">
                        {m.name}
                      </div>
                      <div dir="auto" className="text-xs text-zinc-400 truncate">
                        {m.owningCompany || 'ASIK'}
                        {m.driverName || m.defaultOperatorName
                          ? ` · ${m.driverName || m.defaultOperatorName}`
                          : ''}
                      </div>
                    </div>
                    <StatusBadge status={m.status} />
                  </div>
                  {(canViewHistory || canUpdateFleet || canDeleteFleet) ? (
                    <div
                      className="flex flex-wrap items-center justify-end gap-1.5 border-t border-white/[0.05] pt-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {canViewHistory ? (
                        <Link
                          href={`/machinery/${m._id}/history`}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-violet-300 hover:bg-violet-500/15"
                        >
                          <History className="h-3.5 w-3.5" />
                          History
                        </Link>
                      ) : null}
                      {canUpdateFleet ? (
                        <button
                          type="button"
                          onClick={() => openEditMachine(m)}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                      ) : null}
                      {canDeleteFleet ? (
                        <button
                          type="button"
                          onClick={() => setDeleteMachineTarget(m)}
                          aria-label="Delete machine"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            />
          )}
        </div>
      )}

      {/* Sticky Save Bar when inline draft edits are pending */}
      {canUpdateDaily && activeTab === 'daily' && draftEditIds.length > 0 ? (
        <div className="fixed inset-x-3 bottom-3 z-40 flex flex-col items-stretch justify-between gap-3 rounded-lg border border-violet-500/40 bg-[#161920] px-3.5 py-3 shadow-2xl sm:inset-x-auto sm:bottom-4 sm:left-1/2 sm:w-[calc(100%-2rem)] sm:max-w-2xl sm:-translate-x-1/2 sm:flex-row sm:items-center sm:px-4">
          <div className="flex items-center gap-2.5 text-xs">
            {hasInvalidDraft ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <Save className="h-4 w-4 shrink-0 text-violet-400" />
            )}
            <div>
              <div className="font-medium text-zinc-100">
                {draftEditIds.length} unsaved row edit{draftEditIds.length === 1 ? '' : 's'}
              </div>
              <div className="text-[11px] text-zinc-400">
                {hasInvalidDraft
                  ? 'Fix invalid time sequence rows before saving.'
                  : 'Drafts are protected locally in IndexedDB until saved.'}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDraftEdits({});
                void deleteOfflineDraft(`machinery-sheet:${operationalDate}`);
              }}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-white/[0.08] bg-[#111318] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] sm:h-8"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Discard
            </button>
            <button
              type="button"
              disabled={hasInvalidDraft || batchSaveMutation.isPending}
              onClick={() => batchSaveMutation.mutate()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50 sm:h-8"
            >
              {batchSaveMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {batchSaveMutation.isPending
                ? 'Saving...'
                : `Save Changes (${draftEditIds.length})`}
            </button>
          </div>
        </div>
      ) : null}

      {/* Simplified Create / Full Edit Machinery Modal */}
      <FormDialog
        open={machineModalOpen}
        onClose={() => setMachineModalOpen(false)}
        title={editingMachine ? 'Edit Machinery' : 'Add Machinery'}
        description={
          editingMachine
            ? 'Updates apply to future logs only. Historical daily records keep their saved snapshots.'
            : 'Code is generated automatically. Enter machinery name, owning company, and optional driver.'
        }
      >
        <form onSubmit={handleSaveMachine} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Machinery Name *
            </label>
            <input
              type="text"
              dir="auto"
              required
              minLength={2}
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="e.g., باكر كتربلر / بوب كات / رافعة"
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Owning Company *
            </label>
            <input
              type="text"
              dir="auto"
              list="owning-companies-list"
              required
              value={mOwningCompany}
              onChange={(e) => setMOwningCompany(e.target.value)}
              placeholder="Select existing company or type new name..."
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
            />
            <datalist id="owning-companies-list">
              {allCompanies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Machinery Type
              </label>
              <input
                type="text"
                dir="auto"
                value={mCategory}
                onChange={(e) => setMCategory(e.target.value)}
                placeholder="e.g., Excavator, Loader, Crane"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Driver Name (optional)
              </label>
              <input
                type="text"
                dir="auto"
                value={mDriverName}
                onChange={(e) => setMDriverName(e.target.value)}
                placeholder="e.g., أبو أحمد"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>

          {editingMachine ? (
            <>
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Machinery ID
                  </label>
                  <input
                    type="text"
                    required
                    value={mCode}
                    onChange={(e) => setMCode(e.target.value)}
                    className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Registry Status
                  </label>
                  <select
                    value={mStatus}
                    onChange={(e) =>
                      setMStatus(e.target.value as MachineryPermanentStatus)
                    }
                    className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                  >
                    <option value="active">Active</option>
                    <option value="maintenance">Under Maintenance</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Plate / Serial No.
                  </label>
                  <input
                    type="text"
                    value={mPlate}
                    onChange={(e) => setMPlate(e.target.value)}
                    className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Notes
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={mNotes}
                    onChange={(e) => setMNotes(e.target.value)}
                    className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                  />
                </div>
              </div>
            </>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              disabled={savingMachine}
              onClick={() => setMachineModalOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingMachine}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingMachine ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingMachine
                ? 'Saving...'
                : editingMachine
                  ? 'Save Changes'
                  : 'Add Machinery'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Single Daily Machinery Log Modal */}
      <FormDialog
        open={dailyModalOpen}
        onClose={() => setDailyModalOpen(false)}
        title={
          editingDaily
            ? `Edit Daily Log (${operationalDate})`
            : `Log Machinery Row (${operationalDate})`
        }
        description="Net Working Time = (Exit - Entry) - (Break 2 - Break 1), verified in integer minutes."
      >
        <form onSubmit={handleSaveDailyModal} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-300">
                Machine *
              </label>
              <select
                required
                disabled={Boolean(editingDaily)}
                value={dMachineryId}
                onChange={(e) => {
                  const id = e.target.value;
                  setDMachineryId(id);
                  const found = machines.find((m) => m._id === id);
                  if (found) {
                    setDDriver(found.driverName || found.defaultOperatorName || '');
                  }
                }}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 disabled:opacity-50"
              >
                {machines.map((m) => (
                  <option key={m._id} value={m._id}>
                    {m.name} ({m.owningCompany || 'ASIK'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Session #
              </label>
              <input
                type="number"
                min={1}
                max={5}
                disabled={Boolean(editingDaily)}
                value={dSession}
                onChange={(e) => setDSession(Number(e.target.value))}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Daily Operational Status *
              </label>
              <select
                value={dStatus}
                onChange={(e) => setDStatus(e.target.value as MachineryDailyStatus)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              >
                <option value="working">Working</option>
                <option value="not_working">Not Working</option>
                <option value="maintenance">Under Maintenance</option>
                <option value="standby">Standby</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dOvernight}
                  onChange={(e) => setDOvernight(e.target.checked)}
                  className="rounded border-white/20 bg-[#0c0e12]"
                />
                Allow overnight shift crossing 00:00
              </label>
            </div>
          </div>

          {dStatus === 'working' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <TimeField24
                label="Entry"
                value={dEntry}
                onChange={setDEntry}
                compact={false}
              />
              <TimeField24
                label="Break 1"
                value={dBreak1}
                onChange={setDBreak1}
                compact={false}
              />
              <TimeField24
                label="Break 2"
                value={dBreak2}
                onChange={setDBreak2}
                compact={false}
              />
              <TimeField24
                label="Exit"
                value={dExit}
                onChange={setDExit}
                compact={false}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">Driver</label>
              <input
                type="text"
                dir="auto"
                value={dDriver}
                onChange={(e) => setDDriver(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Work Location
              </label>
              <input
                type="text"
                dir="auto"
                value={dLocation}
                onChange={(e) => setDLocation(e.target.value)}
                placeholder="e.g., Terminal 2 East"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">Notes</label>
            <textarea
              rows={2}
              dir="auto"
              value={dNotes}
              onChange={(e) => setDNotes(e.target.value)}
              className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-sm text-zinc-100"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              disabled={savingDaily}
              onClick={() => setDailyModalOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingDaily}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingDaily ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingDaily ? 'Saving...' : 'Save Row'}
            </button>
          </div>
        </form>
      </FormDialog>


      {/* Weekly Timesheet Snapshot Preview & Approval Modal */}
      <FormDialog
        open={Boolean(previewTs)}
        onClose={() => setPreviewTs(null)}
        title={previewTs ? `Timesheet Preview — ${previewTs.timesheetCode}` : ''}
        maxWidthClass="max-w-4xl"
      >
        {previewTs ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
              <div>
                <div className="text-xs font-semibold text-zinc-100">
                  ASIK Engineering Construction · Damascus International Airport — Terminal 2
                </div>
                <div className="text-xs text-zinc-400">
                  <span dir="auto">{previewTs.machineryName}</span>
                  {previewTs.owningCompany ? ` (${previewTs.owningCompany})` : ''} · Week:{' '}
                  {previewTs.weekStartDate} to {previewTs.weekEndDate}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <StatusBadge status={previewTs.status} />
                {canReviewTimesheets && previewTs.status === 'generated' ? (
                  <button
                    type="button"
                    disabled={updatingTsStatus !== null}
                    onClick={() => void handleUpdateTimesheetStatus(previewTs, 'reviewed')}
                    className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    {updatingTsStatus === 'reviewed' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    Mark Reviewed
                  </button>
                ) : null}
                {canReviewTimesheets && previewTs.status !== 'approved' ? (
                  <button
                    type="button"
                    disabled={updatingTsStatus !== null}
                    onClick={() => void handleUpdateTimesheetStatus(previewTs, 'approved')}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {updatingTsStatus === 'approved' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    Approve &amp; Lock
                  </button>
                ) : null}
                {canExportTimesheet ? (
                  <>
                    <button
                      type="button"
                      disabled={downloadingTsKey !== null}
                      onClick={() => void handleDownloadTimesheet(previewTs, 'xlsx')}
                      className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      {downloadingTsKey === `${previewTs._id}:xlsx` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      Excel
                    </button>
                    <button
                      type="button"
                      disabled={downloadingTsKey !== null}
                      onClick={() => void handleDownloadTimesheet(previewTs, 'pdf')}
                      className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      {downloadingTsKey === `${previewTs._id}:pdf` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      PDF
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                >
                  <Printer className="h-3 w-3" />
                  Print
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-[#161920] text-zinc-400">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Day</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Entry</th>
                    <th className="px-3 py-2">Break 1</th>
                    <th className="px-3 py-2">Break 2</th>
                    <th className="px-3 py-2">Exit</th>
                    <th className="px-3 py-2 text-right">Net Hrs</th>
                    <th className="px-3 py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {previewTs.dailyRows.map((row) => (
                    <tr key={row.date}>
                      <td className="px-3 py-2 font-mono-tabular text-zinc-200">
                        {row.date}
                      </td>
                      <td className="px-3 py-2 text-zinc-300">{row.dayLabel}</td>
                      <td className="px-3 py-2">
                        <StatusBadge status={row.dailyStatus} />
                      </td>
                      <td className="px-3 py-2 font-mono-tabular text-zinc-300">
                        {row.entryTime || row.startTime || '—'}
                      </td>
                      <td className="px-3 py-2 font-mono-tabular text-zinc-300">
                        {row.break1Time || '—'}
                      </td>
                      <td className="px-3 py-2 font-mono-tabular text-zinc-300">
                        {row.break2Time || '—'}
                      </td>
                      <td className="px-3 py-2 font-mono-tabular text-zinc-300">
                        {row.exitTime || row.endTime || '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono-tabular font-semibold text-zinc-100">
                        {row.isComplete
                          ? formatMinutesToHHMM(row.netWorkingMinutes)
                          : 'Incomplete'}
                      </td>
                      <td dir="auto" className="px-3 py-2 text-zinc-400">
                        {row.notes || '—'}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-white/[0.1] bg-[#161920] font-semibold">
                    <td colSpan={7} className="px-3 py-2.5 text-zinc-200">
                      WEEKLY TOTAL WORKING HOURS
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-tabular text-zinc-100">
                      {formatMinutesToHHMM(previewTs.totalWorkingMinutes)} (
                      {formatMinutesToDecimalHours(previewTs.totalWorkingMinutes)}h)
                    </td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </FormDialog>

      {/* Delete Machine Confirmation */}
      <ConfirmationDialog
        open={Boolean(deleteMachineTarget)}
        onClose={() => !deletingMachine && setDeleteMachineTarget(null)}
        title={`Remove ${deleteMachineTarget?.name || 'Machinery'}?`}
        whatWillHappen="Permanently removes this machinery record from the registry if it has zero historical daily logs."
        affectedRecords={`${deleteMachineTarget?.machineryCode} · ${deleteMachineTarget?.name}`}
        reversible={false}
        confirmLabel="Remove Machinery"
        loading={deletingMachine}
        onConfirm={async () => {
          if (!deleteMachineTarget || deletingMachine) return;
          setDeletingMachine(true);
          try {
            const res = await apiFetch(`/api/machinery/${deleteMachineTarget._id}`, {
              method: 'DELETE',
            });
            setDeleteMachineTarget(null);
            if (!res.ok) {
              notify({ type: 'error', title: 'Cannot remove machinery', message: res.error });
              return;
            }
            notify({ type: 'success', title: 'Machinery removed' });
            await invalidateMachineryQueries();
          } finally {
            setDeletingMachine(false);
          }
        }}
      />

      {/* Delete Daily Machinery Log Confirmation */}
      <ConfirmationDialog
        open={Boolean(deleteDailyTarget)}
        onClose={() => !deletingDaily && setDeleteDailyTarget(null)}
        title="Delete Daily Machinery Log?"
        whatWillHappen="Removes this daily machinery working-hours entry for the selected operational date."
        affectedRecords={`${deleteDailyTarget?.machineryNameSnapshot || deleteDailyTarget?.machinery?.name || 'Machine'} (${operationalDate})`}
        reversible={false}
        confirmLabel="Delete Daily Log"
        loading={deletingDaily}
        onConfirm={async () => {
          if (!deleteDailyTarget || deletingDaily) return;
          setDeletingDaily(true);
          try {
            const targetId = deleteDailyTarget._id;
            const res = await apiFetch(`/api/machinery/daily/${targetId}`, {
              method: 'DELETE',
            });
            setDeleteDailyTarget(null);
            if (!res.ok) {
              notify({ type: 'error', title: 'Delete failed', message: res.error });
              return;
            }
            setDraftEdits((prev) => {
              const next = { ...prev };
              delete next[targetId];
              persistDraftToIdb(next);
              return next;
            });
            notify({ type: 'success', title: 'Daily machinery record deleted' });
            await invalidateMachineryQueries();
          } finally {
            setDeletingDaily(false);
          }
        }}
      />
    </div>
  );
}
