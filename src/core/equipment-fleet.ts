import { normalizeArabic, similarityScore } from './arabic.ts';
import type { EquipmentWorkState } from './equipment-calc.ts';
import type { DateKey } from './time.ts';

export const EXTRACTED_FORM_TITLE = 'تسجيل عمل الاليات - موقع المطار';

export const EXTRACTED_FORM_COLUMNS = [
  'التسلسل',
  'الالية',
  'دخول',
  'استراحة',
  'استراحة',
  'خروج',
  'ملاحظات',
] as const;

export const DEFAULT_NOT_WORKED_REASONS: { code: string; label: string }[] = [
  { code: 'breakdown', label: 'عطل' },
  { code: 'maintenance', label: 'صيانة' },
  { code: 'no_work', label: 'لا عمل مطلوب' },
  { code: 'off_site', label: 'خارج الموقع' },
  { code: 'holiday', label: 'عطلة' },
  { code: 'other', label: 'سبب آخر' },
];

export interface ExtractedContractorSeed {
  id: string;
  name: string;
  sortOrder: number;
}

export interface ExtractedEquipmentSeed {
  id: string;
  sortOrder: number;
  seqWithinContractor: number;
  name: string;
  equipmentClass: string;
  contractorId: string;
  contractorName: string;
  groupKey: string;
  code: string;
  isDaily: true;
  notes?: string;
}

/**
 * Verbatim contractor groups extracted from docs/EQUIPMENT_EXTRACTION.md
 */
export const EXTRACTED_CONTRACTOR_SEED: ExtractedContractorSeed[] = [
  { id: 'ctr-al-deeb', name: 'شركة الديب', sortOrder: 1 },
  { id: 'ctr-al-shahm', name: 'شركة الشهم', sortOrder: 2 },
  { id: 'ctr-al-hamshari', name: 'شركة الهمشري', sortOrder: 3 },
  { id: 'ctr-abu-omran', name: 'شركة أبو عمران', sortOrder: 4 },
  { id: 'ctr-al-qabouni', name: 'شركة القابوني', sortOrder: 5 },
  { id: 'ctr-bilal-abdelnabi', name: 'بلال عبد النبي', sortOrder: 6 },
];

/**
 * Verbatim 13 daily machines in exact order from docs/EQUIPMENT_EXTRACTION.md
 */
export const EXTRACTED_EQUIPMENT_SEED: ExtractedEquipmentSeed[] = [
  // 1. شركة الديب (1..5)
  {
    id: 'eq-deeb-1',
    sortOrder: 1,
    seqWithinContractor: 1,
    name: 'تركس',
    equipmentClass: 'تركس (جرافة)',
    contractorId: 'ctr-al-deeb',
    contractorName: 'شركة الديب',
    groupKey: 'ctr-al-deeb',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-deeb-2',
    sortOrder: 2,
    seqWithinContractor: 2,
    name: 'رافعة',
    equipmentClass: 'رافعة',
    contractorId: 'ctr-al-deeb',
    contractorName: 'شركة الديب',
    groupKey: 'ctr-al-deeb',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-deeb-3',
    sortOrder: 3,
    seqWithinContractor: 3,
    name: 'مدحلة',
    equipmentClass: 'مدحلة',
    contractorId: 'ctr-al-deeb',
    contractorName: 'شركة الديب',
    groupKey: 'ctr-al-deeb',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-deeb-4',
    sortOrder: 4,
    seqWithinContractor: 4,
    name: 'بوب كات 1',
    equipmentClass: 'بوب كات',
    contractorId: 'ctr-al-deeb',
    contractorName: 'شركة الديب',
    groupKey: 'ctr-al-deeb',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-deeb-5',
    sortOrder: 5,
    seqWithinContractor: 5,
    name: 'بوب كات 2',
    equipmentClass: 'بوب كات',
    contractorId: 'ctr-al-deeb',
    contractorName: 'شركة الديب',
    groupKey: 'ctr-al-deeb',
    code: '',
    isDaily: true,
  },

  // 2. شركة الشهم (1..3)
  {
    id: 'eq-shahm-1',
    sortOrder: 6,
    seqWithinContractor: 1,
    name: 'تركس',
    equipmentClass: 'تركس (جرافة)',
    contractorId: 'ctr-al-shahm',
    contractorName: 'شركة الشهم',
    groupKey: 'ctr-al-shahm',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-shahm-2',
    sortOrder: 7,
    seqWithinContractor: 2,
    name: 'حفارة صغيرة',
    equipmentClass: 'حفارة صغيرة',
    contractorId: 'ctr-al-shahm',
    contractorName: 'شركة الشهم',
    groupKey: 'ctr-al-shahm',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-shahm-3',
    sortOrder: 8,
    seqWithinContractor: 3,
    name: 'GCB',
    equipmentClass: 'حفارة لودر (GCB)',
    contractorId: 'ctr-al-shahm',
    contractorName: 'شركة الشهم',
    groupKey: 'ctr-al-shahm',
    code: '',
    isDaily: true,
  },

  // 3. شركة الهمشري (1..2)
  {
    id: 'eq-hamshari-1',
    sortOrder: 9,
    seqWithinContractor: 1,
    name: 'بوب كات 1',
    equipmentClass: 'بوب كات',
    contractorId: 'ctr-al-hamshari',
    contractorName: 'شركة الهمشري',
    groupKey: 'ctr-al-hamshari',
    code: '',
    isDaily: true,
  },
  {
    id: 'eq-hamshari-2',
    sortOrder: 10,
    seqWithinContractor: 2,
    name: 'بوب كات 2',
    equipmentClass: 'بوب كات',
    contractorId: 'ctr-al-hamshari',
    contractorName: 'شركة الهمشري',
    groupKey: 'ctr-al-hamshari',
    code: '',
    isDaily: true,
  },

  // 4. شركة أبو عمران (1)
  {
    id: 'eq-omran-1',
    sortOrder: 11,
    seqWithinContractor: 1,
    name: 'كرايدر',
    equipmentClass: 'كرايدر (ممهدة طرق)',
    contractorId: 'ctr-abu-omran',
    contractorName: 'شركة أبو عمران',
    groupKey: 'ctr-abu-omran',
    code: '',
    isDaily: true,
  },

  // 5. شركة القابوني (1)
  {
    id: 'eq-qabouni-1',
    sortOrder: 12,
    seqWithinContractor: 1,
    name: 'مدحلة صغيرة',
    equipmentClass: 'مدحلة صغيرة',
    contractorId: 'ctr-al-qabouni',
    contractorName: 'شركة القابوني',
    groupKey: 'ctr-al-qabouni',
    code: '',
    isDaily: true,
  },

  // 6. بلال عبد النبي (1)
  {
    id: 'eq-bilal-1',
    sortOrder: 13,
    seqWithinContractor: 1,
    name: 'صهريج',
    equipmentClass: 'صهريج',
    contractorId: 'ctr-bilal-abdelnabi',
    contractorName: 'بلال عبد النبي',
    groupKey: 'ctr-bilal-abdelnabi',
    code: '',
    isDaily: true,
  },
];

