export interface MatchCandidate {
  workerId: string;
  workerCode: string;
  arabicName: string;
  englishName?: string;
  category: string;
  status: 'active' | 'inactive';
  matchedAgainst: string;
  score: number;
}

export type MatchConfidence = 'high' | 'medium' | 'low' | 'unknown';
export type MatchStatusLabel = 'exact' | 'high' | 'needs_review' | 'unknown' | 'duplicate';

export interface ArabicMatchResult {
  confidence: MatchConfidence;
  matchStatus: MatchStatusLabel;
  bestMatch: MatchCandidate | null;
  candidates: MatchCandidate[];
  normalizedQuery: string;
}

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL_RE = /\u0640/g;
const PUNCTUATION_RE = /[^\p{L}\p{N}\s]/gu;

/**
 * Strict Arabic normalization for indexing & deterministic comparison:
 * - Strips diacritics (tashkeel) and tatweel
 * - Normalizes أ / إ / آ / ٱ -> ا
 * - Normalizes ى -> ي
 * - Strips punctuation, collapses whitespace
 * Note: Preserves ة vs ه in strict form so weighted comparison can differentiate them.
 */
export function normalizeArabicStrict(input: string): string {
  return input
    .trim()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(TATWEEL_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(PUNCTUATION_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Relaxed normalization additionally folds ة -> ه for carefully weighted comparison.
 */
export function normalizeArabicRelaxed(input: string): string {
  return normalizeArabicStrict(input).replace(/ة/g, 'ه');
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function tokenJaccard(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Computes conservative similarity score in [0, 1] between two Arabic/English name strings.
 * - Strict exact match => 1.00
 * - Relaxed (ة/ه) exact match => 0.96 (carefully weighted penalty for ة vs ه)
 * - Token & edit-distance composite otherwise
 */
export function computeNameSimilarity(query: string, target: string): number {
  const strictQ = normalizeArabicStrict(query);
  const strictT = normalizeArabicStrict(target);
  if (!strictQ || !strictT) return 0;
  if (strictQ === strictT) return 1.0;

  const relaxedQ = normalizeArabicRelaxed(query);
  const relaxedT = normalizeArabicRelaxed(target);
  if (relaxedQ === relaxedT) return 0.96;

  const qTokens = relaxedQ.split(' ').filter(Boolean);
  const tTokens = relaxedT.split(' ').filter(Boolean);

  const maxLen = Math.max(relaxedQ.length, relaxedT.length);
  const editSim = 1 - levenshteinDistance(relaxedQ, relaxedT) / maxLen;
  const jaccard = tokenJaccard(qTokens, tTokens);

  let orderedContainment = 0;
  if (qTokens.length >= 2 && tTokens.length > qTokens.length) {
    let idx = 0;
    for (const token of tTokens) {
      if (idx < qTokens.length && token === qTokens[idx]) idx++;
    }
    if (idx === qTokens.length) {
      orderedContainment = 0.85;
    }
  }

  const composite = Math.max(
    editSim * 0.65 + jaccard * 0.35,
    orderedContainment
  );

  // Single-token queries must never achieve high confidence against multi-token names
  if (qTokens.length === 1 && tTokens.length > 1) {
    return Math.min(composite, 0.72);
  }

  return Number(composite.toFixed(4));
}

export interface SearchableWorker {
  _id: string;
  workerCode: string;
  arabicName: string;
  aliases?: string[];
  englishName?: string;
  category: string;
  status: 'active' | 'inactive';
}

/**
 * Conservative fuzzy employee matcher.
 * NEVER auto-accepts ambiguous matches:
 * - Strict raw or strict normalized 1.0 match -> 'exact' (high confidence)
 * - High unambiguous >= 0.94 -> 'high'
 * - Medium / Low / Ambiguous -> 'needs_review'
 * - < 0.58 -> 'unknown'
 */
export function matchArabicEmployeeName(
  rawQuery: string,
  workers: SearchableWorker[]
): ArabicMatchResult {
  const normalizedQuery = normalizeArabicStrict(rawQuery);
  if (!normalizedQuery) {
    return {
      confidence: 'unknown',
      matchStatus: 'unknown',
      bestMatch: null,
      candidates: [],
      normalizedQuery: '',
    };
  }

  const scored: MatchCandidate[] = [];

  for (const w of workers) {
    const namesToCheck = [w.arabicName, ...(w.aliases ?? [])];
    if (w.englishName) namesToCheck.push(w.englishName);

    let bestScore = 0;
    let bestLabel = w.arabicName;

    for (const candidateName of namesToCheck) {
      if (!candidateName) continue;
      const s = computeNameSimilarity(rawQuery, candidateName);
      if (s > bestScore) {
        bestScore = s;
        bestLabel = candidateName;
      }
    }

    if (bestScore >= 0.55) {
      scored.push({
        workerId: w._id,
        workerCode: w.workerCode,
        arabicName: w.arabicName,
        englishName: w.englishName,
        category: w.category,
        status: w.status,
        matchedAgainst: bestLabel,
        score: bestScore,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return a.arabicName.localeCompare(b.arabicName, 'ar');
  });

  const topCandidates = scored.slice(0, 5);
  const top = topCandidates[0] ?? null;
  const second = topCandidates[1] ?? null;

  if (!top || top.score < 0.58) {
    return {
      confidence: 'unknown',
      matchStatus: 'unknown',
      bestMatch: null,
      candidates: topCandidates,
      normalizedQuery,
    };
  }

  const isAmbiguous =
    second !== null &&
    (second.score === top.score ||
      (top.score < 1.0 && top.score - second.score < 0.05 && second.score >= 0.72));

  if (isAmbiguous) {
    return {
      confidence: 'low',
      matchStatus: 'needs_review',
      bestMatch: top,
      candidates: topCandidates,
      normalizedQuery,
    };
  }

  let confidence: MatchConfidence;
  let matchStatus: MatchStatusLabel;
  if (top.score === 1.0) {
    confidence = 'high';
    matchStatus =
      rawQuery.trim() === top.arabicName.trim() ? 'exact' : 'high';
  } else if (top.score >= 0.94) {
    confidence = 'high';
    matchStatus = 'high';
  } else if (top.score >= 0.78) {
    confidence = 'medium';
    matchStatus = 'needs_review';
  } else {
    confidence = 'low';
    matchStatus = 'needs_review';
  }

  return {
    confidence,
    matchStatus,
    bestMatch: top,
    candidates: topCandidates,
    normalizedQuery,
  };
}

function escapeRegexChars(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DIACRITIC_CLASS = '[\\u064B-\\u065F\\u0670\\u0640]*';

/**
 * Builds a bounded, ReDoS-safe RegExp that matches Arabic spelling variations
 * (Alef forms أ/إ/آ/ٱ/ا, Ya forms ي/ى/ئ, Ta Marbuta ة/ه, and optional diacritics/tatweel)
 * as well as case-insensitive Latin/numeric partial queries.
 */
export function buildArabicSearchRegex(rawQuery: string): RegExp | null {
  const cleaned = rawQuery
    .trim()
    .slice(0, 80)
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(TATWEEL_RE, '')
    .replace(/\s+/g, ' ');

  if (!cleaned) return null;

  let pattern = '';
  for (const ch of cleaned) {
    if (ch === ' ') {
      pattern += '\\s+';
    } else if ('أإآٱا'.includes(ch)) {
      pattern += `[أإآٱا]${DIACRITIC_CLASS}`;
    } else if ('يئى'.includes(ch)) {
      pattern += `[يئى]${DIACRITIC_CLASS}`;
    } else if ('ةه'.includes(ch)) {
      pattern += `[ةه]${DIACRITIC_CLASS}`;
    } else if ('وؤ'.includes(ch)) {
      pattern += `[وؤ]${DIACRITIC_CLASS}`;
    } else if (/[\u0621-\u064A]/.test(ch)) {
      pattern += `${escapeRegexChars(ch)}${DIACRITIC_CLASS}`;
    } else {
      pattern += escapeRegexChars(ch);
    }
  }

  try {
    return new RegExp(pattern, 'i');
  } catch {
    return new RegExp(escapeRegexChars(cleaned), 'i');
  }
}

/**
 * Computes deterministic ranking score [0, 1] across candidate field strings so
 * exact/prefix matches always outrank loose partial or ة/ه relaxed matches.
 */
export function scoreArabicSearchCandidate(
  rawQuery: string,
  fields: Array<string | undefined | null>
): number {
  const qStrict = normalizeArabicStrict(rawQuery);
  const qRelaxed = normalizeArabicRelaxed(rawQuery);
  const rawLower = rawQuery.trim().toLowerCase();
  if (!qStrict && !rawLower) return 0;

  let best = 0;
  for (const field of fields) {
    if (!field) continue;
    const fRawLower = field.trim().toLowerCase();
    const fStrict = normalizeArabicStrict(field);
    const fRelaxed = normalizeArabicRelaxed(field);

    if (fRawLower === rawLower || (qStrict && fStrict === qStrict)) {
      best = Math.max(best, 1.0);
    } else if (qRelaxed && fRelaxed === qRelaxed) {
      best = Math.max(best, 0.96);
    } else if (
      (rawLower && fRawLower.startsWith(rawLower)) ||
      (qStrict && fStrict.startsWith(qStrict))
    ) {
      best = Math.max(best, 0.9);
    } else if (qStrict && fStrict.includes(qStrict)) {
      best = Math.max(best, 0.8);
    } else if (qRelaxed && fRelaxed.includes(qRelaxed)) {
      best = Math.max(best, 0.72);
    } else if (rawLower && fRawLower.includes(rawLower)) {
      best = Math.max(best, 0.75);
    }
  }

  return best;
}

