'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  Download,
  Eye,
  Printer,
  LoaderCircle,
  RotateCcw,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { apiFetch, downloadReportFile, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/ui/PagePrimitives';
import { DataTable, DataColumn } from '@/components/ui/DataTable';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/DataStates';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import type {
  AttendanceStatusFilter,
  DistributionStatusFilter,
  MachineryDTO,
  MachineryTimesheetDTO,
  ReportFormat,
  ReportType,
} from '@/types/domain';
import type { ReportDataset } from '@/lib/reports/types';

interface GeneratedReportSummary {
  _id: string;
  reportType: ReportType;
  title: string;
  format: ReportFormat;
  operationalDate: string;
  dateRangeEnd?: string;
  fileName: string;
  recordCount: number;
  generatedByName: string;
  createdAt: string;
}

interface DistributionGroupSummaryItem {
  _id: string;
  name: string;
  responsiblePerson: string;
}

const REPORT_OPTIONS: Array<{
  type: ReportType;
  label: string;
  description: string;
  usesRange?: boolean;
  rangeOptional?: boolean;
  usesTimesheet?: boolean;
  usesCompany?: boolean;
  usesMachinery?: boolean;
  usesResponsibleEngineer?: boolean;
  usesAttendanceStatus?: boolean;
  usesDistributionStatus?: boolean;
}> = [
  {
    type: 'daily_distribution',
    label: 'Daily Workforce Distribution Report',
    description:
      'Primary management report with Executive Summary, Worker Distribution Details, Engineer/Group Summary, and Exceptions.',
    usesResponsibleEngineer: true,
    usesAttendanceStatus: true,
    usesDistributionStatus: true,
  },
  {
    type: 'daily_attendance',
    label: 'Attendance Report (Single Day or Date Range)',
    description:
      'Recorded Morning T2 attendance distinguishing Present, Late, explicitly recorded Absent, and Not Recorded.',
    usesRange: true,
    rangeOptional: true,
    usesAttendanceStatus: true,
  },
  {
    type: 'undistributed_workers',
    label: 'Undistributed Workers Report',
    description: 'Present Morning T2 workers not yet assigned to any distribution group.',
  },
  {
    type: 'daily_machinery',
    label: 'Daily Machinery Report (تسجيل عمل الآليات)',
    description:
      'Paper-timesheet RTL sheet grouped by owning company with Type, Driver, Entry, Break 1, Break 2, Exit, Net Hours, and Notes.',
    usesCompany: true,
    usesMachinery: true,
  },
  {
    type: 'weekly_timesheet',
    label: 'Weekly Machinery Timesheet',
    description:
      '7-day machine hours matrix across the operational week (or a specific saved timesheet snapshot).',
    usesCompany: true,
    usesMachinery: true,
    usesTimesheet: true,
  },
  {
    type: 'machinery_hours_summary',
    label: 'Machinery Working Hours Summary',
    description: 'Aggregated working hours across machinery for a selected date range.',
    usesRange: true,
    usesCompany: true,
    usesMachinery: true,
  },
  {
    type: 'daily_operational_summary',
    label: 'Daily Operations Summary Report',
    description: 'Executive summary across attendance, distribution, machinery hours, and data-quality alerts.',
  },
];

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none';

