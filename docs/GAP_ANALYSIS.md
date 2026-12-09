# تحليل الفجوات وحالة النطاق التشغيلي — ASIK Workforce

تمت مراجعة النظام بعد حصر النطاق في الوظائف التشغيلية اليومية وإزالة كامل البنية المالية:

| # | المجال | الوضع التشغيلي الحالي | الملفات المعنية |
|---|---|---|---|
| 1 | التفقد الصباحي واللصق الذكي | مطابقة الأسماء العربية (IDF + Jaro-Winkler + معايرة الثقة) + معالج 4 خطوات متعدد المشرفين + حفظ المسودة. | `src/core/smart-paste.ts`, `src/components/SmartPasteWizardModal.tsx`, `src/views/SmartPasteAndAttendanceViews.tsx` |
| 2 | التوزيع اليومي ودورة الحياة | توزيع العمال، الأعمال الملغاة، معالج تعطيل المشرفين دون المساس بالأيام المغلقة، الدمج، ومنع الحذف الصلب. | `src/server/services/lifecycle.ts`, `src/views/TodayAndWorkersViews.tsx` |
| 3 | الحضور المرن والنطاقات | الدخول/الخروج السريع، استراحات متعددة مع `countedAsWork`، ساعات مباشرة، وتجاوزات مبررة تشغيلياً. | `src/core/attendance-calc.ts`, `src/components/RangeModal.tsx`, `src/views/SmartPasteAndAttendanceViews.tsx` |
| 4 | إدارة الآليات والمقاولين | تسجيل تشغيل الآليات والانتظار والأعطال والاستراحات وحساب صافي دقائق التشغيل دون تسعير أو خصومات. | `src/core/equipment-calc.ts`, `src/views/EquipmentAndReportsViews.tsx` |
| 5 | ملخص الحضور والساعات والتقارير | منشئ «ملخص الحضور والساعات» لـ 6 نطاقات (عامل/مجموعة/مقاول/آلية/منطقة/مشروع) + تصدير Excel محقق + طباعة PDF. | `src/core/hours-summary.ts`, `src/server/services/reports.ts`, `src/views/EquipmentAndReportsViews.tsx` |
| 6 | الملاحة والتوافق مع المسارات القديمة | 4 مجموعات سطح مكتب (العمليات اليومية/الموارد/التقارير/الإدارة)، 5 تبويبات جوال، وشاشة 404 للمسارات المالية الملغاة. | `src/App.tsx`, `server.ts`, `docs/DEFERRED_FINANCE.md` |
| 7 | حفظ قواعد البيانات القديمة والعمل دون اتصال | قراءة ملفات JSON القديمة بسلاسة دون إتلاف القرص مع حجب الحقول المالية عن الواجهة، وطابور IndexedDB الميداني. | `src/server/store.ts`, `src/server/auth.ts`, `src/client/offline-queue.ts` |
