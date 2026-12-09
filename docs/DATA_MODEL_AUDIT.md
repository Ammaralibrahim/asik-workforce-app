# تدقيق نموذج البيانات وفصل القاعدة الدائمة عن السجلات اليومية (`DATA_MODEL_AUDIT.md`)

تاريخ الفحص: 2026-12-09  
نطاق الفحص: القاعدة الخلفية (`server.ts`, `src/server/*`)، النواة النقية (`src/core/*`)، وواجهات المستخدم (`src/views/*`, `src/components/*`, `src/App.tsx`).

---

## 1. الإجابة الصريحة على أسئلة الفحص الإلزامية

### أ) أين يُنسخ حضور يوم سابق إلى يوم جديد؟
1. **اليوم الجديد لا ينسخ حضور الأمس تلقائياً عند فتحه**: عند طلب `/api/bootstrap?date=YYYY-MM-DD` (`server.ts:512-518`)، أي تاريخ غير موجود في `db.dayLifecycles` يُعاد ككائن `{ date, state: 'draft', rollCallNames: [], pasteHashes: [], snapshots: [] }` وتُرجع `dayAttendance` كصفوف `db.attendance.filter(a => a.date === date)` فقط (أي `0` سجل).
2. **النسخ الوحيد الموجود هو إجراء يدوي صريح**: زر «نسخ حضور أمس» في شاشة الحضور (`SmartPasteAndAttendanceViews.tsx:602-605`) يستدعي `POST /api/attendance/bulk` بالإجراء `action: 'copy_prev_day'` (`server.ts:1158-1201`).
3. **الالتباس الموجود في `StandingAssignment` و `defaultGroupId`**: عند استدعاء `/api/attendance/upsert` (`server.ts:1068`), `/api/attendance/bulk` (`server.ts:1219`), `/api/workers` مع `markPresentDate` (`server.ts:739`), أو `/api/attendance/smart-paste/apply` (`server.ts:1513`), يتم سحب `worker.defaultGroupId` تلقائياً، بينما جدول `db.standingAssignments` (بتواريخ السريان `effectiveFrom` / `effectiveTo`) لا يُستشار عند اقتراح المجموعة للعامل الحاضر فعلياً في اليوم.

### ب) كيف يُحسب «العمال النشطون» في الصفحة الرئيسية (`TodayCommandView`)؟
- **خلط صريح (High)**: في `src/views/TodayAndWorkersViews.tsx:105-106` و `354-363`:
  ```ts
  const activeWorkersCount = data.workers.filter((w) => w.status === 'active').length;
  const presentCount = data.attendance.filter((a) => a.status === 'present').length;
  ```
  ثم يعرض الكارت الرئيسي (`HeroStat` في سطر `356`):
  `value={presentCount}` و `dimSuffix={'/ ' + activeWorkersCount + ' نشط'}`، وفي منحنى الحضور (`AreaChart` سطر `458`): `secondaryLabel="النشطون"`.
- **الأثر**: على أي يوم جديد لم يبدأ تفقده بعد، يظهر `0 / N نشط` وكأن الكل غائب أو كأن عدد العمال الدائمين هو هدف يومي أو حضور، كما يستخدم مصطلح «نشط» المجرد دون تمييز بين «الحاضرون اليوم» و«العمال في القاعدة»، ولا تظهر شارة صريحة لحالة «لم يبدأ التفقد» ولا مقارنة اختيارية خافتة بحضور الأمس (`أمس: X`).

### ج) هل يُنشأ العامل داخل سجل اليوم فقط أم في قاعدة العمال الدائمة؟
- **يُنشأ في القاعدة الدائمة مع حضور اليوم المعني**:
  - في `POST /api/workers` (`server.ts:671-759`): يُضاف إلى `db.workers` أولاً، وإذا مُرر `markPresentDate` يضيف سجل حضور لذلك التاريخ فقط.
  - في `POST /api/attendance/smart-paste/apply` (`server.ts:1459-1492`): عند اختيار إنشاء عامل جديد، يتحقق من عدم تكرار الاسم المطبع في `db.workers` ويُنشئه في `db.workers` ثم يضيف سجل حضور لـ `input.date` فقط.
- **الفجوة (Medium)**:
  1. نموذج `Worker` (`src/server/types.ts:51-70`) يفتقد حقلي `firstSeenDate` و `creationSource` (مثل: `'تفقد 2026-12-09'` أو `'إدخال يدوي'` أو `'استيراد'`).
  2. شاشة دليل العمال (`WorkersView`) لا تعرض ملخص عدّاد القاعدة الدائمة (`العمال في القاعدة: إجمالي / فعّال / معطّل / مؤرشف`) ولا مصدر الإنشاء/أول ظهور.

