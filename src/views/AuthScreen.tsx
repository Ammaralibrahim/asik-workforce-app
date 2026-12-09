import React, { useState } from 'react';
import { Lock, ShieldCheck, User } from 'lucide-react';
import { apiRequest, ClientApiError, setAuthToken } from '../client/api.ts';
import { Button, Input } from '../components/ui/index.ts';
import type { PermissionKey, RoleName } from '../server/types.ts';

export interface AuthSession {
  user: { id: string; username: string; displayName: string; role: RoleName };
  permissions: PermissionKey[];
}

interface Props {
  needsSetup: boolean;
  companyName: string;
  projectName: string;
  onAuthenticated: (session: AuthSession) => void;
}

export const AuthScreen: React.FC<Props> = ({
  needsSetup,
  companyName,
  projectName,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? 'مدير النظام' : '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const body = needsSetup ? { username, displayName, password } : { username, password };
      const data = await apiRequest<{
        token: string;
        user: AuthSession['user'];
        permissions: PermissionKey[];
      }>(endpoint, { method: 'POST', body });
      setAuthToken(data.token);
      onAuthenticated({
        user: data.user,
        permissions: data.permissions,
      });
    } catch (err) {
      if (err instanceof ClientApiError) {
        setErrorMsg(`${err.payload.message} — ${err.payload.cause}`);
      } else {
        setErrorMsg('تعذر الاتصال بالخادم، أعد المحاولة');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}
      className="min-h-dvh flex items-center justify-center p-4"
    >
      <div
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--line)',
        }}
        className="bento-card w-full max-w-md border p-6 sm:p-7"
      >
        <div
          style={{ borderColor: 'var(--line)' }}
          className="pb-5 border-b"
        >
          <div className="flex items-center gap-2.5 mb-3">
            <span
              style={{ backgroundColor: 'var(--accent-solid)', color: 'var(--accent-solid-fg)' }}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            >
              <ShieldCheck className="w-4 h-4" />
            </span>
            <span className="text-[length:var(--text-caption)] font-medium text-[color:var(--text-2)]">
              <bdi>{companyName}</bdi>
            </span>
          </div>
          <h1 className="text-[length:var(--text-title1)] font-semibold text-[color:var(--text)]">
            {needsSetup ? 'إعداد حساب المدير الأول' : 'تسجيل الدخول — ASIK Workforce'}
          </h1>
          <p className="mt-1 text-[length:var(--text-footnote)] text-[color:var(--text-3)]">
            {projectName}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <Input
            label="اسم المستخدم"
            type="text"
            required
            dir="ltr"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            leadingIcon={<User className="w-4 h-4" />}
            placeholder="admin"
          />

          {needsSetup && (
            <Input
              label="الاسم الكامل"
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="مدير المشروع"
            />
          )}

          <Input
            label="كلمة المرور"
            type="password"
            required
            minLength={6}
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            leadingIcon={<Lock className="w-4 h-4" />}
            placeholder="••••••"
          />

          {errorMsg && (
            <div
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--line)',
              }}
              className="squircle-md border p-3 text-[length:var(--text-footnote)] text-[color:var(--danger)]"
            >
              {errorMsg}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={loading}
            className="w-full"
          >
            {loading ? 'جاري التحقق...' : needsSetup ? 'إنشاء حساب المدير والدخول' : 'دخول إلى النظام'}
          </Button>
        </form>

        {needsSetup && (
          <p className="mt-4 text-[length:var(--text-caption)] text-[color:var(--text-3)] leading-relaxed">
            سيتم حفظ كلمة المرور مشفرة على الخادم وتفعيل سجل التدقيق المتسلسل تلقائياً. يمكنك لاحقاً إضافة حسابات للمدققين ومشرفي الموقع والمشاهدين من الإعدادات.
          </p>
        )}
      </div>
    </div>
  );
};