export function ReportsView() {
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const notify = useAppStore((s) => s.notify);
  const { can, canAny } = usePermissions();

  const canAccessReports = canAny([
    'reports.center.view',
    'reports.center.preview',
    'reports.center.generate',
  ]);
  const canViewArchive = can('reports.center.view');
  const canPreview = can('reports.center.preview');
  const canGenerate = can('reports.center.generate');
  const canDownload = can('reports.center.download');

  const [selectedType, setSelectedType] = useState<ReportType>('daily_distribution');
  const [customDateRangeEnd, setCustomDateRangeEnd] = useState<string>('');
  const [selectedTimesheetId, setSelectedTimesheetId] = useState('');
  const [selectedCompany, setSelectedCompany] = useState('all');
  const [selectedMachineryId, setSelectedMachineryId] = useState('all');
  const [selectedResponsible, setSelectedResponsible] = useState('all');
  const [attendanceStatus, setAttendanceStatus] =
    useState<AttendanceStatusFilter>('all');
  const [distributionStatus, setDistributionStatus] =
    useState<DistributionStatusFilter>('all');

  const [rawPreview, setPreview] = useState<ReportDataset | null>(null);
  const [previewDateMarker, setPreviewDateMarker] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<ReportFormat | null>(null);
  const [downloadingArchiveId, setDownloadingArchiveId] = useState<string | null>(null);

  // Derive active preview cleanly so changing operationalDate automatically clears stale preview
  const preview =
    rawPreview && previewDateMarker === operationalDate ? rawPreview : null;

  const archiveQuery = useQuery({
    queryKey: ['reports'],
    enabled: canViewArchive,
    queryFn: async () => {
      const res = await apiFetch<{ reports: GeneratedReportSummary[] }>('/api/reports');
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load report archive.');
      }
      return res.data.reports;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.realtimeOperational,
  });

  const timesheetsQuery = useQuery({
    queryKey: ['timesheets'],
    enabled: canAccessReports && can('machinery.timesheets.view'),
    queryFn: async () => {
      const res = await apiFetch<{ timesheets: MachineryTimesheetDTO[] }>('/api/timesheets');
      if (!res.ok || !res.data) return [];
      return res.data.timesheets;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.historicalAnalytics,
  });

  const machineryQuery = useQuery({
    queryKey: ['machinery', 'registry'],
    enabled: canAccessReports && can('machinery.fleet.view'),
    queryFn: async () => {
      const res = await apiFetch<{
        machines: MachineryDTO[];
        companies: string[];
      }>('/api/machinery');
      if (!res.ok || !res.data) return { machines: [], companies: [] };
      return res.data;
    },
    ...CACHE_POLICY.referenceCatalog,
  });

  const distributionQuery = useQuery({
    queryKey: ['distribution', operationalDate],
    enabled: canAccessReports && can('workforce.distribution.view'),
    queryFn: async () => {
      const res = await apiFetch<{ groups: DistributionGroupSummaryItem[] }>(
        `/api/distribution?date=${encodeURIComponent(operationalDate)}`
      );
      if (!res.ok || !res.data) return [];
      return res.data.groups ?? [];
    },
    ...CACHE_POLICY.realtimeOperational,
  });

  const timesheets = useMemo(() => timesheetsQuery.data ?? [], [timesheetsQuery.data]);
  const companies = useMemo(
    () => machineryQuery.data?.companies ?? [],
    [machineryQuery.data]
  );
  const machines = useMemo(
    () => machineryQuery.data?.machines ?? [],
    [machineryQuery.data]
  );
  const filteredMachines = useMemo(
    () =>
      selectedCompany === 'all'
        ? machines
        : machines.filter((m) => (m.owningCompany || 'ASIK') === selectedCompany),
    [machines, selectedCompany]
  );
  const responsibleEngineers = useMemo(() => {
    const names = new Set(
      (distributionQuery.data ?? [])
        .map((g) => g.responsiblePerson?.trim())
        .filter(Boolean)
    );
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [distributionQuery.data]);
  const archive = useMemo(() => archiveQuery.data ?? [], [archiveQuery.data]);

  const activeMeta = REPORT_OPTIONS.find((r) => r.type === selectedType)!;

  const effectiveDateRangeEnd = activeMeta.usesRange
    ? customDateRangeEnd || (activeMeta.rangeOptional ? '' : operationalDate)
    : undefined;

  const buildPayloadFilters = () => ({
    reportType: selectedType,
    operationalDate,
    dateRangeEnd: effectiveDateRangeEnd || undefined,
    timesheetId:
      activeMeta.usesTimesheet && selectedTimesheetId
        ? selectedTimesheetId
        : undefined,
    company:
      activeMeta.usesCompany && selectedCompany !== 'all'
        ? selectedCompany
        : undefined,
    machineryId:
      activeMeta.usesMachinery && selectedMachineryId !== 'all'
        ? selectedMachineryId
        : undefined,
    responsiblePerson:
      activeMeta.usesResponsibleEngineer && selectedResponsible !== 'all'
        ? selectedResponsible
        : undefined,
    attendanceStatus:
      activeMeta.usesAttendanceStatus && attendanceStatus !== 'all'
        ? attendanceStatus
        : undefined,
    distributionStatus:
      activeMeta.usesDistributionStatus && distributionStatus !== 'all'
        ? distributionStatus
        : undefined,
  });

  const handleResetFilters = () => {
    setCustomDateRangeEnd('');
    setSelectedTimesheetId('');
    setSelectedCompany('all');
    setSelectedMachineryId('all');
    setSelectedResponsible('all');
    setAttendanceStatus('all');
    setDistributionStatus('all');
    setPreview(null);
    setPreviewDateMarker(null);
  };

  const handlePreview = async () => {
    if (effectiveDateRangeEnd && effectiveDateRangeEnd < operationalDate) {
      notify({
        type: 'warning',
        title: 'Invalid date range',
        message: 'End date cannot be earlier than the working start date.',
      });
      return;
    }

    setPreviewLoading(true);
    try {
      const res = await apiFetch<{ preview: ReportDataset }>('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          ...buildPayloadFilters(),
          format: 'xlsx',
          previewOnly: true,
        }),
      });
      if (!res.ok || !res.data) {
        notify({
          type: 'error',
          title: 'Preview failed',
          message: res.error || 'Could not load report preview.',
        });
        return;
      }
      setPreview(res.data.preview);
      setPreviewDateMarker(operationalDate);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Preview error',
        message: err instanceof Error ? err.message : 'Network error loading preview.',
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleGenerate = async (format: ReportFormat) => {
    if (effectiveDateRangeEnd && effectiveDateRangeEnd < operationalDate) {
      notify({
        type: 'warning',
        title: 'Invalid date range',
        message: 'End date cannot be earlier than the working start date.',
      });
      return;
    }

    setExportingFormat(format);
    try {
      const res = await apiFetch<{
        report: GeneratedReportSummary;
        downloadUrl: string;
      }>('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          ...buildPayloadFilters(),
          format,
          previewOnly: false,
        }),
      });

      if (!res.ok || !res.data) {
        notify({
          type: 'error',
          title: 'Export failed',
          message: res.error || 'Report generation failed on the server.',
        });
        return;
      }

      const dlResult = await downloadReportFile({
        url: res.data.downloadUrl,
        format,
        fallbackFileName: res.data.report.fileName,
      });

      if (!dlResult.ok) {
        notify({
          type: 'error',
          title: 'Download blocked or invalid',
          message: dlResult.error,
        });
        return;
      }

      notify({
        type: 'success',
        title: format === 'xlsx' ? 'Excel report downloaded' : 'PDF report downloaded',
        message: `${dlResult.fileName} (${Math.round(dlResult.byteLength / 1024)} KB) verified and saved.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['reports'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Export error',
        message: err instanceof Error ? err.message : 'Network error during export.',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleArchiveDownload = async (report: GeneratedReportSummary) => {
    setDownloadingArchiveId(report._id);
    try {
      const dlResult = await downloadReportFile({
        url: `/api/reports/${report._id}/download`,
        format: report.format,
        fallbackFileName: report.fileName,
      });
      if (!dlResult.ok) {
        notify({
          type: 'error',
          title: 'Download failed',
          message: dlResult.error,
        });
        return;
      }
      notify({
        type: 'success',
        title: 'Report downloaded',
        message: `${dlResult.fileName} verified and saved.`,
      });
    } finally {
      setDownloadingArchiveId(null);
    }
  };

  const archiveColumns: DataColumn<GeneratedReportSummary>[] = [
    {
      key: 'title',
      header: 'Report Title',
      render: (r) => (
        <div>
          <div dir="auto" className="font-medium text-zinc-100">
            {r.title}
          </div>
          <div className="font-mono-tabular text-xs text-zinc-500">{r.fileName}</div>
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Operational Date',
      render: (r) => (
        <span className="font-mono-tabular text-xs text-zinc-300">
          {r.operationalDate}
          {r.dateRangeEnd ? ` → ${r.dateRangeEnd}` : ''}
        </span>
      ),
    },
    {
      key: 'format',
      header: 'Format',
      render: (r) => (
        <span className="font-mono-tabular text-xs font-semibold uppercase text-violet-300">
          {r.format}
        </span>
      ),
    },
    {
      key: 'rows',
      header: 'Rows',
      align: 'right',
      render: (r) => (
        <span className="font-mono-tabular text-xs text-zinc-200">{r.recordCount}</span>
      ),
    },
    {
      key: 'by',
      header: 'Generated By',
      render: (r) => <span className="text-xs text-zinc-400">{r.generatedByName}</span>,
    },
    {
      key: 'download',
      header: 'Action',
      align: 'right',
      render: (r) => {
        if (!canDownload) {
          return <span className="text-[11px] text-zinc-500">Restricted</span>;
        }
        const isDownloading = downloadingArchiveId === r._id;
        return (
          <button
            type="button"
            disabled={isDownloading}
            onClick={() => void handleArchiveDownload(r)}
            className="inline-flex min-w-[104px] items-center justify-center gap-1.5 rounded border border-white/[0.09] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-60 transition-colors"
          >
            {isDownloading ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin text-violet-400" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isDownloading ? 'Saving...' : 'Download'}</span>
          </button>
        );
      },
    },
  ];

  const renderPreviewTableRows = (
    rows: Array<Record<string, string | number>>,
    columns: ReportDataset['columns']
  ) =>
    rows.map((row, idx) => (
      <tr key={idx} className="hover:bg-white/[0.02]">
        {columns.map((c) => {
          const val = String(row[c.key] ?? '');
          const isArabic = /[\u0600-\u06FF]/.test(val);
          return (
            <td
              key={c.key}
              dir={isArabic ? 'rtl' : c.isNumeric ? 'ltr' : undefined}
              className={cn(
                'px-3 py-2 text-zinc-200',
                isArabic && 'font-arabic text-right',
                c.isNumeric && 'font-mono-tabular',
                c.align === 'center' && 'text-center',
                c.align === 'right' && 'text-right'
              )}
            >
              {val}
            </td>
          );
        })}
      </tr>
    ));

  if (!canAccessReports) {
    return (
      <div className="space-y-6">
        <PageHeader
          meta={<span>Official Management Reports · XLSX &amp; Arabic-RTL PDF</span>}
          title="Reporting Center"
          description="Preview reconciled database reports, inspect validation exceptions, export genuine Excel or PDF documents, and redownload snapshots."
        />
        <AccessDeniedState requiredPermission="reports.center.view" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        meta={
          <>
            <span>Official Management Reports · XLSX &amp; Arabic-RTL PDF</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{operationalDate}</span>
          </>
        }
        title="Reporting Center"
        description="Preview reconciled database reports, inspect validation exceptions, export genuine Excel or PDF documents, and redownload snapshots."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Configure Report & Filters */}
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4 sm:p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-zinc-100">
              Report Configuration &amp; Filters
            </h2>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Filters
            </button>
          </div>

          <div className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Report Type
              </label>
              <select
                value={selectedType}
                onChange={(e) => {
                  setSelectedType(e.target.value as ReportType);
                  setCustomDateRangeEnd('');
                  setSelectedTimesheetId('');
                  setSelectedCompany('all');
                  setSelectedMachineryId('all');
                  setSelectedResponsible('all');
                  setAttendanceStatus('all');
                  setDistributionStatus('all');
                  setPreview(null);
                  setPreviewDateMarker(null);
                }}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              >
                {REPORT_OPTIONS.map((opt) => (
                  <option key={opt.type} value={opt.type}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-zinc-400">{activeMeta.description}</p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  {activeMeta.usesRange ? 'Start / Working Date' : 'Working Date'}
                </label>
                <input
                  type="date"
                  value={operationalDate}
                  onChange={(e) => {
                    if (e.target.value) setOperationalDate(e.target.value);
                  }}
                  className={`font-mono-tabular ${inputClass}`}
                />
              </div>

              {activeMeta.usesRange ? (
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    End Date {activeMeta.rangeOptional ? '(optional range)' : ''}
                  </label>
                  <input
                    type="date"
                    value={customDateRangeEnd}
                    min={operationalDate}
                    onChange={(e) => {
                      setCustomDateRangeEnd(e.target.value);
                      setPreview(null);
                    }}
                    className={`font-mono-tabular ${inputClass}`}
                  />
                </div>
              ) : null}
            </div>

            {activeMeta.usesResponsibleEngineer ? (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Responsible Engineer / Supervisor
                </label>
                <select
                  value={selectedResponsible}
                  onChange={(e) => {
                    setSelectedResponsible(e.target.value);
                    setPreview(null);
                  }}
                  className={inputClass}
                >
                  <option value="all">All Responsible Engineers</option>
                  {responsibleEngineers.map((eng) => (
                    <option key={eng} value={eng}>
                      {eng}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {(activeMeta.usesAttendanceStatus || activeMeta.usesDistributionStatus) ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {activeMeta.usesAttendanceStatus ? (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300">
                      Attendance Status
                    </label>
                    <select
                      value={attendanceStatus}
                      onChange={(e) => {
                        setAttendanceStatus(e.target.value as AttendanceStatusFilter);
                        setPreview(null);
                      }}
                      className={inputClass}
                    >
                      <option value="all">All Attendance Statuses</option>
                      <option value="present">Present</option>
                      <option value="late">Late</option>
                      <option value="absent">Absent (Recorded)</option>
                    </select>
                  </div>
                ) : null}

                {activeMeta.usesDistributionStatus ? (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300">
                      Distribution Status
                    </label>
                    <select
                      value={distributionStatus}
                      onChange={(e) => {
                        setDistributionStatus(
                          e.target.value as DistributionStatusFilter
                        );
                        setPreview(null);
                      }}
                      className={inputClass}
                    >
                      <option value="all">All Distribution Statuses</option>
                      <option value="distributed">Distributed</option>
                      <option value="undistributed">Undistributed</option>
                      <option value="absent">Absent</option>
                      <option value="conflict">Conflicts Only</option>
                    </select>
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeMeta.usesCompany ? (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Owning Company
                </label>
                <select
                  value={selectedCompany}
                  onChange={(e) => {
                    setSelectedCompany(e.target.value);
                    setSelectedMachineryId('all');
                    setPreview(null);
                  }}
                  className={inputClass}
                >
                  <option value="all">All Companies</option>
                  {companies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {activeMeta.usesMachinery ? (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Machinery Filter
                </label>
                <select
                  value={selectedMachineryId}
                  onChange={(e) => {
                    setSelectedMachineryId(e.target.value);
                    setPreview(null);
                  }}
                  className={inputClass}
                >
                  <option value="all">All Machinery</option>
                  {filteredMachines.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.machineryCode} — {m.name} ({m.owningCompany || 'ASIK'})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {activeMeta.usesTimesheet ? (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Saved Weekly Timesheet Snapshot (optional)
                </label>
                <select
                  value={selectedTimesheetId}
                  onChange={(e) => {
                    setSelectedTimesheetId(e.target.value);
                    setPreview(null);
                  }}
                  className={inputClass}
                >
                  <option value="">Live Weekly Matrix (for Working Date week)</option>
                  {timesheets.map((ts) => (
                    <option key={ts._id} value={ts._id}>
                      {ts.timesheetCode} — {ts.machineryName} ({ts.weekStartDate})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3.5">
              {canPreview ? (
                <button
                  type="button"
                  disabled={previewLoading || exportingFormat !== null}
                  onClick={handlePreview}
                  className="inline-flex h-9 w-full sm:w-auto sm:min-w-[132px] items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-60 transition-colors"
                >
                  {previewLoading ? (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin text-violet-400" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  <span>{previewLoading ? 'Loading Preview...' : 'Preview Data'}</span>
                </button>
              ) : null}

              {canGenerate ? (
                <>
                  <button
                    type="button"
                    disabled={exportingFormat !== null}
                    onClick={() => void handleGenerate('xlsx')}
                    className="inline-flex h-9 flex-1 sm:flex-initial sm:min-w-[134px] items-center justify-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    {exportingFormat === 'xlsx' ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-violet-400" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    )}
                    <span>{exportingFormat === 'xlsx' ? 'Exporting Excel...' : 'Export Excel'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={exportingFormat !== null}
                    onClick={() => void handleGenerate('pdf')}
                    className="inline-flex h-9 flex-1 sm:flex-initial sm:min-w-[122px] items-center justify-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    {exportingFormat === 'pdf' ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-white" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{exportingFormat === 'pdf' ? 'Exporting PDF...' : 'Export PDF'}</span>
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {/* Live Report Preview */}
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4 sm:p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-zinc-100">
                Report Preview
              </h2>
              <p className="text-[11px] text-zinc-500">
                Matches the exact calculation snapshot used for Excel &amp; PDF exports.
              </p>
            </div>
            {preview ? (
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex h-8 items-center gap-1 rounded border border-white/[0.09] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Preview
              </button>
            ) : null}
          </div>

          {!preview ? (
            <div className="py-16 text-center text-xs text-zinc-500">
              Click &ldquo;Preview Data&rdquo; to inspect reconciled totals, detail rows, engineer group summaries, and validation notices before exporting.
            </div>
          ) : (
            <div dir={preview.rtl ? 'rtl' : 'ltr'} className="mt-4 space-y-4">
              {/* Section A — Header */}
              <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-4">
                <div className="text-xs font-semibold text-zinc-300">
                  {preview.companyName}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {preview.projectName} · {preview.shiftName}
                </div>
                <div
                  className={cn(
                    'mt-2 font-display text-base font-semibold text-zinc-100',
                    preview.rtl && 'font-arabic'
                  )}
                >
                  {preview.title}
                </div>
                {preview.subtitle ? (
                  <div className="mt-0.5 text-xs text-zinc-300">{preview.subtitle}</div>
                ) : null}
                <div className="font-mono-tabular mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                  <span>
                    Date: {preview.operationalDate}
                    {preview.dateRangeEnd ? ` → ${preview.dateRangeEnd}` : ''}
                  </span>
                  <span>Generated: {preview.generatedAtText}</span>
                  <span>Prepared by: {preview.preparedBy}</span>
                </div>
                {preview.filterSummary ? (
                  <div className="mt-1.5 text-[11px] text-violet-300">
                    Active Filters: {preview.filterSummary}
                  </div>
                ) : null}
              </div>

              {/* Section B — Executive Summary */}
              {preview.summaryPairs.length > 0 ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {preview.summaryPairs.map((pair) => (
                    <div
                      key={pair.label}
                      title={pair.description}
                      className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-2.5"
                    >
                      <div className="text-[11px] text-zinc-400">{pair.label}</div>
                      <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-zinc-100">
                        {pair.value}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Empty state banner */}
              {preview.isEmpty ? (
                <div className="rounded-md border border-amber-500/25 bg-amber-500/5 p-4 text-xs text-amber-200">
                  <div className="font-semibold">No Records Available</div>
                  <p className="mt-1 text-amber-200/80">
                    {preview.emptyMessage ||
                      'No persisted operational records exist for the selected working date and filters. No rows were fabricated.'}
                  </p>
                </div>
              ) : null}

              {/* Section C — Detail Rows or Grouped Sections */}
              {preview.groupedSections && preview.groupedSections.length > 0 ? (
                <div className="max-h-96 space-y-3 overflow-auto pr-1">
                  {preview.groupedSections.map((sec) => (
                    <div
                      key={sec.title}
                      className="overflow-hidden rounded-md border border-white/[0.08] bg-[#0c0e12]"
                    >
                      <div className="border-b border-white/[0.08] bg-[#161920] px-3 py-2 text-xs font-semibold text-zinc-100">
                        <span className="font-arabic">
                          {sec.title} ({sec.rows.length})
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table
                          className={cn(
                            'w-full text-xs',
                            preview.rtl ? 'text-right' : 'text-left'
                          )}
                        >
                          <thead className="border-b border-white/[0.08] bg-[#13151b] text-zinc-400">
                            <tr>
                              {preview.columns.map((c) => (
                                <th key={c.key} className="px-3 py-2 whitespace-nowrap">
                                  {c.header}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.05]">
                            {renderPreviewTableRows(sec.rows, preview.columns)}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="max-h-80 overflow-auto rounded-md border border-white/[0.08] bg-[#0c0e12]">
                  <table
                    className={cn(
                      'w-full text-xs',
                      preview.rtl ? 'text-right' : 'text-left'
                    )}
                  >
                    <thead className="sticky top-0 border-b border-white/[0.08] bg-[#161920] text-zinc-400">
                      <tr>
                        {preview.columns.map((c) => (
                          <th key={c.key} className="px-3 py-2 whitespace-nowrap">
                            {c.header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {preview.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={preview.columns.length}
                            className="px-3 py-6 text-center text-zinc-500"
                          >
                            {preview.emptyMessage ||
                              'No records found for this report selection.'}
                          </td>
                        </tr>
                      ) : (
                        renderPreviewTableRows(preview.rows, preview.columns)
                      )}
                    </tbody>
                    {preview.totalsRow ? (
                      <tfoot className="border-t border-violet-500/30 bg-violet-500/10 font-semibold text-zinc-100">
                        <tr>
                          {preview.columns.map((c) => (
                            <td key={c.key} className="px-3 py-2 font-mono-tabular">
                              {String(preview.totalsRow?.[c.key] ?? '')}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              )}

              {/* Section D — Group / Responsible Person Summary */}
              {preview.groupSummary && preview.groupSummary.rows.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-200">
                    {preview.groupSummary.title}
                  </h3>
                  <div className="overflow-x-auto rounded-md border border-white/[0.08] bg-[#0c0e12]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/[0.08] bg-[#161920] text-zinc-400">
                        <tr>
                          {preview.groupSummary.columns.map((c) => (
                            <th
                              key={c.key}
                              className={cn(
                                'px-3 py-2 whitespace-nowrap',
                                c.align === 'right' && 'text-right'
                              )}
                            >
                              {c.header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {renderPreviewTableRows(
                          preview.groupSummary.rows,
                          preview.groupSummary.columns
                        )}
                      </tbody>
                      {preview.groupSummary.totalsRow ? (
                        <tfoot className="border-t border-violet-500/30 bg-violet-500/10 font-semibold text-zinc-100">
                          <tr>
                            {preview.groupSummary.columns.map((c) => (
                              <td
                                key={c.key}
                                className={cn(
                                  'px-3 py-2',
                                  c.isNumeric && 'font-mono-tabular',
                                  c.align === 'right' && 'text-right'
                                )}
                              >
                                {String(preview.groupSummary?.totalsRow?.[c.key] ?? '')}
                              </td>
                            ))}
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  </div>
                </div>
              ) : null}

              {/* Section E — Exceptions & Review Notes */}
              {preview.exceptions && preview.exceptions.length > 0 ? (
                <div dir="ltr" className="space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-200">
                    Exceptions &amp; Review Notes
                  </h3>
                  <div className="space-y-1.5">
                    {preview.exceptions.map((exc) => (
                      <div
                        key={exc.id}
                        className={cn(
                          'flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-xs',
                          exc.severity === 'blocking'
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                            : exc.severity === 'warning'
                              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                              : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
                        )}
                      >
                        <div className="flex items-start gap-2">
                          {exc.severity === 'blocking' ? (
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          ) : exc.severity === 'warning' ? (
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          )}
                          <div>
                            <div className="font-semibold">{exc.title}</div>
                            <div className="mt-0.5 text-[11px] opacity-90">
                              {exc.detail}
                            </div>
                          </div>
                        </div>
                        {exc.actionHref ? (
                          <Link
                            href={exc.actionHref}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/15 bg-black/25 px-2 py-1 text-[11px] font-medium hover:bg-black/40"
                          >
                            <span>Review</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Report Archive */}
      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-zinc-100">
          Generated Reports Archive
        </h2>
        {archiveQuery.isLoading && !archiveQuery.data ? (
          <LoadingState rows={4} />
        ) : archiveQuery.isError && !archiveQuery.data ? (
          <ErrorState
            error={archiveQuery.error}
            onRetry={() => archiveQuery.refetch()}
          />
        ) : archive.length === 0 ? (
          <EmptyState
            title="No archived reports yet"
            description="Generated XLSX and PDF files are stored with deterministic snapshots for verified redownload."
          />
        ) : (
          <>
            {archiveQuery.isError ? (
              <ErrorState
                title="Background refresh delayed"
                error={archiveQuery.error}
                onRetry={() => archiveQuery.refetch()}
              />
            ) : null}
            <DataTable
              compact
              columns={archiveColumns}
              data={archive}
              rowKey={(r) => r._id}
              mobileRender={(r) => {
                const isDownloading = downloadingArchiveId === r._id;
                return (
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div dir="auto" className="font-arabic text-sm font-medium text-zinc-100">
                          {r.title}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-zinc-500 truncate">
                          {r.fileName}
                        </div>
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold uppercase text-violet-300 shrink-0">
                        {r.format}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2 text-xs">
                      <div className="text-zinc-400">
                        <span className="font-mono-tabular text-zinc-300">
                          {r.operationalDate}
                          {r.dateRangeEnd ? ` → ${r.dateRangeEnd}` : ''}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-tabular">{r.recordCount} rows</span>
                        <span aria-hidden="true"> · </span>
                        <span>{r.generatedByName}</span>
                      </div>
                      {canDownload ? (
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => void handleArchiveDownload(r)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-60"
                        >
                          {isDownloading ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin text-violet-400" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>{isDownloading ? 'Saving...' : 'Download'}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-zinc-500">Restricted</span>
                      )}
                    </div>
                  </div>
                );
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}
