import {
  matchArabicEmployeeName,
  MatchCandidate,
  MatchConfidence,
  MatchStatusLabel,
  normalizeArabicStrict,
  SearchableWorker,
} from './arabic';
import type { AttendanceStatus } from '@/types/domain';

export interface ParsedWhatsAppRow {
  lineNumber: number;
  rawLine: string;
  extractedName: string;
  extractedStatus: AttendanceStatus;
  arrivalTime?: string;
  notes?: string;
  confidence: MatchConfidence;
  matchStatus: MatchStatusLabel;
  bestMatch: MatchCandidate | null;
  candidates: MatchCandidate[];
  isDuplicateInPaste: boolean;
  alreadyRecordedToday: boolean;
  selectedWorkerId: string | null;
}

const NOISE_LINE_PATTERNS = [
  /^(حضور|الغياب|الحضور|دوام|صباح الخير|مساء الخير|التاريخ|الموقع|مطار دمشق|تقرير)/i,
  /^(morning|t2|attendance|date|shift|damascus|asik)/i,
  /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/,
  /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/,
];

const LEADING_INDEX_RE = /^[\s*\-•·–—✅☑️✔❌🔴🟢🟡]*(\d+[\s).:\-/]+)?/;
const TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;

function detectStatusAndNotes(text: string): {
  cleanedName: string;
  status: AttendanceStatus;
  arrivalTime?: string;
  notes?: string;
} {
  let working = text;
  let status: AttendanceStatus = 'present';
  let arrivalTime: string | undefined;
  let notes: string | undefined;

  const timeMatch = working.match(TIME_RE);
  if (timeMatch) {
    const hh = timeMatch[1].padStart(2, '0');
    const mm = timeMatch[2];
    arrivalTime = `${hh}:${mm}`;
    working = working.replace(timeMatch[0], ' ');
  }

  if (/(غائب|غياب|absent|off)/i.test(working)) {
    status = 'absent';
    working = working.replace(/(غائب|غياب|absent|off)/gi, ' ');
  } else if (/(متأخر|تأخير|late)/i.test(working)) {
    status = 'late';
    working = working.replace(/(متأخر|تأخير|late)/gi, ' ');
  } else if (/(حاضر|موجود|present)/i.test(working)) {
    status = 'present';
    working = working.replace(/(حاضر|موجود|present)/gi, ' ');
  }

  const noteMatch = working.match(/\(([^)]+)\)/);
  if (noteMatch) {
    notes = noteMatch[1].trim();
    working = working.replace(noteMatch[0], ' ');
  }

  working = working
    .replace(/\[.*?\]/g, ' ')
    .replace(/[:\-–—|]+$/g, '')
    .replace(/^[:\-–—|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { cleanedName: working, status, arrivalTime, notes };
}

export function parseWhatsAppAttendanceText(
  rawText: string,
  workers: SearchableWorker[],
  existingWorkerIdsToday: Set<string>
): ParsedWhatsAppRow[] {
  const lines = rawText.split(/\r?\n/);
  const rows: ParsedWhatsAppRow[] = [];
  const seenNormalizedNames = new Set<string>();
  const seenMatchedWorkerIds = new Set<string>();

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    const withoutHeader = trimmed.replace(
      /^\[?\d{1,2}[/\-.]\d{1,2}(?:[/\-.]\d{2,4})?,?\s*\d{1,2}:\d{2}(?:\s*[AP]M)?\]?\s*[^:]{0,40}:\s*/i,
      ''
    );

    const stripped = withoutHeader.replace(LEADING_INDEX_RE, '').trim();
    if (!stripped || stripped.length < 2) return;
    if (NOISE_LINE_PATTERNS.some((re) => re.test(stripped))) return;

    const { cleanedName, status, arrivalTime, notes } = detectStatusAndNotes(stripped);
    if (!cleanedName || cleanedName.length < 2) return;

    const norm = normalizeArabicStrict(cleanedName);
    const match = matchArabicEmployeeName(cleanedName, workers);

    const isHighAutoCandidate = match.confidence === 'high' && match.bestMatch !== null;
    const proposedWorkerId = isHighAutoCandidate ? match.bestMatch!.workerId : null;

    const isDuplicateInPaste =
      seenNormalizedNames.has(norm) ||
      (proposedWorkerId !== null && seenMatchedWorkerIds.has(proposedWorkerId));

    seenNormalizedNames.add(norm);
    if (proposedWorkerId) seenMatchedWorkerIds.add(proposedWorkerId);

    const alreadyRecordedToday =
      proposedWorkerId !== null && existingWorkerIdsToday.has(proposedWorkerId);

    rows.push({
      lineNumber: idx + 1,
      rawLine: trimmed,
      extractedName: cleanedName,
      extractedStatus: status,
      arrivalTime,
      notes,
      confidence: match.confidence,
      matchStatus: isDuplicateInPaste ? 'duplicate' : match.matchStatus,
      bestMatch: match.bestMatch,
      candidates: match.candidates,
      isDuplicateInPaste,
      alreadyRecordedToday,
      selectedWorkerId: proposedWorkerId,
    });
  });

  return rows;
}
