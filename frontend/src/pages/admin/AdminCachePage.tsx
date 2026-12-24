import { useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { adminService } from '../../services';
import { formatNumber, formatPercent } from '../../utils/format';
import { StatTile } from './StatTile';
import { Table } from './Table';

export function AdminCachePage() {
  const { state, reload } = useAsync(adminService.getCacheStats);
  const [evicting, setEvicting] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function evict(gameId: string) {
    setEvicting(gameId);
    setNotice(null);
    try {
      await adminService.evictLeaderboard(gameId);
      setNotice({ kind: 'ok', text: 'Evicted. The next read of that leaderboard will be a cache MISS.' });
      reload();
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error, 'The entry could not be evicted.') });
    } finally {
      setEvicting(null);
    }
  }
  return (
    <>
      <PageHeader
        title="Cache"
        description="Game leaderboards are cached in Redis and rewritten whenever scores change."
        action={
          <Button variant="secondary" onClick={reload}>
            Refresh
          </Button>
        }
      />
      {notice && (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={notice.kind === 'error' ? 'text-danger' : 'text-success'}>
          {notice.text}
        </p>
      )}
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'Cache statistics could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && !state.data.available && (
        <Card className="text-sun">
          <p role="alert">
            Redis is unavailable right now. Leaderboards are being served straight from PostgreSQL, and no
            cache statistics can be shown.
          </p>
        </Card>
      )}
      {state.status === 'success' && state.data.available && (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            <StatTile label="Hits" value={formatNumber(state.data.hits)} />
            <StatTile label="Misses" value={formatNumber(state.data.misses)} />
            <StatTile
              label="Hit rate"
              value={
                state.data.hits + state.data.misses === 0
                  ? 'No lookups yet'
                  : formatPercent(state.data.hits / (state.data.hits + state.data.misses))
              }
            />
          </dl>
          {state.data.entries.length === 0 ? (
            <Card className="text-muted">No leaderboards are cached right now. They appear once a question is revealed.</Card>
          ) : (
            <Table label="Cached entries" columns={['Key', 'Expires in', '']}>
              {state.data.entries.map((entry) => (
                <tr key={entry.key}>
                  <td className="font-mono wrap-anywhere">{entry.key}</td>
                  <td>{entry.ttlSeconds} seconds</td>
                  <td>
                    <Button
                      variant="secondary"
                      disabled={evicting !== null}
                      aria-label={`Evict ${entry.key}`}
                      onClick={() => void evict(entry.gameId)}
                    >
                      Evict
                    </Button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </>
  );
}
