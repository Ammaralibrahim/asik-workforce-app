import { jaroWinkler, levenshtein, normalizeArabic, toWesternDigits } from './arabic.ts';
import { DirectiveKind, parseTimePhrase, TimePhrase } from './time-phrase.ts';

export interface SupervisorRef {
  id: string;
  name: string;
  aliases: string[];
  kind: string;
}

export interface ParsedEntry {
  raw: string;
  cleanName: string;
  line: number;
  trailingCount?: number;
}

export interface Directive {
  kind: DirectiveKind;
  phrase?: TimePhrase;
  scope: 'above' | 'below' | 'all';
  exceptNames: string[];
  raw: string;
  line: number;
}

export interface PasteBlock {
  entries: ParsedEntry[];
  directives: Directive[];
  groupHeader?: string;
}

export interface SmartPasteResult {
  blocks: PasteBlock[];
  ignored: { raw: string; reason: string }[];
  warnings: string[];
}

export interface WorkerMatchCandidate {
  workerId: string;
  fullName: string;
  score: number;
  reason: string;
  differences: string[];
  usualGroup?: string;
  lastSeen?: string;
  daysSinceLastPresent?: number;
  isReturning?: boolean;
  attendanceCount?: number;
  status?: string;
}

export interface MatchDecision {
  entry: ParsedEntry;
  status: 'exact' | 'suggested' | 'unmatched';
  selectedWorkerId?: string;
  candidates: WorkerMatchCandidate[];
}

export interface MatchContext {
  targetGroupId?: string;
  yesterdayWorkerIds?: string[];
  includeInactive?: boolean;
}

function stripLineNoise(line: string): string {
  let s = toWesternDigits(line).trim();
  s = s.replace(/^\[?\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?,?\s*\d{1,2}:\d{2}(?:\s*[AP]M)?\]?\s*[^:]+:\s*/i, '');
  s = s.replace(/^[\s•\-*▪▫●○✔✓☑✅🔸🔹👷‍♂️👷‍♀️]+/g, '');
  s = s.replace(/^\d{1,3}\s*[-.)/:\]]\s*/, '');
  s = s.replace(/^\d{1,3}\s+(?=[\u0621-\u064A])/, '');
  s = s.replace(/\s*\(\d+\)\s*$/, '');
  return s.trim();
}

function detectDirective(rawLine: string, lineNumber: number): Directive | null {
  const norm = normalizeArabic(toWesternDigits(rawLine));
  if (!norm) return null;

  const exceptNames: string[] = [];
  let mainPart = norm;
  const exceptMatch = norm.match(/(?:ما\s*عدا|باستثناء|الا)\s+(.+)$/);
  if (exceptMatch) {
    const rest = exceptMatch[1].trim();
    if (!/^(ربع|ثلث|تلت|عشره|خمسه)/.test(rest)) {
      mainPart = norm.slice(0, exceptMatch.index).trim();
      rest
        .split(/[،,و]+|\s{2,}/)
        .map((x) => x.trim())
        .filter((x) => x.length >= 2)
        .forEach((x) => exceptNames.push(x));
    }
  }

  let kind: DirectiveKind | null = null;
  if (/(^|\s)(استراحه|غداء|بريك)(\s|$)/.test(mainPart)) kind = 'break';
  else if (/(اذن\s*خروج|مغادره\s*مبكره|اذن\s*انصراف)/.test(mainPart)) kind = 'permission';
  else if (/(دخول|دخلوا|دخل|حضور\s*الساعه|باشروا|باشر|وصلوا|وصل)/.test(mainPart)) kind = 'checkIn';
  else if (/(خروج|خرجوا|خرج|انصراف|انصرفوا|طلعوا|روحوا|انتهو)/.test(mainPart)) kind = 'checkOut';
  else if (/(نصف\s*يوم|نص\s*يوم)/.test(mainPart)) kind = 'halfDay';
  else if (/(متاخرون|متاخرين|متاخر|تاخير)/.test(mainPart)) kind = 'late';
  else if (/(مرضي|مرضيه|تقرير\s*طبي)/.test(mainPart)) kind = 'sick';
  else if (/(اجازه|اجازه\s*ماذونه|اذن\s*يوم)/.test(mainPart)) kind = 'leave';
  else if (/(غياب|غائبون|غائبين|غائب|ما\s*اجو|لم\s*يحضر)/.test(mainPart)) kind = 'absent';
  else if (/^(الكل|جميع\s*العمال|الجميع)(\s|$)/.test(mainPart)) kind = 'allPresent';

  if (!kind) return null;

  const phrase = parseTimePhrase(mainPart, kind) ?? undefined;
  const scope: 'above' | 'below' | 'all' =
    /(?:^|\s)(الكل|الجميع|جميع العمال)(?:\s|$)/.test(mainPart) ? 'all' : 'above';

  return {
    kind,
    phrase,
    scope,
    exceptNames,
    raw: rawLine,
    line: lineNumber,
  };
}

