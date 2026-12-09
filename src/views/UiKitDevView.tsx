import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Check,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
} from 'lucide-react';
import {
  ACCENT_OPTIONS,
  UiPreferences,
} from '../client/ui-prefs.ts';
import {
  AreaChart,
  BentoCard,
  Button,
  Chip,
  Combobox,
  DataTable,
  DonutProgress,
  DropdownOption,
  EmptyState,
  GroupedRow,
  GroupedSection,
  Heatmap,
  HeroStat,
  IconButton,
  Input,
  ListRow,
  MenuButton,
  MiniBars,
  MultiSelect,
  SegmentedControl,
  Select,
  SheetOrDialog,
  SkeletonBlock,
} from '../components/ui/index.ts';

const SAMPLE_WORKERS: DropdownOption[] = [
  { value: 'w1', label: 'أحمد العلي', subtitle: 'حداد · مجموعة أبو خليل', favorite: true },
  { value: 'w2', label: 'خالد الديب', subtitle: 'نجار · مجموعة الصالة 2' },
  { value: 'w3', label: 'مصطفى الحموي', subtitle: 'كهربائي · ورشة التمديدات' },
  { value: 'w4', label: 'عبد الله الشامي', subtitle: 'كهربائي · ورشة التمديدات' },
  { value: 'w5', label: 'يوسف الحسن', subtitle: 'سائق آلية · الجرافات' },
];