### د) هل المشرفون والمجموعات دائمون أم مرتبطون بيوم واحد؟
- **دائمون في `db.groups`** (`src/server/types.ts:72-85`) وتظهر كل المجموعات في `DistributionView` كل يوم بدءاً من `0` عمال.
- **الفجوات (High)**:
  1. كائن `WorkGroup` يفتقد حقل **«المهندس المسؤول»** الدائم (`engineerName` / `engineerId`)، ويفتقد نظام **التجاوز اليومي المؤقت للمهندس المسؤول** (`groupEngineerOverrides` على مستوى اليوم الواحد في `DayLifecycle`) بحيث لو تغيّر المهندس ليوم محدد لا يتأثر أي يوم آخر.
  2. دالة `buildDayModel` (`src/core/report-model.ts:54-169`) وإعدادات النظام (`SystemSettings`) لا تدعم إعداد إظهار/إخفاء المجموعات الفارغة في التقرير اليومي (`showEmptyGroupsInReport` الافتراضي `false`)، بحيث تبقى المجموعات التي لم يُوزَّع عليها عمال في ذلك اليوم مخفية افتراضياً وتظهر فقط عند تفعيل الإعداد أو وجود عمال.

### هـ) ما الذي يُخزَّن في `localStorage` / `sessionStorage` مقارنةً بـ DB الخادم؟
تم فحص كل الاستخدامات عبر `src/`:
1. `src/client/ui-prefs.ts:24,48`: تفضيلات المظهر والكثافة واللون فقط (`theme`, `density`, `accent`, `highContrast`) — مقبول تماماً.
2. `src/components/ui/Dropdowns.tsx:36,47`: آخر 5 اختيارات في القوائم المنسدلة (`asik_recent_*`) — تفضيل UI فقط.
3. `src/components/SmartPasteWizardModal.tsx:86,119,286`: مسودة نص اللصق الذكي أثناء فتح المعالج (`sessionStorage`) وتُمسح عند التطبيق — مسودة مؤقتة مقبولة.
4. `src/client/offline-queue.ts:44-96`: طابور الكتابة المؤقت عند انقطاع الإنترنت (`IndexedDB` مع fallback إلى `localStorage`).
- **لا توجد أي سجلات دائمة مخزنة محلياً كبديل عن الخادم**، لكن تنقصنا مؤشرات تأكيد الحفظ الصريح من الخادم وحماية مغادرة الصفحة عند وجود تعديلات غير محفوظة.

### و) فجوات اللقطات المجمدة (Closed Day Snapshots) والتقارير التاريخية
- **فجوة حرجة (Blocker)**:
  - في `POST /api/days/:date/close` (`server.ts:1625-1637`)، يتم حفظ `lc.snapshots` لنسخة `AttendanceRecord[]` ولقطة `equipmentOrderSnapshot` للآليات، **لكن `AttendanceRecord` لا يحفظ لقطة اسم العامل ولا اسم المجموعة ولا اسم المهندس المسؤول**.
  - والأخطر: في `GET /api/reports/daily-roster/preview` (`server.ts:2617-2627`) و `POST /api/reports/export` (`server.ts:2653-2663`)، يتم تمرير `db.workers` و `db.groups` الحية مباشرة إلى `buildDayModel` حتى لو كان اليوم `closed`! بالتالي **أي تعديل لاحق على اسم عامل أو اسم مجموعة يغيّر تقارير الأيام المغلقة السابقة بأثر رجعي**.

### ز) فجوات الأمان ضد فقدان البيانات، الحذف الناعم، والنسخ الاحتياطي
1. **عدم وجود حذف ناعم (`Soft Delete`) لسجلات الحضور والأعمال المتوقفة** (`High`): أي إزالة أو تعديل جماعي/يدوي قد يمحو بيانات دون `deletedAt` / `deletedBy` / `deleteReason` ودون زر استعادة أو لقطة استرجاع فورية.
2. **غياب فحص ثوابت اليوم على مستوى قاعدة البيانات (`checkDayInvariants`)** (`High`): `checkDayInvariants` الحالي (`src/core/report-model.ts:171-184`) يفحص توازن صفوف التقرير فقط، ولا يتحقق عند الحفظ/الإغلاق من:
   - تفرد `{date, workerId}` للسجلات غير المحذوفة.
   - صحة مراجع `workerId` و `groupId`.
   - حماية اليوم المغلق من أي تعديل صامت.
3. **تأكيد الحفظ الصريح وحماية الخروج (`Medium-High`)**: شاشة الحضور (`SmartPasteAndAttendanceViews.tsx`) لا تعرض شارة حالة الحفظ (`جارٍ الحفظ...` / `تم الحفظ ✓` / `لم يُحفظ بعد — إعادة المحاولة`) المرتبطة فعلياً باستجابة الخادم، ولا تنبه `beforeunload` عند وجود طابور أو حفظ معلق.
4. **النسخ الاحتياطي والاسترجاع (`High`)**:
   - `/api/backup/export` يرجع JSON فقط دون خيار ZIP أو تسجيل سجل النسخ الاحتياطي (`backupHistory`) أو جدولة نسخ يومي تلقائي.
   - `/api/backup/restore` (`server.ts:3113-3125`) ينفذ الاسترجاع فوراً بدون **معاينة التغييرات (`Preview Diff`)** وبدون **التأكيد بالكتابة (`Type-to-confirm`)** وبدون حفظ نسخة احتياطية آلية قبل الاسترجاع.
