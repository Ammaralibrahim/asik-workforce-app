import React from 'react';
import { Loader2, MoreVertical } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'icon';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabledReason?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      loading = false,
      disabled,
      disabledReason,
      title,
      className = '',
      children,
      type = 'button',
      ...rest
    },
    ref
  ) => {
    const isDisabled = Boolean(disabled || loading);

    const shapeAndSize =
      variant === 'icon'
        ? size === 'sm'
          ? 'h-[28px] w-[28px] p-0 rounded-full touch-target-hit'
          : size === 'lg'
          ? 'h-[44px] w-[44px] p-0 rounded-full'
          : 'h-[36px] w-[36px] p-0 rounded-full touch-target-hit'
        : size === 'sm'
        ? 'h-[32px] px-3 text-[length:var(--text-caption)] rounded-full touch-target-hit'
        : size === 'lg'
        ? 'h-[44px] px-5 text-[length:var(--text-callout)] rounded-full'
        : 'h-[var(--control-h)] px-4 text-[length:var(--text-footnote)] rounded-full touch-target-hit';

    const variantStyles: Record<ButtonVariant, React.CSSProperties> = {
      // §3.1 Primary CTA: solid white pill on dark (inverted black pill on light)
      primary: {
        backgroundColor: 'var(--strong)',
        color: 'var(--on-strong)',
        boxShadow: 'var(--shadow-xs)',
      },
      // §3.2 Secondary Action: muted dark gray pill (--surface-3)
      secondary: {
        backgroundColor: 'var(--surface-3)',
        color: 'var(--text)',
        border: '1px solid var(--line)',
      },
      // Subtle tertiary button
      ghost: {
        backgroundColor: 'transparent',
        color: 'var(--text-2)',
      },
      // §3.5 Destructive Action: danger-soft pill
      destructive: {
        backgroundColor: 'var(--danger-soft)',
        color: 'var(--danger)',
      },
      // §3.3 Circular Icon Action: hairline bordered circle
      icon: {
        backgroundColor: 'var(--surface-2)',
        color: 'var(--text-2)',
        border: '1px solid var(--line)',
      },
    };

    const toolMarker =
      variant === 'primary'
        ? 'primary-cta'
        : variant === 'secondary'
        ? 'secondary-btn'
        : variant === 'destructive'
        ? 'destructive-btn'
        : variant === 'icon'
        ? 'icon-circle'
        : 'ghost-btn';

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        title={isDisabled && disabledReason ? disabledReason : title}
        data-ui-tool={toolMarker}
        style={variantStyles[variant]}
        className={`inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap shrink-0 select-none transition-[transform,opacity,background-color,color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-apple)] active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none ${
          variant === 'ghost'
            ? 'hover:bg-[color:var(--surface-3)] hover:text-[color:var(--text)]'
            : variant === 'icon'
            ? 'hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text)]'
            : variant === 'secondary'
            ? 'hover:bg-[color:var(--surface-hover)]'
            : 'hover:opacity-90'
        } ${shapeAndSize} ${className}`}
        {...rest}
      >
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';

export const IconButton = React.forwardRef<HTMLButtonElement, Omit<ButtonProps, 'variant'>>(
  (props, ref) => <Button ref={ref} variant="icon" {...props} />
);
IconButton.displayName = 'IconButton';

export const MenuButton = React.forwardRef<HTMLButtonElement, Omit<ButtonProps, 'variant' | 'children'>>(
  ({ 'aria-label': ariaLabel = 'خيارات إضافية', size = 'sm', ...rest }, ref) => (
    <Button
      ref={ref}
      variant="icon"
      size={size}
      aria-label={ariaLabel}
      data-ui-tool="menu-dots"
      {...rest}
    >
      <MoreVertical className={size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
    </Button>
  )
);
MenuButton.displayName = 'MenuButton';
