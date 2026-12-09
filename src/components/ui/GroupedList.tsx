import React from 'react';
import { ChevronLeft } from 'lucide-react';

export const GroupedSection: React.FC<{
  title?: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, icon, action, children, className = '' }) => {
  return (
    <section
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: 'var(--line)',
      }}
      className={`bento-card border overflow-hidden ${className}`}
    >
      {(title || action) && (
        <div
          style={{ borderColor: 'var(--line)' }}
          className="px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && (
              <span
                style={{ backgroundColor: 'var(--surface-2)', color: 'var(--text-2)', borderColor: 'var(--line)' }}
                className="w-8 h-8 rounded-full border flex items-center justify-center shrink-0"
              >
                {icon}
              </span>
            )}
            <div className="min-w-0">
              {title && (
                <h3 className="text-[15px] font-semibold text-[color:var(--text)] truncate">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="divide-y divide-[color:var(--line)]">{children}</div>
    </section>
  );
};

export const GroupedRow: React.FC<{
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  className?: string;
}> = ({ icon, title, subtitle, value, chevron = false, onClick, className = '' }) => {
  const interactive = Boolean(onClick);
  const Comp = interactive ? 'button' : 'div';
  return (
    <Comp
      {...(interactive ? { type: 'button' as const, onClick } : {})}
      className={`w-full text-start px-4 sm:px-5 py-3 min-h-[var(--row-h)] flex items-center justify-between gap-3 ${
        interactive
          ? 'hover:bg-[color:var(--surface-hover)] transition-colors duration-[var(--dur-fast)] cursor-pointer'
          : ''
      } ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {icon && (
          <span
            style={{ backgroundColor: 'var(--surface-2)', color: 'var(--text-2)', borderColor: 'var(--line)' }}
            className="w-8 h-8 rounded-full border shrink-0 flex items-center justify-center"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[length:var(--text-body)] font-medium text-[color:var(--text)] truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
              {subtitle}
            </div>
          )}
        </div>
      </div>

      {(value || chevron) && (
        <div className="flex items-center gap-2 shrink-0 text-[length:var(--text-footnote)] text-[color:var(--text-2)] tabular-nums">
          {value}
          {chevron && <ChevronLeft className="w-4 h-4 text-[color:var(--text-3)]" />}
        </div>
      )}
    </Comp>
  );
};
