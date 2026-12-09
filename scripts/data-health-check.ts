import fs from 'node:fs';
import path from 'node:path';
import { createBackupSnapshot, loadDatabase, saveDatabase } from '../src/server/store.ts';
import { runDataHealthCheck } from '../src/server/services/data-health.ts';

const args = process.argv.slice(2);
const wantRepair = args.includes('--repair');
const confirmToken = args.find((a) => a.startsWith('--confirm='))?.split('=')[1];
const outputJson = args.includes('--json');

function main() {
  const dbPath = path.resolve(process.cwd(), 'data', 'asik_workforce_db.json');
  if (!fs.existsSync(dbPath)) {
    console.log('ℹ️ لم يُعثر على ملف قاعدة البيانات بعد في data/asik_workforce_db.json — لا توجد بيانات للفحص.');
    process.exit(0);
  }

  const db = loadDatabase();
  const report = runDataHealthCheck(db);

  if (outputJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('   فحص سلامة بيانات ASIK Workforce (قراءة فقط افتراضياً)  ');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`تاريخ الفحص        : ${report.checkedAt}`);
    console.log(`الحالة العامة      : ${report.healthy ? 'سليمة ✓' : 'تتطلب مراجعة ⚠'}`);
    console.log(`الأيام المسجلة     : ${report.summary.totalDaysTracked} (مغلق: ${report.summary.closedDays} · مفتوح/مسودة: ${report.summary.openOrDraftDays})`);
    console.log(`أول / آخر تاريخ    : ${report.summary.earliestDate ?? '—'} → ${report.summary.latestEnteredDate ?? '—'}`);
    console.log(`أيام عمل فارغة     : ${report.summary.gapDatesCount}`);
    console.log(`العمال في القاعدة  : ${report.summary.workersTotal} (فعّال: ${report.summary.workersActive} · معطل/مؤرشف: ${report.summary.workersDisabledOrArchived})`);
    console.log(`المجموعات/المشرفون : ${report.summary.groupsTotal} (فعّال: ${report.summary.groupsActive})`);
    console.log(`سجلات الحضور       : ${report.summary.attendanceActiveRecords} نشط · ${report.summary.attendanceSoftDeletedRecords} محذوف ناعماً`);
    console.log(`سجلات الآليات      : ${report.summary.equipmentTotal} آلية · ${report.summary.equipmentLogsTotal} سجل يومي`);
    console.log(`آخر نسخة احتياطية  : ${report.summary.lastBackupAt ?? 'لم تُنفذ بعد'} (${report.summary.backupHistoryCount} نسخة)`);
    console.log('-----------------------------------------------------------');
    if (report.issues.length === 0) {
      console.log('✓ لم تُكتشف أي مشكلات تكامل أو أيتام أو تكرارات.');
    } else {
      for (const issue of report.issues) {
        console.log(`[${issue.severity.toUpperCase()}] ${issue.title} (${issue.count})`);
        console.log(`  الوصف: ${issue.details}`);
        if (issue.samples.length > 0) {
          console.log(`  عينات: ${issue.samples.join(' | ')}`);
        }
      }
    }
  }

  if (wantRepair) {
    if (confirmToken !== 'REPAIR') {
      console.error('\n✖ وضع الإصلاح محمي: لا يُنفذ أي تعديل تلقائي بدون تمرير --confirm=REPAIR بعد مراجعة الفحص.');
      process.exit(1);
    }
    const snap = createBackupSnapshot(db, 'pre_health_repair');
    let fixedCount = 0;

    // Only repair non-destructive closed-day missing snapshots by freezing existing day records
    for (const [dt, lc] of Object.entries(db.dayLifecycles)) {
      if (lc.state === 'closed' && (!lc.snapshots || lc.snapshots.length === 0)) {
        const dayRecs = db.attendance.filter((a) => a.date === dt && !a.deletedAt).map((a) => structuredClone(a));
        lc.snapshots = [
          {
            version: 1,
            createdAt: new Date().toISOString(),
            byUserId: 'health-check-cli',
            reason: 'توليد لقطة محفوظة ليوم مغلق أثناء الصيانة الآمنة',
            records: dayRecs,
          },
        ];
        fixedCount++;
      }
    }

    if (fixedCount > 0) {
      saveDatabase(db);
    }
    console.log(`\n✓ تم أخذ نسخة احتياطية قبل الإصلاح (${snap.fileName}) وتوليد ${fixedCount} لقطة غير متلفة.`);
  }
}

main();
