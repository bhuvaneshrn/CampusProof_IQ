import React, { useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2 } from 'lucide-react';

type StatusTone = 'success' | 'warning' | 'error' | 'neutral';

export const SharedPanel: React.FC<{
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, description, actions, children, className = '' }) => (
  <section className={`cp-panel ${className}`}>
    {(title || description || actions) && (
      <div className="cp-panel__header">
        <div className="min-w-0">
          {title && <h2 className="cp-panel__title">{title}</h2>}
          {description && <p className="cp-panel__description">{description}</p>}
        </div>
        {actions && <div className="cp-panel__actions">{actions}</div>}
      </div>
    )}
    {children}
  </section>
);

export const SharedLoading: React.FC<{ label: string; compact?: boolean }> = ({ label, compact = false }) => (
  <div role="status" aria-live="polite" aria-busy="true" className={`cp-loading ${compact ? 'cp-loading--compact' : ''}`}>
    <Loader2 aria-hidden="true" className="cp-loading__icon" />
    <span>{label}</span>
  </div>
);

export const SharedError: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="cp-feedback cp-feedback--error">
    <div className="cp-feedback__message">
      <AlertTriangle aria-hidden="true" className="cp-feedback__icon" />
      <span>{message}</span>
    </div>
    {onRetry && (
      <button type="button" onClick={onRetry} className="cp-button cp-button--secondary">
        Retry
      </button>
    )}
  </div>
);

export const SharedEmpty: React.FC<{ title: string; description?: React.ReactNode; action?: React.ReactNode }> = ({
  title,
  description,
  action,
}) => (
  <div role="status" className="cp-empty">
    <CircleHelp aria-hidden="true" className="cp-empty__icon" />
    <div>
      <p className="cp-empty__title">{title}</p>
      {description && <p className="cp-empty__description">{description}</p>}
    </div>
    {action && <div className="cp-empty__action">{action}</div>}
  </div>
);

export const SharedStatus: React.FC<{
  tone: StatusTone;
  children: React.ReactNode;
  label?: string;
}> = ({ tone, children, label }) => (
  <span
    role="status"
    aria-label={label}
    className={`cp-status cp-status--${tone}`}
  >
    {tone === 'success' && <CheckCircle2 aria-hidden="true" className="cp-status__icon" />}
    {tone === 'error' && <AlertTriangle aria-hidden="true" className="cp-status__icon" />}
    <span>{children}</span>
  </span>
);

export function useDialogAccessibility<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const dialogRef = useRef<T>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const initial = dialog?.querySelector<HTMLElement>(
        '[autofocus], [data-autofocus], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      initial?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frame);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const focusableSelector =
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const items = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((item) => item.offsetParent !== null);
      if (!items.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    dialog.addEventListener('keydown', onKeyDown);
    return () => dialog.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return dialogRef;
}

