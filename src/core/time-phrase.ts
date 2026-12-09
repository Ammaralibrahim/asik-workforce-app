import { normalizeArabic, toWesternDigits } from './arabic.ts';
import { fromMinutes, HHmm } from './time.ts';

export type DirectiveKind =
  | 'checkIn'
  | 'checkOut'
  | 'break'
  | 'absent'
  | 'leave'
  | 'sick'
  | 'halfDay'
  | 'permission'
  | 'late'
  | 'allPresent';

export interface TimePhrase {
  time?: HHmm;
  from?: HHmm;
  to?: HHmm;
  assumed?: 'am' | 'pm';
  ambiguities: string[];
  confidence: number;
}

const WORD_NUMBERS: Record<string, number> = {
  'واحده': 1, 'واحد': 1, 'الواحده': 1, 'وحده': 1,
  'اثنين': 2, 'ثنتين': 2, 'الثانيه': 2, 'تانيه': 2, 'تنتين': 2,
  'ثلاثه': 3, 'ثلاث': 3, 'الثالثه': 3, 'تلاته': 3,
  'اربعه': 4, 'اربع': 4, 'الرابعه': 4,
  'خمسه': 5, 'خمس': 5, 'الخامسه': 5,
  'سته': 6, 'ست': 6, 'السادسه': 6,
  'سبعه': 7, 'سبع': 7, 'السابعه': 7,
  'ثمانيه': 8, 'ثمان': 8, 'الثامنه': 8, 'تمانيه': 8,
  'تسعه': 9, 'تسع': 9, 'التاسعه': 9,
  'عشره': 10, 'عشر': 10, 'العاشره': 10,
  'احدى عشر': 11, 'احداشر': 11, 'الحاديه عشر': 11,
  'اثنا عشر': 12, 'طناشر': 12, 'الثانيه عشر': 12, 'الظهر': 12,
};

