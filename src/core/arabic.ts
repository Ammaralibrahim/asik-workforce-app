/**
 * Pure Arabic text normalization, digit conversion, Jaro-Winkler & Levenshtein similarity helpers.
 * Zero framework or database dependencies.
 */

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export function toWesternDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
}

export function normalizeArabic(s: string): string {
  if (!s) return '';
  let out = toWesternDigits(s)
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/[،؛ـ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  out = out.replace(/\bعبد\s+ال/g, 'عبدال');
  return out;
}

export function compactKey(s: string): string {
  return normalizeArabic(s)
    .replace(/[^a-z0-9\u0621-\u064A]/g, '')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1;
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j]) continue;
      if (s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let t = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }

  const jaro = (matches / len1 + matches / len2 + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function similarityScore(rawA: string, rawB: string): number {
  const a = normalizeArabic(rawA);
  const b = normalizeArabic(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const compA = compactKey(a);
  const compB = compactKey(b);
  if (compA === compB) return 0.99;

  const tokensA = a.split(' ').filter(Boolean);
  const tokensB = b.split(' ').filter(Boolean);

  let matchedTokens = 0;
  const usedB = new Set<number>();
  for (const ta of tokensA) {
    let bestIdx = -1;
    let bestTokenSim = 0;
    for (let j = 0; j < tokensB.length; j++) {
      if (usedB.has(j)) continue;
      const tb = tokensB[j];
      const maxLen = Math.max(ta.length, tb.length);
      const levSim = maxLen === 0 ? 1 : 1 - levenshtein(ta, tb) / maxLen;
      const jwSim = jaroWinkler(ta, tb);
      const sim = Math.max(levSim, jwSim * 0.95);
      if (sim > bestTokenSim) {
        bestTokenSim = sim;
        bestIdx = j;
      }
    }
    if (bestIdx >= 0 && bestTokenSim >= 0.72) {
      usedB.add(bestIdx);
      matchedTokens += bestTokenSim;
    }
  }

  const tokenScore = matchedTokens / Math.max(tokensA.length, tokensB.length);
  const maxComp = Math.max(compA.length, compB.length);
  const charScore = maxComp === 0 ? 0 : 1 - levenshtein(compA, compB) / maxComp;
  const jwFull = jaroWinkler(compA, compB);

  return Math.min(0.98, Math.max(0, tokenScore * 0.55 + charScore * 0.25 + jwFull * 0.2));
}