function isIgnoredLine(raw: string): string | null {
  const norm = normalizeArabic(toWesternDigits(raw));
  if (!norm) return 'سطر فارغ';
  if (/^(صباح الخير|مساء الخير|السلام عليكم|يعطيكم العافيه|شكرا|تم|اوك|ok)$/i.test(norm)) {
    return 'تحية أو عبارة محادثة';
  }
  if (/^(المجموع|الاجمالي|العدد|total)\s*[:\-]?\s*\d*$/i.test(norm)) {
    return 'سطر مجموع عددي';
  }
  if (/^\d{1,4}$/.test(norm)) {
    return 'رقم مجرد';
  }
  return null;
}

export function parseSmartPaste(text: string, supervisors: SupervisorRef[]): SmartPasteResult {
  const lines = text.split(/\r?\n/);
  const blocks: PasteBlock[] = [];
  const ignored: { raw: string; reason: string }[] = [];
  const warnings: string[] = [];

  let currentBlock: PasteBlock = { entries: [], directives: [] };
  let pendingLeadingDirectives: Directive[] = [];

  const flushBlock = () => {
    if (currentBlock.entries.length > 0 || currentBlock.directives.length > 0) {
      blocks.push(currentBlock);
      currentBlock = { entries: [], directives: [] };
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    const lineNo = i + 1;
    if (!raw) {
      if (currentBlock.entries.length > 0 && currentBlock.directives.length > 0) {
        flushBlock();
      }
      continue;
    }

    const ignoreReason = isIgnoredLine(raw);
    if (ignoreReason) {
      ignored.push({ raw, reason: ignoreReason });
      continue;
    }

    const dir = detectDirective(raw, lineNo);
    if (dir) {
      if (dir.phrase?.ambiguities.length) {
        warnings.push(...dir.phrase.ambiguities);
      }
      if (dir.scope === 'all') {
        flushBlock();
        blocks.push({ entries: [], directives: [dir] });
        continue;
      }
      if (currentBlock.entries.length > 0) {
        dir.scope = 'above';
        currentBlock.directives.push(dir);
        const nextLine = lines.slice(i + 1).find((l) => l.trim().length > 0);
        if (nextLine && !detectDirective(nextLine.trim(), lineNo + 1)) {
          flushBlock();
        }
      } else {
        dir.scope = 'below';
        pendingLeadingDirectives.push(dir);
      }
      continue;
    }

    const cleaned = stripLineNoise(raw).replace(/[:\-]+$/, '').trim();
    if (!cleaned || cleaned.length < 2) {
      ignored.push({ raw, reason: 'نص قصير جداً' });
      continue;
    }

    const matchedSup = supervisors.find((sup) => {
      const normClean = normalizeArabic(cleaned);
      if (normalizeArabic(sup.name) === normClean) return true;
      return sup.aliases.some((a) => normalizeArabic(a) === normClean);
    });

    if (matchedSup && raw.includes(':')) {
      flushBlock();
      currentBlock.groupHeader = matchedSup.id;
      if (pendingLeadingDirectives.length > 0) {
        currentBlock.directives.push(...pendingLeadingDirectives);
        pendingLeadingDirectives = [];
      }
      continue;
    }

    const parts = cleaned.includes('،') || cleaned.includes(',')
      ? cleaned.split(/[،,]/).map((p) => p.trim()).filter(Boolean)
      : [cleaned];

    if (pendingLeadingDirectives.length > 0) {
      currentBlock.directives.push(...pendingLeadingDirectives);
      pendingLeadingDirectives = [];
    }

    for (const part of parts) {
      const cleanPart = stripLineNoise(part);
      if (cleanPart.length >= 2) {
        currentBlock.entries.push({
          raw,
          cleanName: cleanPart,
          line: lineNo,
        });
      }
    }
  }

  if (pendingLeadingDirectives.length > 0) {
    currentBlock.directives.push(...pendingLeadingDirectives);
  }
  flushBlock();

  return { blocks, ignored, warnings };
}

/**
 * Platt-style sigmoid calibration mapping raw weighted similarity [0..1] to calibrated probability.
 */
export function calibrateConfidence(rawScore: number): number {
  const clamped = Math.max(0, Math.min(1, rawScore));
  if (clamped >= 0.99) return 0.99;
  if (clamped <= 0.25) return 0.1;
  // Steep sigmoid centered around 0.72 so >=0.90 requires strong genuine evidence
  const z = (clamped - 0.72) * 8.5;
  const prob = 1 / (1 + Math.exp(-z));
  return Number(Math.min(0.98, Math.max(0.05, prob)).toFixed(3));
}

function buildTokenIdf(workers: { fullName: string; aliases: string[] }[]): Map<string, number> {
  const df = new Map<string, number>();
  const totalDocs = Math.max(1, workers.length);
  for (const w of workers) {
    const tokens = new Set(
      [w.fullName, ...w.aliases]
        .flatMap((s) => normalizeArabic(s).split(' '))
        .filter((t) => t.length >= 2)
    );
    for (const tok of tokens) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  const idf = new Map<string, number>();
  for (const [tok, count] of df.entries()) {
    idf.set(tok, Math.log((totalDocs + 1) / (count + 0.5)) + 1);
  }
  return idf;
}

export function matchWorkersForEntries(
  entries: ParsedEntry[],
  workers: {
    id: string;
    fullName: string;
    aliases: string[];
    status: string;
    groupId?: string;
    groupName?: string;
    lastSeen?: string;
    daysSinceLastPresent?: number;
    isReturning?: boolean;
    attendanceCount?: number;
  }[],
  rejectedPairs: { rawNorm: string; workerId: string }[] = [],
  context: MatchContext = {}
): MatchDecision[] {
  const rejectedSet = new Set(rejectedPairs.map((r) => `${r.rawNorm}::${r.workerId}`));
  const yesterdaySet = new Set(context.yesterdayWorkerIds ?? []);
  const eligibleWorkers = context.includeInactive
    ? workers
    : workers.filter((w) => w.status === 'active');
  const idfMap = buildTokenIdf(eligibleWorkers);
  const claimedExactIds = new Set<string>();

  // First pass: exact & alias matches claim workers (co-presence constraint)
  const initialExact = new Map<number, MatchDecision>();
  entries.forEach((entry, idx) => {
    const normEntry = normalizeArabic(entry.cleanName);
    for (const w of eligibleWorkers) {
      if (rejectedSet.has(`${normEntry}::${w.id}`)) continue;
      if (normalizeArabic(w.fullName) === normEntry) {
        claimedExactIds.add(w.id);
        initialExact.set(idx, {
          entry,
          status: 'exact',
          selectedWorkerId: w.id,
          candidates: [
            {
              workerId: w.id,
              fullName: w.fullName,
              score: 1,
              reason: 'مطابقة تامة للاسم',
              differences: [],
              usualGroup: w.groupName,
              lastSeen: w.lastSeen,
              daysSinceLastPresent: w.daysSinceLastPresent,
              isReturning: w.isReturning,
              attendanceCount: w.attendanceCount,
              status: w.status,
            },
          ],
        });
        return;
      }
      if (w.aliases.some((al) => normalizeArabic(al) === normEntry)) {
        claimedExactIds.add(w.id);
        initialExact.set(idx, {
          entry,
          status: 'exact',
          selectedWorkerId: w.id,
          candidates: [
            {
              workerId: w.id,
              fullName: w.fullName,
              score: 0.99,
              reason: 'مطابقة تامة للاسم البديل',
              differences: [],
              usualGroup: w.groupName,
              lastSeen: w.lastSeen,
              daysSinceLastPresent: w.daysSinceLastPresent,
              isReturning: w.isReturning,
              attendanceCount: w.attendanceCount,
              status: w.status,
            },
          ],
        });
        return;
      }
    }
  });

  // Second pass: IDF + Jaro-Winkler + subset + context priors + calibration
  return entries.map((entry, idx) => {
    const exact = initialExact.get(idx);
    if (exact) return exact;

    const normEntry = normalizeArabic(entry.cleanName);
    const entryTokens = normEntry.split(' ').filter(Boolean);

    const scored: WorkerMatchCandidate[] = eligibleWorkers
      .filter((w) => !rejectedSet.has(`${normEntry}::${w.id}`))
      .map((w) => {
        const variants = [w.fullName, ...w.aliases];
        let bestRaw = 0;
        let bestReason = 'تشابه في المقاطع والأحرف';
        let diffs: string[] = [];

        for (const variant of variants) {
          const targetTokens = normalizeArabic(variant).split(' ').filter(Boolean);
          let weightedSum = 0;
          let totalWeight = 0;
          const usedT = new Set<number>();
          const localDiffs: string[] = [];

          for (const et of entryTokens) {
            const weight = idfMap.get(et) ?? 1.2;
            totalWeight += weight;
            let bestTokSim = 0;
            let bestTIdx = -1;
            for (let j = 0; j < targetTokens.length; j++) {
              if (usedT.has(j)) continue;
              const tt = targetTokens[j];
              const levSim = 1 - levenshtein(et, tt) / Math.max(et.length, tt.length, 1);
              const jwSim = jaroWinkler(et, tt);
              const sim = Math.max(levSim, jwSim * 0.96);
              if (sim > bestTokSim) {
                bestTokSim = sim;
                bestTIdx = j;
              }
            }
            if (bestTIdx >= 0 && bestTokSim >= 0.7) {
              usedT.add(bestTIdx);
              weightedSum += bestTokSim * weight;
              if (bestTokSim < 0.99) {
                localDiffs.push(`${et} ↔ ${targetTokens[bestTIdx]}`);
              }
            } else {
              localDiffs.push(`مقطع غير متطابق: ${et}`);
            }
          }

          // Token subset bonus (e.g., "أحمد علي" matching "أحمد محمود علي")
          const idfSim = totalWeight > 0 ? weightedSum / totalWeight : 0;
          const subsetBoost =
            entryTokens.length >= 2 &&
            entryTokens.length < targetTokens.length &&
            idfSim >= 0.85
              ? 0.04
              : 0;

          let candidateScore = idfSim + subsetBoost;
          // Context priors
          if (context.targetGroupId && w.groupId === context.targetGroupId) {
            candidateScore += 0.03;
          }
          if (yesterdaySet.has(w.id)) {
            candidateScore += 0.02;
          }
          if ((w.attendanceCount ?? 0) >= 3) {
            candidateScore += 0.01;
          }
          // Co-presence penalty if worker already matched elsewhere in same paste
          if (claimedExactIds.has(w.id)) {
            candidateScore -= 0.18;
          }

          if (candidateScore > bestRaw) {
            bestRaw = candidateScore;
            diffs = localDiffs;
            bestReason =
              variant === w.fullName
                ? 'تشابه مرجّح بالمقاطع النادرة'
                : `تشابه مع الاسم البديل (${variant})`;
          }
        }

        const calibrated = calibrateConfidence(bestRaw);
        return {
          workerId: w.id,
          fullName: w.fullName,
          score: calibrated,
          reason: bestReason,
          differences: diffs,
          usualGroup: w.groupName,
          lastSeen: w.lastSeen,
          daysSinceLastPresent: w.daysSinceLastPresent,
          isReturning: w.isReturning,
          attendanceCount: w.attendanceCount,
          status: w.status,
        };
      })
      .filter((c) => c.score >= 0.45)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    if (scored.length === 0) {
      return { entry, status: 'unmatched', candidates: [] };
    }

    const top = scored[0];
    const second = scored[1];
    const gap = second ? top.score - second.score : 1;
    const preselect = top.score >= 0.9 && gap >= 0.08 ? top.workerId : undefined;

    return {
      entry,
      status: 'suggested',
      selectedWorkerId: preselect,
      candidates: scored,
    };
  });
}
