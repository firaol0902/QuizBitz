import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/apiClient';

type Status = 'checking' | 'online' | 'offline';

const LABELS: Record<Status, string> = {
  checking: 'Checking server…',
  online: 'Server online',
  offline: 'Server unavailable',
};

const DOT_STYLES: Record<Status, string> = {
  checking: 'bg-slate-400',
  online: 'bg-emerald-400',
  offline: 'bg-rose-400',
};

export function SystemStatus() {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/health/ready', { signal: controller.signal })
      .then(() => setStatus('online'))
      .catch(() => {
        if (!controller.signal.aborted) setStatus('offline');
      });
    return () => controller.abort();
  }, []);

  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted">
      <span aria-hidden="true" className={`size-2 rounded-full ${DOT_STYLES[status]}`} />
      {LABELS[status]}
    </p>
  );
}
