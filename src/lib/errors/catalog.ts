export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'DAY_LOCKED'
  | 'INTEGRITY_CHECK_FAILED'
  | 'DUPLICATE_PASTE'
  | 'DUPLICATE_IMPORT'
  | 'INTERNAL_ERROR';

export interface ApiErrorPayload {
  code: ErrorCode;
  message: string;
  cause: string;
  actions: string[];
  requestId: string;
}

export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiErrorPayload };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly causeText: string;
  readonly actions: string[];

  constructor(
    code: ErrorCode,
    message: string,
    causeText: string,
    actions: string[] = [],
    httpStatus = 400
  ) {
    super(message);
    this.code = code;
    this.causeText = causeText;
    this.actions = actions;
    this.httpStatus = httpStatus;
  }
}

export const ERROR_CATALOG: Record<
  ErrorCode,
  { message: string; cause: string; actions: string[]; status: number }
> = {
  UNAUTHORIZED: {
    message: 'الجلسة غير صالحة أو منتهية الصلاحية',
    cause: 'لم يتم إرسال رمز تحقق صالح أو انتهت مدة الجلسة',
    actions: ['سجّل الدخول مجدداً'],
    status: 401,
  },
  FORBIDDEN: {
    message: 'لا تملك الصلاحية لتنفيذ هذا الإجراء',
    cause: 'دور المستخدم الحالي لا يسمح بالوصول إلى هذه العملية أو المورد التشغيلي',
    actions: ['تواصل مع مدير النظام لتعديل الصلاحيات'],
    status: 403,
  },
  VALIDATION_ERROR: {
    message: 'البيانات المدخلة غير مكتملة أو غير صالحة',
    cause: 'أحد الحقول المطلوبة مفقود أو بصيغة غير صحيحة',
    actions: ['راجع الحقول المحددة وأعد المحاولة'],
    status: 400,
  },
  NOT_FOUND: {
    message: 'العنصر المطلوب غير موجود',
    cause: 'قد يكون السجل محذوفاً أو المعرّف غير صحيح',
    actions: ['حدّث الصفحة وتأكد من الاختيار'],
    status: 404,
  },
  CONFLICT: {
    message: 'يوجد تعارض مع بيانات مسجلة مسبقاً',
    cause: 'الاسم أو الرقم الوظيفي أو السجل مسجل مسبقاً',
    actions: ['تحقق من السجل الحالي أو استخدم خيار التحديث'],
    status: 409,
  },
  RATE_LIMITED: {
    message: 'تم تعليق تسجيل الدخول مؤقتاً لكثرة المحاولات الخاطئة',
    cause: 'تجاوز عدد محاولات الدخول المسموح بها',
    actions: ['انتظر 5 دقائق ثم أعد المحاولة'],
    status: 429,
  },
  DAY_LOCKED: {
    message: 'هذا اليوم مقفل ومعتمد ولا يمكن تعديله مباشرة',
    cause: 'تم إغلاق اليوم وإصدار لقطة اعتماد له',
    actions: ['استخدم خيار "إعادة فتح اليوم" مع ذكر السبب'],
    status: 409,
  },
  INTEGRITY_CHECK_FAILED: {
    message: 'فشلت فحوصات التحقق التشغيلي قبل الاعتماد',
    cause: 'توجد سجلات غير مكتملة أو عدم تطابق في المجاميع التشغيلية',
    actions: ['عالج جميع التنبيهات في قائمة الاستثناءات أولاً'],
    status: 422,
  },
  DUPLICATE_PASTE: {
    message: 'تم لصق نفس النص مسبقاً لهذا اليوم',
    cause: 'بصمة النص مطابقة لعملية لصق سابقة',
    actions: ['تأكد أنك لم تكرر الرسالة أو فعّل تجاوز الحماية مع السبب'],
    status: 409,
  },
  DUPLICATE_IMPORT: {
    message: 'تم استيراد هذا الملف مسبقاً',
    cause: 'بصمة الملف (SHA-256) مسجلة في سجل الاستيراد',
    actions: ['تحقق من سجل الاستيرادات السابقة'],
    status: 409,
  },
  INTERNAL_ERROR: {
    message: 'حدث خطأ غير متوقع في الخادم',
    cause: 'تعذر إتمام العملية برمجياً',
    actions: ['أعد المحاولة أو انسخ تفاصيل المشكلة من قسم التدقيق'],
    status: 500,
  },
};
