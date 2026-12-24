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
            <Table label="Cached entries" columns={['Key', 'Expires in']}>
              {state.data.entries.map((entry) => (
                <tr key={entry.key}>
                  <td className="font-mono wrap-anywhere">{entry.key}</td>
                  <td>{entry.ttlSeconds} seconds</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </>
  );
}
