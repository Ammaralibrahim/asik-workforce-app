import { addDays, DateKey } from './time.ts';

export function getDormancyAlerts(input: {
  workers: { id: string; status: string; lastPresent: DateKey | null }[];
  today: DateKey;
  thresholdDays: number;
  excludedDates: DateKey[];
}): { workerId: string; daysAbsent: number }[] {
  const { workers, today, thresholdDays, excludedDates } = input;
  const excludedSet = new Set(excludedDates);
  const alerts: { workerId: string; daysAbsent: number }[] = [];

  for (const w of workers) {
    if (w.status !== 'active') continue;
    if (!w.lastPresent) continue;
    if (w.lastPresent >= today) continue;

    // Count non-excluded calendar days strictly after lastPresent up to and including today
    let cursor = addDays(w.lastPresent, 1);
    let absentDays = 0;
    let safety = 0;
    while (cursor <= today && safety < 400) {
      if (!excludedSet.has(cursor)) {
        absentDays++;
      }
      cursor = addDays(cursor, 1);
      safety++;
    }

    if (absentDays >= thresholdDays) {
      alerts.push({ workerId: w.id, daysAbsent: absentDays });
    }
  }

  return alerts.sort((a, b) => b.daysAbsent - a.daysAbsent);
}
