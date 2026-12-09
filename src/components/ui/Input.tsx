import React, { useId } from 'react';

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  helperText?: string;
  error?: string;
  suffix?: React.ReactNode;
  leadingIcon?: React.ReactNode;
  showCharCount?: boolean;
  containerClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      helperText,
      error,
      suffix,
      leadingIcon,
      showCharCount,
      maxLength,
      value,
      className = '',
      containerClassName = '',
      id,
      ...rest
    },
    ref
  ) => {
    const autoId = useId();
    const inputId = id ?? autoId;
    const len = typeof value === 'string' ? value.length : 0;

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={inputId}
              className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]"
            >
              {label}
              {rest.required && (
                <span className="ms-1 text-[color:var(--danger)]" aria-hidden="true">
                  *
                </span>
              )}
            </label>
            {showCharCount && maxLength && (
              <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)] tabular-nums">
                {len}/{maxLength}
              </span>
            )}
          </div>
        )}

        <div
          style={{
            backgroundColor: 'var(--surface-2)',
            borderColor: error ? 'var(--danger)' : 'var(--line)',
          }}
          className="squircle-md relative flex items-center h-[var(--control-h)] border transition-[border-color,background-color,box-shadow] duration-[var(--dur-fast)] ease-[var(--ease-apple)] focus-within:border-[color:var(--accent-solid)] focus-within:bg-[color:var(--surface-3)]"
        >
          {leadingIcon && (
            <span className="ps-3 text-[color:var(--text-3)] flex items-center shrink-0">
              {leadingIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            value={value}
            maxLength={maxLength}
            aria-invalid={Boolean(error) || undefined}
            className={`w-full h-full bg-transparent px-3 text-[length:var(--text-body)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus:outline-none tabular-nums disabled:opacity-45 ${
              leadingIcon ? 'ps-2' : ''
            } ${suffix ? 'pe-2' : ''} ${className}`}
            {...rest}
          />
          {suffix && (
            <span className="pe-3 text-[length:var(--text-caption)] font-medium text-[color:var(--text-3)] shrink-0 whitespace-nowrap">
              {suffix}
            </span>
          )}
        </div>

        {error ? (
          <p className="text-[length:var(--text-caption)] text-[color:var(--danger)]">{error}</p>
        ) : (
          helperText && (
            <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
              {helperText}
            </p>
          )
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
