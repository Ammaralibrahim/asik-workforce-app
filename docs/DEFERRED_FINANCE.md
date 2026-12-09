# الوحدات المالية المؤجلة — سجل الترحيل والاسترجاع (DEFERRED FINANCE)

تم تقليص نطاق المنتج **ASIK Workforce** ليقتصر في المرحلة الحالية على **الجانب التشغيلي فقط** (التفقد الصباحي، التوزيع، المطابقة، الحضور، الآليات، الأعمال الملغاة، ملخص الحضور والساعات، إغلاق اليوم، الاستيراد، وسجل التدقيق).

## 1. جرد العناصر الملغاة أو المعطلة
1. **وحدات النواة النقية (`src/core/`) المحذوفة:**
   - `src/core/money.ts` (`money`, `addMoney`, `subMoney`, `mulMoney`, `formatMoney`, `numberToArabicWords`)
   - `src/core/payroll-calc.ts` (`calculateDayPay`, `calculatePeriod`, `PayPolicyRef`, مضاعف الجمعة ×2، الإضافي المالي، تقريب الرواتب)
   - `src/core/statement-calc.ts` (`buildStatementData`, الأرصدة المتراكمة، الدفعات والعكوسات، كشوف الحسابات المالية)
   - الحقول المالية التي أُزيلت من الوحدات المتبقية: `BreakItem.paid` استُبدلت بـ `BreakItem.countedAsWork`، وحقل التجاوز `'rate'` في `attendance-calc.ts`، وتسعير الساعات وحدود الفوترة والوقود (`rate`, `minBillableMinutes`, `amount`, `fuelDeduction`, `netPayable`) من `equipment-calc.ts`.
2. **خدمات الخادم ونقاط النهاية (`src/server/` و`server.ts`):**
   - `src/server/services/statements.ts` (كشوف الحسابات التسعة `draft/issued/superseded`, المدفوعات وعكوساتها، حزم ZIP، قوالب التصدير المحاسبي CSV).
   - المسارات الملغاة من `server.ts` (تُعيد 404 JSON): `/api/rates`, `/api/pay-policies`, `/api/adjustments`, `/api/pay-periods`, `/api/payroll-runs/*`, `/api/equipment-rates`, `/api/contractors/:id/statement`, `/api/statements/*`, `/api/statement-presets`, `/api/payments/*`, `/api/accounting-export`.
   - الأدوار والصلاحيات والأخطاء الملغاة: دور `'payroll'` (يُحوّل بأمان إلى `'viewer'` عند قراءة قاعدة قديمة)، صلاحيات `rates.*`, `payroll.*`, `statements.*`, `payments.*`، رموز الأخطاء `PERIOD_LOCKED`, `MAKER_CHECKER_BLOCK`، وإعداد `makerCheckerEnabled` والعملات.
3. **شاشات الواجهة والمسارات (`src/views/` و`src/App.tsx`):**
   - `src/views/PayrollAndRatesViews.tsx` و`src/views/StatementsView.tsx` (محذوفة).
   - التبويبات المالية (`payroll`, `rates`, `statements`) والبطاقات المرتبطة بكشوف المقاولين وأكواد التكلفة ومبالغ الوقود.
   - أي زيارة لمسار مالي سابق (`/payroll`, `/statements`, `/rates`, `/payments`, `/accounts`, `/finance`, `/cost-codes`, `/advances`) تعرض شاشة 404 عربية نظيفة مع زر «العودة إلى لوحة اليوم».

## 2. سياسة حفظ البيانات التاريخية القديمة (Legacy Data Preservation)
- **لا تُحذف ملفات قاعدة البيانات أو النسخ الاحتياطية على القرص** عند التشغيل.
- تبقى الحقول القديمة في ملف JSON على القرص كما هي (`rateVersions`, `payPeriods`, `payrollRuns`, `payments`, `statements`, `equipmentRates`, `adjustments`, `payPolicies`, `costCodeId`, `fuelSuppliedAmount`, استراحة `paid`, دور `payroll`)، وتتولى دالة `migrateDatabaseShape()` في `src/server/store.ts` و`coerceOperationalRole()` في `src/server/auth.ts` تحميل القاعدة القديمة بسلاسة دون أخطاء، بينما تقوم نقاط `/api/bootstrap` وواجهات API بتجريد هذه الحقول وعدم إرسالها للمتصفح وعدم اشتراطها عند أي حفظ جديد.

## 3. دليل الاسترجاع التدريجي مستقبلاً
لإعادة تفعيل الوحدة المالية مستقبلاً دون فقدان بيانات التشغيل:
1. استعادة `src/core/money.ts` و`payroll-calc.ts` و`statement-calc.ts` من سجل Git مع الحفاظ على `Decimal.js` والوحدات الصغرى الصحيحة.
2. إعادة تعريف كيانات الأجور والتسويات والدفعات والكشوفات في `src/server/types.ts` دون تعديل الحقول التشغيلية.
3. إعادة تفعيل خدمة `statements.ts` ومسارات API الخاصة بالرواتب والكشوفات في `server.ts` وتوسيع `RoleName` بإضافة `'payroll'`.
4. ربط شاشات الواجهة المالية بمكونات Bento UI وإضافة تبويب «الحسابات» ضمن التنقل الرئيسي.
