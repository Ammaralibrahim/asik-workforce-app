import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { AppError } from '../lib/errors/catalog.ts';
import { DatabaseState, PermissionKey, RoleName, UserAccount } from './types.ts';

// Ephemeral fallback key if SESSION_SECRET env var is unset
const EPHEMERAL_SECRET = crypto.randomBytes(32);
const ACTIVE_ROLES = new Set<RoleName>(['admin', 'site_entry', 'viewer', 'auditor']);

export function coerceOperationalRole(role: string | undefined): RoleName {
  if (role && ACTIVE_ROLES.has(role as RoleName)) {
    return role as RoleName;
  }
  return 'viewer';
}

function getJwtKey(): Uint8Array {
  const envSecret = process.env.SESSION_SECRET;
  if (envSecret && envSecret.length >= 16) {
    return new TextEncoder().encode(envSecret);
  }
  return EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// In-memory login rate limiter (5 attempts -> 5 minute lockout)
const loginAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function checkLoginRateLimit(key: string): void {
  const entry = loginAttempts.get(key);
  if (!entry) return;
  if (Date.now() < entry.lockedUntil) {
    throw new AppError(
      'RATE_LIMITED',
      'تم تعليق تسجيل الدخول مؤقتاً لكثرة المحاولات الخاطئة',
      'تجاوز الحد المسموح (5 محاولات خاطئة)',
      ['انتظر 5 دقائق ثم أعد المحاولة'],
      429
    );
  }
  if (Date.now() >= entry.lockedUntil && entry.lockedUntil > 0) {
    loginAttempts.delete(key);
  }
}

export function recordLoginFailure(key: string): void {
  const curr = loginAttempts.get(key) ?? { count: 0, lockedUntil: 0 };
  const nextCount = curr.count + 1;
  loginAttempts.set(key, {
    count: nextCount,
    lockedUntil: nextCount >= 5 ? Date.now() + 5 * 60 * 1000 : 0,
  });
}

export function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

export interface SessionPayload {
  userId: string;
  username: string;
  displayName: string;
  role: RoleName;
  jti: string;
}

export async function signSessionToken(user: UserAccount): Promise<string> {
  const jti = crypto.randomUUID();
  const safeRole = coerceOperationalRole(user.role);
  return new SignJWT({
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    role: safeRole,
    jti,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(getJwtKey());
}

export async function verifySessionToken(token: string, db: DatabaseState): Promise<SessionPayload> {
  try {
    const { payload } = await jwtVerify(token, getJwtKey());
    const jti = String(payload.jti ?? '');
    if (db.revokedTokens.includes(jti)) {
      throw new AppError('UNAUTHORIZED', 'انتهت صلاحية الجلسة', 'تم تسجيل الخروج من هذه الجلسة', ['سجل الدخول مجدداً'], 401);
    }
    const userId = String(payload.userId ?? '');
    const user = db.users.find((u) => u.id === userId && u.active);
    if (!user) {
      throw new AppError('UNAUTHORIZED', 'المستخدم غير نشط أو غير موجود', 'الحساب معطل', ['تواصل مع مدير النظام'], 401);
    }
    return {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: coerceOperationalRole(user.role),
      jti,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('UNAUTHORIZED', 'الجلسة غير صالحة أو منتهية', 'رمز التحقق غير مقبول', ['سجل الدخول مجدداً'], 401);
  }
}

export function hasPermission(db: DatabaseState, role: RoleName, perm: PermissionKey): boolean {
  const safeRole = coerceOperationalRole(role);
  const perms = db.settings.rolePermissions[safeRole] ?? [];
  return perms.includes(perm);
}

export function requirePermission(db: DatabaseState, role: RoleName, perm: PermissionKey): void {
  if (!hasPermission(db, role, perm)) {
    throw new AppError(
      'FORBIDDEN',
      'لا تملك صلاحية تنفيذ هذه العملية',
      `الدور (${role}) لا يملك صلاحية ${perm}`,
      ['اطلب الصلاحية من مدير النظام'],
      403
    );
  }
}