export interface EquipmentRef {
  id: string;
  name: string;
  code?: string;
  equipmentClass: string;
  contractorId?: string;
  groupKey?: string;
  isDaily?: boolean;
  sortOrder?: number;
  status?: 'active' | 'disabled' | 'archived';
  active?: boolean;
  isTemporary?: boolean;
  temporaryDate?: DateKey;
  createdEffectiveDate?: DateKey;
  disabledEffectiveDate?: DateKey;
}

export interface EquipmentOrderSnapshotItem {
  equipmentId: string;
  name: string;
  contractorId?: string;
  contractorName: string;
  sortOrder: number;
  groupKey: string;
  isTemporary?: boolean;
}

export function isEquipmentEffectiveOnDate(eq: EquipmentRef, date: DateKey): boolean {
  const lifecycle = eq.status ?? (eq.active === false ? 'disabled' : 'active');
  if (lifecycle === 'archived') return false;

  if (eq.isTemporary) {
    if (eq.temporaryDate !== date) return false;
    if (eq.disabledEffectiveDate && date >= eq.disabledEffectiveDate) return false;
    return true;
  }

  if (eq.isDaily === false) {
    return false;
  }

  if (eq.createdEffectiveDate && date < eq.createdEffectiveDate) {
    return false;
  }
  if (eq.disabledEffectiveDate && date >= eq.disabledEffectiveDate) {
    return false;
  }
  // If disabled without explicit effective date, treat as inactive immediately
  if (lifecycle === 'disabled' && !eq.disabledEffectiveDate) {
    return false;
  }
  return true;
}

export function getDayEquipmentRoster<T extends EquipmentRef>(
  equipments: T[],
  logsForDate: { equipmentId: string; workState?: EquipmentWorkState }[],
  date: DateKey,
  snapshotOrder?: EquipmentOrderSnapshotItem[]
): T[] {
  const eqMap = new Map(equipments.map((e) => [e.id, e]));
  const logIds = new Set(logsForDate.map((l) => l.equipmentId));

  // If day is closed and has a frozen snapshot order, honor snapshot order strictly
  if (snapshotOrder && snapshotOrder.length > 0) {
    const ordered: T[] = [];
    const seen = new Set<string>();
    for (const snap of snapshotOrder) {
      const found = eqMap.get(snap.equipmentId);
      if (found) {
        ordered.push(found);
        seen.add(found.id);
      }
    }
    for (const eq of equipments) {
      if (!seen.has(eq.id) && (isEquipmentEffectiveOnDate(eq, date) || logIds.has(eq.id))) {
        ordered.push(eq);
      }
    }
    return ordered;
  }

  const eligible = equipments.filter(
    (eq) => isEquipmentEffectiveOnDate(eq, date) || logIds.has(eq.id)
  );

  return eligible.sort((a, b) => {
    const soA = a.sortOrder ?? 9999;
    const soB = b.sortOrder ?? 9999;
    if (soA !== soB) return soA - soB;
    return a.name.localeCompare(b.name, 'ar');
  });
}

export function findSimilarEquipment<T extends { id: string; name: string; contractorId?: string }>(
  candidateName: string,
  candidateContractorId: string | undefined,
  existing: T[]
): { exactMatch?: T; similar: { item: T; score: number }[] } {
  const normCandidate = normalizeArabic(candidateName);
  if (!normCandidate) return { similar: [] };

  let exactMatch: T | undefined;
  const similar: { item: T; score: number }[] = [];

  for (const eq of existing) {
    const normEq = normalizeArabic(eq.name);
    const sameContractor =
      !candidateContractorId || !eq.contractorId || candidateContractorId === eq.contractorId;
    if (normEq === normCandidate && sameContractor) {
      exactMatch = eq;
      continue;
    }
    const score = similarityScore(candidateName, eq.name);
    if (score >= 0.72) {
      similar.push({ item: eq, score });
    }
  }

  similar.sort((a, b) => b.score - a.score);
  return { exactMatch, similar: similar.slice(0, 4) };
}
