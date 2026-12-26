export interface FrontendErrorReport {
  at: string;
  source: 'error_boundary' | 'window_error' | 'unhandled_rejection';
  message: string;
  stack?: string;
  route: string;
}

const MAX_BUFFER = 25;
const recentErrors: FrontendErrorReport[] = [];

function getErrorEndpoint(): string {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  return (env?.VITE_ERROR_ENDPOINT || '').trim();
}

export function captureFrontendError(
  err: unknown,
  source: FrontendErrorReport['source']
): FrontendErrorReport {
  const message =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === 'string'
      ? err
      : 'Unexpected frontend error';
  const stack = err instanceof Error && err.stack ? err.stack.slice(0, 1200) : undefined;
  const route =
    typeof window !== 'undefined' && window.location ? window.location.pathname : '/';

  const report: FrontendErrorReport = {
    at: new Date().toISOString(),
    source,
    message: message.slice(0, 400),
    ...(stack ? { stack } : {}),
    route,
  };

  recentErrors.push(report);
  if (recentErrors.length > MAX_BUFFER) {
    recentErrors.shift();
  }

  const endpoint = getErrorEndpoint();
  if (endpoint && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([JSON.stringify(report)], { type: 'application/json' });
      navigator.sendBeacon(endpoint, blob);
    } catch {
      // ignore telemetry beacon failures
    }
  }

  return report;
}

export function installGlobalErrorHandlers(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (event) => {
    captureFrontendError(event.error ?? event.message, 'window_error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    captureFrontendError(event.reason, 'unhandled_rejection');
  });
}

export function getRecentFrontendErrors(): FrontendErrorReport[] {
  return [...recentErrors];
}