export const UiKitDevView: React.FC<{
  prefs: UiPreferences;
  onUpdatePrefs: (patch: Partial<UiPreferences>) => void;
  onExit?: () => void;
}> = ({ prefs, onUpdatePrefs, onExit }) => {
  const [selectVal, setSelectVal] = useState('normal');
  const [comboVal, setComboVal] = useState('w1');
  const [bigComboVal, setBigComboVal] = useState('');
  const [multiVals, setMultiVals] = useState<string[]>(['w1', 'w2']);
  const [segVal, setSegVal] = useState<'all' | 'active' | 'disabled'>('all');
  const [filterChip, setFilterChip] = useState<'all' | 'present' | 'waiting'>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [inputVal, setInputVal] = useState('480');

  const largeOptions = useMemo<DropdownOption[]>(
    () =>
      Array.from({ length: 5000 }, (_, i) => ({
        value: `emp-${i + 1}`,
        label: `عامل ميداني رقم ${i + 1}`,
        subtitle: `مجموعة ${(i % 12) + 1} · بطاقة T2-${1000 + i}`,
      })),
    []
  );

  return (
    <div className="max-w-[1200px] mx-auto px-3 sm:px-4 lg:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[length:var(--text-title1)] font-semibold text-[color:var(--text)]">
            دليل مكوّنات الواجهة (Bento UI Kit)
          </h1>
          <p className="text-[length:var(--text-footnote)] text-[color:var(--text-3)]">
            عرض تفاعلي لجميع المكوّنات والألوان والكثافات باللغة العربية RTL
          </p>
        </div>
        {onExit && (
          <Button variant="secondary" onClick={onExit}>
            العودة للنظام
          </Button>
        )}
      </div>

      {/* Interactive Theme, Accent, Contrast & Density Controls */}
      <GroupedSection title="إعدادات المظهر الحية">
        <div className="p-3.5 grid grid-cols-1 md:grid-cols-4 gap-3">
          <Select
            label="السمة"
            value={prefs.theme}
            onChange={(v) => onUpdatePrefs({ theme: v as UiPreferences['theme'] })}
            options={[
              { value: 'system', label: 'تلقائي حسب النظام' },
              { value: 'light', label: 'فاتح' },
              { value: 'dark', label: 'داكن عميق' },
            ]}
          />
          <Select
            label="اللون المميز (Accent)"
            value={prefs.accent}
            onChange={(v) => onUpdatePrefs({ accent: v as UiPreferences['accent'] })}
            options={ACCENT_OPTIONS.map((a) => ({ value: a.id, label: a.label }))}
          />
          <Select
            label="الكثافة"
            value={prefs.density}
            onChange={(v) => onUpdatePrefs({ density: v as UiPreferences['density'] })}
            options={[
              { value: 'compact', label: 'مضغوط (40px)' },
              { value: 'comfortable', label: 'مريح (48px)' },
            ]}
          />
          <div className="flex items-end">
            <Button
              variant={prefs.highContrast ? 'primary' : 'secondary'}
              className="w-full"
              onClick={() => onUpdatePrefs({ highContrast: !prefs.highContrast })}
            >
              {prefs.highContrast ? 'التباين العالي: مفعّل' : 'تفعيل التباين العالي'}
            </Button>
          </div>
        </div>
      </GroupedSection>

      {/* Bento Cards, HeroStat & SVG Charts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <BentoCard
          size="lg"
          glow
          title="مؤشر البطل (HeroStat)"
          subtitle="رقم رئيسي بارز مع جزء باهت وشارة اتجاه"
          action={<Chip tone="success" dot>مباشر</Chip>}
        >
          <div className="flex items-center justify-between gap-3">
            <HeroStat
              value="42"
              dimSuffix="/ 48 نشط"
              trend={{ text: '+12%', positive: true, highlight: true }}
              caption="توزيع العمال الميدانيين"
            />
            <DonutProgress percent={88} label="نسبة التغطية" size={68} />
          </div>
        </BentoCard>

        <BentoCard title="الأعمدة المصغرة (MiniBars)" icon={<BarChart3 className="w-4 h-4" />}>
          <MiniBars
            data={[
              { id: 'g1', label: 'أبو خليل', value: 14, deltaText: '33%', tone: 'accent' },
              { id: 'g2', label: 'الصالة 2', value: 11, deltaText: '26%', tone: 'neutral' },
              { id: 'g3', label: 'اللحام', value: 9, deltaText: '21%', tone: 'neutral' },
              { id: 'g4', label: 'انتظار', value: 4, deltaText: '10%', tone: 'highlight' },
            ]}
            averageValue={9.5}
            ariaLabel="مثال توزيع المجموعات"
            unit="عامل"
            height={120}
          />
        </BentoCard>

        <BentoCard title="منحنى المساحة (AreaChart)" icon={<Activity className="w-4 h-4" />}>
          <AreaChart
            data={[
              { label: '05-06', primary: 32, secondary: 44 },
              { label: '05-07', primary: 38, secondary: 44 },
              { label: '05-08', primary: 36, secondary: 44 },
              { label: '05-09', primary: 42, secondary: 44 },
            ]}
            ariaLabel="مثال منحنى الحضور"
            primaryLabel="الحاضرون"
            secondaryLabel="النشطون"
            unit="عامل"
            height={120}
          />
        </BentoCard>
      </div>

      {/* Heatmap & ListRow */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <BentoCard title="خريطة الكثافة (Heatmap)">
          <Heatmap
            rows={['الحضور', 'التنبيهات']}
            cols={['السبت', 'الأحد', 'الإثنين', 'الثلاثاء']}
            cells={[
              { rowLabel: 'الحضور', colLabel: 'السبت', value: 38 },
              { rowLabel: 'الحضور', colLabel: 'الأحد', value: 42 },
              { rowLabel: 'الحضور', colLabel: 'الإثنين', value: 40 },
              { rowLabel: 'الحضور', colLabel: 'الثلاثاء', value: 44 },
              { rowLabel: 'التنبيهات', colLabel: 'السبت', value: 2 },
              { rowLabel: 'التنبيهات', colLabel: 'الأحد', value: 1 },
              { rowLabel: 'التنبيهات', colLabel: 'الإثنين', value: 0 },
              { rowLabel: 'التنبيهات', colLabel: 'الثلاثاء', value: 3 },
            ]}
            ariaLabel="مثال خريطة الكثافة"
          />
        </BentoCard>

        <BentoCard title="صفوف العمليات الحديثة (ListRow)">
          <div className="divide-y divide-[color:var(--line)]">
            <ListRow
              avatarText="أع"
              title="أحمد محمود العلي"
              subtitle="حداد · مجموعة أبو خليل"
              chip={{ label: 'موزع', tone: 'success', dot: true }}
              amount="8 س"
              amountTone="positive"
              onMenuClick={() => {}}
            />
            <ListRow
              avatarText="خد"
              title="خالد حسن الديب"
              subtitle="نجار · بانتظار التوزيع"
              chip={{ label: 'انتظار', tone: 'warning', dot: true }}
              amount="08:00"
              onMenuClick={() => {}}
            />
          </div>
        </BentoCard>
      </div>

      {/* Tool Differentiation Ladder (§3) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <GroupedSection title="سُلّم التمييز بين الأدوات (Buttons & Circles)">
          <div className="p-3.5 flex flex-wrap items-center gap-2.5">
            <Button variant="primary">
              <Check className="w-4 h-4" /> زر أساسي واحد
            </Button>
            <Button variant="secondary">إجراء ثانوي</Button>
            <Button variant="ghost">شفاف</Button>
            <Button variant="destructive">حذف مقيّد</Button>
            <IconButton aria-label="إشعارات">
              <Bell className="w-4 h-4" />
            </IconButton>
            <MenuButton aria-label="قائمة السطر" />
          </div>
        </GroupedSection>

        <GroupedSection title="شارات الحالة (بلا حدود) vs شرائح الفلتر (تفاعلية)">
          <div className="p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone="neutral" dot>مسودة</Chip>
              <Chip tone="accent" icon={<Sparkles className="w-3 h-3" />}>لصق ذكي</Chip>
              <Chip tone="highlight">هدف محقق</Chip>
              <Chip tone="success" dot>مغلق ومعتمد</Chip>
              <Chip tone="warning" dot>بانتظار المطابقة</Chip>
              <Chip tone="danger" dot>بطاقة منتهية</Chip>
              <Chip tone="info" dot>معاد فتحه</Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Chip onClick={() => setFilterChip('all')} selected={filterChip === 'all'}>
                فلتر: الكل
              </Chip>
              <Chip onClick={() => setFilterChip('present')} selected={filterChip === 'present'}>
                فلتر: الحضور
              </Chip>
              <Chip onClick={() => setFilterChip('waiting')} selected={filterChip === 'waiting'}>
                فلتر: الانتظار
              </Chip>
            </div>
          </div>
        </GroupedSection>
      </div>

      {/* Dropdowns: Select, Combobox, Virtualized 5000, MultiSelect, Disabled & Error */}
      <GroupedSection title="القوائم المنسدلة (Select / Combobox / MultiSelect)">
        <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Select
            label="قائمة قصيرة (Select)"
            value={selectVal}
            onChange={setSelectVal}
            allowClear
            options={[
              { value: 'normal', label: 'يوم عمل عادي', group: 'أنواع الأيام' },
              { value: 'friday', label: 'يوم جمعة', group: 'أنواع الأيام' },
              { value: 'holiday', label: 'عطلة رسمية', group: 'استثنائي' },
              { value: 'ramadan', label: 'دوام رمضان', group: 'استثنائي' },
            ]}
          />

          <Combobox
            label="قائمة بحث عربية (Combobox)"
            value={comboVal}
            onChange={setComboVal}
            options={SAMPLE_WORKERS}
            recentKey="uikit_workers"
            onCreateOption={(name) => {
              setComboVal(name);
            }}
          />

          <Combobox
            label="قائمة افتراضية 5,000 عنصر"
            value={bigComboVal}
            onChange={setBigComboVal}
            options={largeOptions}
            placeholder="ابحث ضمن 5000 سجل..."
          />

          <MultiSelect
            label="تحديد متعدد (MultiSelect)"
            values={multiVals}
            onChange={setMultiVals}
            options={SAMPLE_WORKERS}
          />

          <Select
            label="حالة خطأ ومطلوب"
            required
            value=""
            onChange={() => {}}
            error="يرجى اختيار المشرف المسؤول قبل الاعتماد"
            options={SAMPLE_WORKERS}
          />

          <Select
            label="حالة معطّلة"
            disabled
            disabledReason="اليوم مغلق ولا يمكن تعديل النوع"
            value="normal"
            onChange={() => {}}
            options={[{ value: 'normal', label: 'يوم عمل عادي' }]}
          />
        </div>
      </GroupedSection>

      {/* Inputs, Segmented Control & Sheet Modal */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <GroupedSection title="الحقول والتحكم المقسّم">
          <div className="p-3.5 space-y-3">
            <Input
              label="الحد القياسي اليومي"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              dir="ltr"
              suffix="دقيقة"
              helperText="يحفظ بالدقائق الصحيحة لإدارة الوردية"
            />
            <Input
              label="بحث سريع"
              leadingIcon={<Search className="w-4 h-4" />}
              placeholder="ابحث بالاسم أو الرقم..."
            />
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <SegmentedControl
                value={segVal}
                onChange={setSegVal}
                options={[
                  { id: 'all', label: 'الكل', badge: 24 },
                  { id: 'active', label: 'النشطون', badge: 21 },
                  { id: 'disabled', label: 'المعطلون', badge: 3 },
                ]}
              />
              <Button variant="secondary" onClick={() => setSheetOpen(true)}>
                <Plus className="w-4 h-4" /> فتح نافذة / ورقة
              </Button>
            </div>
          </div>
        </GroupedSection>

        <GroupedSection title="القائمة المجمّعة (iOS Grouped List)">
          <GroupedRow
            icon={<Users className="w-4 h-4" />}
            title="قائمة العمال الموزعين"
            subtitle="الصالة الثانية — مطار دمشق الدولي"
            value="42 عامل"
            chevron
            onClick={() => {}}
          />
          <GroupedRow
            icon={<Truck className="w-4 h-4" />}
            title="سجلات الآليات اليومية"
            subtitle="حفارات ورافعات"
            value={<Chip tone="success">مكتمل</Chip>}
            chevron
            onClick={() => {}}
          />
          <GroupedRow
            icon={<ShieldCheck className="w-4 h-4" />}
            title="سلامة سلسلة التدقيق SHA-256"
            subtitle="تم التحقق تلقائياً"
            value={<Chip tone="info">سليم</Chip>}
          />
        </GroupedSection>
      </div>

      {/* Table + Skeleton + Empty */}
      <GroupedSection title="الجدول المتجاوب (يتحول لبطاقات على الجوال)">
        <div className="p-3.5">
          <DataTable
            rows={[
              { id: '1', name: 'أحمد العلي', code: 'W-101', hours: '8 س', status: 'حاضر' },
              { id: '2', name: 'خالد الديب', code: 'W-102', hours: '9 س 30 د', status: 'متأخر' },
            ]}
            rowKey={(r) => r.id}
            enableColumnToggle
            columns={[
              { key: 'code', header: 'الرقم', render: (r) => <bdi className="font-mono">{r.code}</bdi>, sortable: true, sortValue: (r) => r.code },
              { key: 'name', header: 'الاسم', render: (r) => r.name, sortable: true, sortValue: (r) => r.name },
              { key: 'hours', header: 'الصافي', align: 'end', render: (r) => r.hours },
              {
                key: 'status',
                header: 'الحالة',
                render: (r) => (
                  <Chip tone={r.status === 'حاضر' ? 'success' : 'warning'} dot>
                    {r.status}
                  </Chip>
                ),
              },
            ]}
            renderMobileCard={(r) => (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[color:var(--text)]">{r.name}</p>
                  <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] font-mono">
                    <bdi>{r.code}</bdi> · {r.hours}
                  </p>
                </div>
                <Chip tone={r.status === 'حاضر' ? 'success' : 'warning'} dot>
                  {r.status}
                </Chip>
              </div>
            )}
          />
        </div>
      </GroupedSection>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SkeletonBlock className="h-32 w-full" />
        <EmptyState
          title="لا توجد سجلات في هذه الفترة"
          subtitle="ابدأ بإضافة عامل أو لصق رسالة التفقد الصباحي"
          action={<Button variant="primary">إضافة أول سجل</Button>}
        />
      </div>

      <SheetOrDialog
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="مثال نافذة متجاوبة"
        description="تظهر كـ Dialog متمركز على سطح المكتب وBottom Sheet على الجوال"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSheetOpen(false)}>
              إغلاق
            </Button>
            <Button variant="primary" onClick={() => setSheetOpen(false)}>
              حفظ
            </Button>
          </>
        }
      >
        <p className="text-[length:var(--text-body)] text-[color:var(--text-2)]">
          تدعم النافذة التمرير الداخلي وحبس التركيز وإغلاق Esc والسحب على الجوال.
        </p>
      </SheetOrDialog>
    </div>
  );
};
