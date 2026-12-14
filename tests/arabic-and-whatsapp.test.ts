import { describe, expect, it } from 'vitest';
import {
  matchArabicEmployeeName,
  normalizeArabicRelaxed,
  normalizeArabicStrict,
  SearchableWorker,
} from '@/lib/arabic';
import { parseWhatsAppAttendanceText } from '@/lib/whatsapp-parser';

const SAMPLE_WORKERS: SearchableWorker[] = [
  {
    _id: 'w1',
    workerCode: 'W-0101',
    arabicName: 'أحمد محمد العلي',
    aliases: ['أبو محمد العلي'],
    englishName: 'Ahmad Al-Ali',
    category: 'Steel Fixer',
    status: 'active',
  },
  {
    _id: 'w2',
    workerCode: 'W-0102',
    arabicName: 'حمزة خالد السعيد',
    aliases: [],
    englishName: 'Hamza Al-Saeed',
    category: 'Carpenter',
    status: 'active',
  },
  {
    _id: 'w3',
    workerCode: 'W-0103',
    arabicName: 'طارق محمود الحسن',
    aliases: [],
    category: 'Mason',
    status: 'active',
  },
  {
    _id: 'w4',
    workerCode: 'W-0104',
    arabicName: 'طارق محمود الحسين',
    aliases: [],
    category: 'Mason',
    status: 'active',
  },
];

describe('Arabic normalization and conservative fuzzy matching', () => {
  it('normalizes alef variants, alef maksura, tashkeel, tatweel, and punctuation', () => {
    expect(normalizeArabicStrict('أَحْمَـــد إِبراهيم آغا')).toBe('احمد ابراهيم اغا');
    expect(normalizeArabicStrict('موسى مصطفى')).toBe('موسي مصطفي');
    expect(normalizeArabicRelaxed('حمزة')).toBe('حمزه');
  });

  it('distinguishes exact match vs high-confidence variant match', () => {
    const exactRes = matchArabicEmployeeName('أحمد محمد العلي', SAMPLE_WORKERS);
    expect(exactRes.confidence).toBe('high');
    expect(exactRes.matchStatus).toBe('exact');
    expect(exactRes.bestMatch?.workerId).toBe('w1');

    const variantRes1 = matchArabicEmployeeName('احمد محمد العلي', SAMPLE_WORKERS);
    expect(variantRes1.confidence).toBe('high');
    expect(variantRes1.matchStatus).toBe('high');
    expect(variantRes1.bestMatch?.workerId).toBe('w1');

    const variantRes2 = matchArabicEmployeeName('حمزه خالد السعيد', SAMPLE_WORKERS);
    expect(variantRes2.confidence).toBe('high');
    expect(variantRes2.matchStatus).toBe('high');
    expect(variantRes2.bestMatch?.workerId).toBe('w2');
  });

  it('matches aliases cleanly', () => {
    const res = matchArabicEmployeeName('ابو محمد العلي', SAMPLE_WORKERS);
    expect(res.confidence).toBe('high');
    expect(res.matchStatus).toBe('high');
    expect(res.bestMatch?.workerId).toBe('w1');
  });

  it('downgrades ambiguous near-ties to needs_review so operator must confirm', () => {
    const res = matchArabicEmployeeName('طارق محمود الحس', SAMPLE_WORKERS);
    expect(res.confidence).toBe('low');
    expect(res.matchStatus).toBe('needs_review');
    expect(res.candidates.length).toBeGreaterThanOrEqual(2);
  });

  it('returns unknown for unrecognized workers instead of guessing', () => {
    const res = matchArabicEmployeeName('عمران يونس الدمشقي', SAMPLE_WORKERS);
    expect(res.confidence).toBe('unknown');
    expect(res.matchStatus).toBe('unknown');
    expect(res.bestMatch).toBeNull();
  });
});

describe('WhatsApp attendance message parser', () => {
  it('parses numbered lines, assigns matchStatus labels, detects duplicates, times, statuses, and unknowns', () => {
    const raw = [
      'حضور صباحي T2 2026-12-13',
      '1- أحمد محمد العلي',
      '2- حمزه خالد السعيد 08:15 متأخر',
      '3- احمد محمد العلي', // duplicate in paste (resolved to same worker)
      '4- شخص غير معروف بالقاعدة',
    ].join('\n');

    const rows = parseWhatsAppAttendanceText(
      raw,
      SAMPLE_WORKERS,
      new Set(['w2']) // w2 already recorded today
    );

    expect(rows).toHaveLength(4);
    expect(rows[0].selectedWorkerId).toBe('w1');
    expect(rows[0].matchStatus).toBe('exact');
    expect(rows[0].extractedStatus).toBe('present');
    expect(rows[0].isDuplicateInPaste).toBe(false);

    expect(rows[1].selectedWorkerId).toBe('w2');
    expect(rows[1].matchStatus).toBe('high');
    expect(rows[1].extractedStatus).toBe('late');
    expect(rows[1].arrivalTime).toBe('08:15');
    expect(rows[1].alreadyRecordedToday).toBe(true);

    expect(rows[2].isDuplicateInPaste).toBe(true);
    expect(rows[2].matchStatus).toBe('duplicate');

    expect(rows[3].confidence).toBe('unknown');
    expect(rows[3].matchStatus).toBe('unknown');
    expect(rows[3].selectedWorkerId).toBeNull();
  });
});