5. **غياب سياق التاريخ في المطابقة الذكية (`Medium`)**:
   - `server.ts:1370-1377` لا يمرر `lastSeen` (`آخر حضور: YYYY-MM-DD عند <المشرف>`) ولا تكرار الحضور ولا تنبيه «عائد بعد غياب» إلى `matchWorkersForEntries` رغم دعم `smart-paste.ts:45-46` لحقل `lastSeen`، كما لا يفلتر المعطلين/المؤرشفين افتراضياً مع خيار إظهارهم.
6. **غياب أداة فحص سلامة البيانات (`Medium`)**: لا يوجد `scripts/data-health-check.ts` ولا شاشة «سلامة البيانات» في لوحة الإدارة.

---

## 2. مصفوفة الإصلاح والملفات المستهدفة

| # | الخلل المكتشف | الخطورة | الحل المعتمد | الملفات |
|---|---|---|---|---|
| 1 | خلط عداد «العمال النشطين» في بطاقة اليوم الرئيسية وغياب حالة «لم يبدأ التفقد» ومقارنة الأمس الخافتة | High | فصل «الحاضرون اليوم» عن «العمال في القاعدة»، إضافة شارة «لم يبدأ التفقد» وزر بدء سريع، وعرض «أمس: X» خافت دون دمجه في الإجمالي | `TodayAndWorkersViews.tsx`, `server.ts` |
| 2 | تقارير الأيام المغلقة تقرأ الأسماء الحية للموظفين والمجموعات وتتأثر بتعديلها لاحقاً | Blocker | حفظ لقطات الأسماء (`workerSnapshotName`, `groupSnapshotName`, `engineerSnapshotName`) في السجل واليوم المغلق وقراءتها عند الإغلاق | `types.ts`, `report-model.ts`, `server.ts` |
| 3 | غياب «المهندس المسؤول» عن المجموعة والتجاوز اليومي المعزول ليوم واحد | High | إضافة `engineerName` إلى `WorkGroup` و `groupEngineerOverrides` إلى `DayLifecycle` وواجهة التعديل في `DistributionView` | `types.ts`, `server.ts`, `TodayAndWorkersViews.tsx`, `report-model.ts` |
| 4 | إظهار المجموعات الفارغة في التقرير اليومي غير مضبوط بإعداد واضح | Medium | إضافة `showEmptyGroupsInReport` (افتراضي `false`) إلى `SystemSettings` ودعمها في `buildDayModel` و`SettingsView` و`ReportsView` | `types.ts`, `report-model.ts`, `reports.ts`, `AdminManagementViews.tsx`, `EquipmentAndReportsViews.tsx` |
| 5 | عدم وجود `firstSeenDate` و `creationSource` للعامل أو عداد القاعدة الدائمة في دليل العمال | Medium | إضافة الحقلين في `Worker` وتعبئتهما عند الإنشاء من اللصق الذكي/اليدوي/الاستيراد وعرض إحصائيات القاعدة في `WorkersView` | `types.ts`, `server.ts`, `importer.ts`, `TodayAndWorkersViews.tsx` |
| 6 | غياب الحذف الناعم والاستعادة لسجلات اليوم وغياب فحص ثوابت اليوم على قاعدة البيانات | High | إضافة `deletedAt`/`deletedBy`/`deleteReason`، نقاط نهاية `soft-delete` و`restore`، ودالة `checkDatabaseDayInvariants` عند الحفظ والإغلاق | `types.ts`, `domain.ts`, `server.ts`, `SmartPasteAndAttendanceViews.tsx` |
| 7 | عدم عرض التاريخ الشخصي (`lastSeen`, عائد بعد غياب) وفلترة المعطلين في المطابقة الذكية | Medium | حساب `lastSeen` الفعلي وتكرار الحضور من `db.attendance` مع فلتر تضمين غير النشطين | `smart-paste.ts`, `server.ts`, `SmartPasteAndAttendanceViews.tsx`, `SmartPasteWizardModal.tsx` |
| 8 | غياب مؤشر الحفظ المؤكد من الخادم وحماية الخروج وإعادة المحاولة في الحضور | High | إضافة حالة الحفظ الصريحة (`saving`/`saved`/`error`) مع زر إعادة المحاولة وقفل `beforeunload` | `SmartPasteAndAttendanceViews.tsx`, `App.tsx` |
| 9 | غياب تصدير ZIP والنسخ التلقائي وسجل النسخ ومعاينة الاسترجاع (`Preview + Type-to-confirm`) | High | إضافة `/api/backup/export?format=zip`، جدول النسخ التلقائي، `/api/backup/restore/preview`، وحفظ نسخة وقائية قبل الاسترجاع | `store.ts`, `server.ts`, `AdminManagementViews.tsx` |
| 10 | غياب سكريبت وشاشة «سلامة البيانات» | Medium | إنشاء `data-health.ts` + `scripts/data-health-check.ts` + تبويب «سلامة البيانات» في الإدارة | `src/server/services/data-health.ts`, `scripts/data-health-check.ts`, `AdminManagementViews.tsx`, `App.tsx` |
