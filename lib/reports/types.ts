import type { ReportIssueSeverity } from '@/types/domain';

export type ReportColumnDataType =
  | 'seq'
  | 'code'
  | 'date'
  | 'time'
  | 'duration_minutes'
  | 'integer'
  | 'decimal'
  | 'status'
  | 'text'
  | 'arabic_text'
  | 'english_text';

export interface ReportTableColumn {
  key: string;
  header: string;
  width: number;
  align?: 'left' | 'center' | 'right';
  isNumeric?: boolean;
  numberFormat?: string;
  dataType?: ReportColumnDataType;
}

export interface ReportGroupedSection {
  title: string;
  rows: Array<Record<string, string | number>>;
}

export interface ReportSummaryPair {
  label: string;
  value: string;
  description?: string;
}

export interface ReportExceptionItem {
  id: string;
  severity: ReportIssueSeverity;
  title: string;
  detail: string;
  suggestedResolution?: string;
  actionHref?: string;
}

export interface ReportGroupSummarySection {
  title: string;
  columns: ReportTableColumn[];
  rows: Array<Record<string, string | number>>;
  totalsRow?: Record<string, string | number>;
  sumColumnKeys?: string[];
}

export interface ReportDataset {
  reportType: string;
  title: string;
  subtitle?: string;
  rtl?: boolean;
  companyName: string;
  projectName: string;
  shiftName: string;
  operationalDate: string;
  dateRangeEnd?: string;
  generatedAtText: string;
  preparedBy: string;
  reviewedBy?: string;
  approvedBy?: string;
  dataRevision?: string;
  filterSummary?: string;
  detailSheetName?: string;
  summarySheetName?: string;
  summaryPairs: ReportSummaryPair[];
  columns: ReportTableColumn[];
  rows: Array<Record<string, string | number>>;
  groupedSections?: ReportGroupedSection[];
  groupSummary?: ReportGroupSummarySection;
  exceptions?: ReportExceptionItem[];
  totalsRow?: Record<string, string | number>;
  includeSignatures?: boolean;
  notes?: string;
  isEmpty?: boolean;
  emptyMessage?: string;
}
