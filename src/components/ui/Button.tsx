import React from 'react';
import { Link } from 'react-router-dom';

export type LandingButtonVariant = 'primary' | 'secondary' | 'ghost';
export type LandingButtonSize = 'sm' | 'md' | 'lg';

interface BaseProps {
  variant?: LandingButtonVariant;
  size?: LandingButtonSize;
  className?: string;
  children: React.ReactNode;
}

export type ButtonProps =
  | (BaseProps &
      React.ButtonHTMLAttributes<HTMLButtonElement> & {
        to?: undefined;
      })
  | (BaseProps & {
      to: string;
      onClick?: React.MouseEventHandler<HTMLAnchorElement>;
      'aria-label'?: string;
    });

const VARIANT_CLASSES: Record<LandingButtonVariant, string> = {
  primary:
    'bg-[var(--k-accent)] text-white hover:bg-[var(--k-accent-hover)] border border-transparent shadow-sm',
  secondary:
    'bg-[var(--k-surface)] text-[var(--k-text)] hover:bg-[var(--k-surface-hover)] border border-[var(--k-border-strong)]',
  ghost:
    'bg-transparent text-[var(--k-text-secondary)] hover:text-[var(--k-text)] hover:bg-[var(--k-surface)] border border-transparent',
};

const SIZE_CLASSES: Record<LandingButtonSize, string> = {
  sm: 'h-9 px-3.5 text-xs font-semibold gap-1.5',
  md: 'h-10 px-4 text-sm font-semibold gap-2',
  lg: 'h-12 px-6 text-sm font-semibold gap-2',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    'inline-flex items-center justify-center rounded-[var(--k-radius-md)] transition-colors duration-150 cursor-pointer select-none whitespace-nowrap kestrel-focus-ring disabled:opacity-50 disabled:cursor-not-allowed',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  ].join(' ');

  if ('to' in rest && typeof rest.to === 'string') {
    const { to, onClick, 'aria-label': ariaLabel } = rest;
    return (
      <Link to={to} onClick={onClick} aria-label={ariaLabel} className={classes}>
        {children}
      </Link>
    );
  }

  const buttonProps = rest as React.ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button type={buttonProps.type ?? 'button'} className={classes} {...buttonProps}>
      {children}
    </button>
  );
}
