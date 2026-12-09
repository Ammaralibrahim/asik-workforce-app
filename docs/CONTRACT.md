# عقد الواجهات النقية (Pure Core Contract) — ASIK Workforce (النسخة التشغيلية)

جميع الدوال النقية في `src/core/` خالية تماماً من استيراد قواعد البيانات أو أطر الويب أو أي منطق مالي:

- `src/core/arabic.ts`: `toWesternDigits`, `normalizeArabic`, `compactKey`, `levenshtein`, `jaroWinkler`, `similarityScore`
- `src/core/time.ts`: `parseTimeInput`, `toMinutes`, `fromMinutes`, `formatDuration`, `roundMinutes`, `todayDamascus`, `addDays`, `weekdayAr`, `isFriday`, `diffDays`
- `src/core/time-phrase.ts`: `parseTimePhrase(text, kind)`
- `src/core/smart-paste.ts`: `parseSmartPaste(text, supervisors)`, `matchWorkersForEntries(entries, workers, rejectedPairs, context)` (يستثني المعطّلين/المؤرشفين افتراضياً ما لم يُمرّر `includeInactive: true`، ويزود المرشحين بإشارات `lastSeen`, `daysSinceLastPresent`, `isReturning`, `attendanceCount`), `calibrateConfidence`
- `src/core/attendance-calc.ts`: `evaluateAttendance(input)` (يدعم `manualMinutes`، `overrides` التشغيلية، وتعدد النطاقات والاستراحات مع `countedAsWork` دون اشتراط `arrivalTime`)
- `src/core/equipment-calc.ts`: `evaluateEquipmentLog(input)`, `isNonWorkingEquipmentState`, `normalizeWorkStateLabel` (حساب `grossMinutes`, `breakMinutes`, `netMinutes`, `standbyMinutes` والتنبيهات والأخطاء الحرجة التشغيلية)
- `src/core/equipment-fleet.ts`: `EXTRACTED_FORM_TITLE`, `EXTRACTED_FORM_COLUMNS`, `EXTRACTED_CONTRACTOR_SEED`, `EXTRACTED_EQUIPMENT_SEED`, `DEFAULT_NOT_WORKED_REASONS`, `isEquipmentEffectiveOnDate`, `getDayEquipmentRoster`, `findSimilarEquipment`
- `src/core/hours-summary.ts`: `buildHoursSummary(input)` (ملخص الحضور والساعات التشغيلية حسب العامل / المجموعة / المقاول / الآلية / المنطقة / المشروع)
- `src/core/dormancy.ts`: `getDormancyAlerts`
- `src/core/operation-result.ts`: `buildOperationResult`
- `src/core/report-model.ts`: `buildDayModel` (يدعم تصفية `!deletedAt`, `showEmptyGroups`, `engineerName`, ولقطات الأيام المغلقة `isClosed`, `snapshotWorkerNames`, `snapshotGroupNames`, `groupEngineerOverrides`), `checkDayInvariants`, `sanitizeExcelCell`, `buildEquipmentReportModel`, `checkEquipmentReportInvariants`, `buildEquipmentPeriodReport`
- `src/server/services/data-health.ts`: `runDataHealthCheck(db, referenceToday)` (فحص قرائي صرف لسلامة البيانات والفجوات والتكرارات والمراجع اليتيمة)
- `src/server/services/domain.ts`: `resolveEffectiveGroupForWorker`, `resolveEffectiveGroupEngineer`, `stampAttendanceSnapshots`, `checkDatabaseDayInvariants`, `buildDayReportModelFromDb` (تطبيق الفصل الصارم بين القاعدة الدائمة والسجلات اليومية)