function parseSingleClockExpression(
  rawSegment: string,
  kind: DirectiveKind,
  explicitMeridiemHint?: 'am' | 'pm'
): { hhmm: HHmm; assumed?: 'am' | 'pm'; ambiguous: boolean; explicitMeridiem: boolean } | null {
  const norm = normalizeArabic(toWesternDigits(rawSegment));

  if (/منتصف الليل|نص الليل/.test(norm)) {
    return { hhmm: '00:00', assumed: 'am', ambiguous: false, explicitMeridiem: true };
  }

  let explicitMeridiem: 'am' | 'pm' | undefined = explicitMeridiemHint;
  if (/(صباحا|صباح|فجرا|\bص\b|\bam\b)/.test(norm)) {
    explicitMeridiem = 'am';
  } else if (/(مساء|مسا|عصرا|عصر|ليلا|\bم\b|\bpm\b)/.test(norm)) {
    explicitMeridiem = 'pm';
  } else if (/(ظهرا|ظهر)/.test(norm)) {
    explicitMeridiem = 'pm';
  }

  // Match HH:MM or H.MM
  let hour: number | null = null;
  let minute = 0;

  const colonMatch = norm.match(/\b(\d{1,2})\s*[:.]\s*(\d{1,2})\b/);
  if (colonMatch) {
    hour = Number(colonMatch[1]);
    minute = Number(colonMatch[2]);
  } else {
    // Match digit hour + optional fraction words
    const numMatch = norm.match(/\b(\d{1,2})\b/);
    if (numMatch) {
      hour = Number(numMatch[1]);
    } else {
      // Match word number
      for (const [word, val] of Object.entries(WORD_NUMBERS)) {
        if (norm.includes(word)) {
          hour = val;
          break;
        }
      }
    }

    if (hour !== null) {
      if (/(?:و|وال)(?:نصف|نص)/.test(norm)) minute = 30;
      else if (/(?:و|وال)ربع/.test(norm)) minute = 15;
      else if (/(?:و|وال)(?:ثلث|تلت)/.test(norm)) minute = 20;
      else if (/الا ربع/.test(norm)) {
        hour = hour === 1 ? 12 : hour - 1;
        minute = 45;
      } else if (/الا عشره/.test(norm)) {
        hour = hour === 1 ? 12 : hour - 1;
        minute = 50;
      } else if (/الا خمسه/.test(norm)) {
        hour = hour === 1 ? 12 : hour - 1;
        minute = 55;
      } else if (/الا ثلث|الا تلت/.test(norm)) {
        hour = hour === 1 ? 12 : hour - 1;
        minute = 40;
      }
    }
  }

  if (hour === null || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  // 24h explicit if hour >= 13 or hour === 0
  if (hour >= 13 || hour === 0) {
    return {
      hhmm: fromMinutes(hour * 60 + minute),
      assumed: hour >= 12 ? 'pm' : 'am',
      ambiguous: false,
      explicitMeridiem: true,
    };
  }

  // Apply meridiem inference when 1..12
  let assumed: 'am' | 'pm' | undefined = explicitMeridiem;
  let ambiguous = false;

  if (!explicitMeridiem) {
    if (kind === 'checkIn' || kind === 'late') {
      if (hour >= 4 && hour <= 11) {
        assumed = 'am';
      } else {
        assumed = 'pm';
        ambiguous = true;
      }
    } else if (kind === 'checkOut' || kind === 'permission') {
      if (hour >= 1 && hour <= 11) {
        assumed = 'pm';
      } else {
        assumed = 'pm';
      }
      if (hour >= 7 && hour <= 10) ambiguous = true;
    } else if (kind === 'break') {
      // Midday 11-3
      if (hour === 11) assumed = 'am';
      else if (hour === 12 || (hour >= 1 && hour <= 3)) assumed = 'pm';
      else {
        assumed = 'pm';
        ambiguous = true;
      }
    } else {
      assumed = hour >= 6 && hour <= 11 ? 'am' : 'pm';
      ambiguous = true;
    }
  }

  let finalHour = hour;
  if (assumed === 'pm' && hour < 12) finalHour = hour + 12;
  if (assumed === 'am' && hour === 12) finalHour = 0;

  return {
    hhmm: fromMinutes(finalHour * 60 + minute),
    assumed,
    ambiguous,
    explicitMeridiem: Boolean(explicitMeridiem),
  };
}

export function parseTimePhrase(text: string, kind: DirectiveKind): TimePhrase | null {
  if (!text) return null;
  const norm = normalizeArabic(toWesternDigits(text));
  const ambiguities: string[] = [];

  // Check range patterns for break or shift ranges: "من 12 إلى 1", "12-1", "من الساعة 12 لل 1"
  const rangeRegex =
    /(?:من\s*(?:الساعه\s*)?)?([^\s-]+\s*(?::\s*\d{1,2}|ونصف|ونص|وربع|الا ربع)?(?:\s*(?:ص|صباحا|صباح|ظهرا|ظهر|عصرا|مساء|م))?)\s*(?:الي|ل|لل|حتي|-|–)\s*(?:الساعه\s*)?(.+)/;

  if (kind === 'break' || /(?:من\s+.*(?:الي|ل|لل|-|–)|^\d{1,2}(?::\d{2})?\s*[-–]\s*\d{1,2})/.test(norm)) {
    // Strip leading verb words like استراحة / غداء / بريك
    const cleaned = norm.replace(/^(استراحه|استراحه غداء|غداء|بريك|فتره)\s*/g, '').trim();
    const compactRange = cleaned.match(/(\d{1,2}(?::\d{2})?)\s*[-–]\s*(\d{1,2}(?::\d{2})?)/);
    if (compactRange) {
      const p1 = parseSingleClockExpression(compactRange[1], 'break');
      const p2 = parseSingleClockExpression(compactRange[2], 'break');
      if (p1 && p2) {
        if (p1.ambiguous || p2.ambiguous) {
          ambiguities.push('وقت الاستراحة بدون ص/م واضح، تم افتراض فترة الظهيرة');
        }
        return {
          from: p1.hhmm,
          to: p2.hhmm,
          assumed: p1.assumed,
          ambiguities,
          confidence: ambiguities.length ? 0.78 : 0.95,
        };
      }
    }

    const rMatch = cleaned.match(rangeRegex);
    if (rMatch) {
      const p1 = parseSingleClockExpression(rMatch[1], 'break');
      const p2 = parseSingleClockExpression(rMatch[2], 'break');
      if (p1 && p2) {
        if (p1.ambiguous || p2.ambiguous) {
          ambiguities.push('تم افتراض توقيت الظهيرة لنطاق الاستراحة');
        }
        return {
          from: p1.hhmm,
          to: p2.hhmm,
          assumed: p1.assumed,
          ambiguities,
          confidence: ambiguities.length ? 0.8 : 0.95,
        };
      }
    }
  }

  // Single time phrase
  const single = parseSingleClockExpression(norm, kind);
  if (!single) return null;

  if (single.ambiguous) {
    ambiguities.push(
      `الوقت "${single.hhmm}" لم يحدد صباحاً أو مساءً، تم ترجيح ${single.assumed === 'am' ? 'صباحاً' : 'مساءً'}`
    );
  }

  return {
    time: single.hhmm,
    assumed: single.assumed,
    ambiguities,
    confidence: single.explicitMeridiem ? 0.97 : single.ambiguous ? 0.72 : 0.88,
  };
}
