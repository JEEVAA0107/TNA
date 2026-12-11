import { AlertCircle, CheckCircle2, X } from './Icons';
import type { NotificationItem } from '../types';

interface NotificationBannerProps {
  notification: NotificationItem | null;
  onDismiss: () => void;
}

export function NotificationBanner({ notification, onDismiss }: NotificationBannerProps) {
  if (!notification) {
    return null;
  }

  const isSuccess = notification.variant === 'success';

  return (
    <div
      style={{
        position: 'fixed',
        top: '12px',
        left: 0,
        right: 0,
        zIndex: 60,
        display: 'flex',
        justifyContent: 'center',
        padding: '0 12px',
        pointerEvents: 'none',
      }}
      className="top-alert-overlay no-print"
    >
      <div
        role="alert"
        aria-live="assertive"
        className={`pointer-events-auto flex w-full max-w-xl items-start gap-3 rounded-xl border border-l-4 px-4 py-3.5 shadow-xl backdrop-blur-md transition ${
          isSuccess
            ? 'border-emerald-300 border-l-emerald-600 bg-emerald-50/95 text-emerald-950 ring-1 ring-emerald-200/70'
            : 'border-rose-300 border-l-rose-600 bg-rose-50/95 text-rose-950 ring-1 ring-rose-200/70'
        }`}
      >
        {isSuccess ? (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
        ) : (
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
        )}

        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">{notification.title}</p>
          <p className="mt-0.5 text-xs sm:text-sm opacity-90">{notification.message}</p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className={`rounded-lg p-1 transition ${
            isSuccess
              ? 'text-emerald-700 hover:bg-emerald-100'
              : 'text-rose-700 hover:bg-rose-100'
          }`}
          aria-label="Dismiss notification"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
