import { PageHeader } from '../../components/layout/PageHeader';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { adminService } from '../../services';
import { formatNumber, formatPercent } from '../../utils/format';
import { StatTile } from './StatTile';

export function AdminDashboardPage() {
  const { state, reload } = useAsync(adminService.getOverview);
  return (
    <>
      <PageHeader title="Overview" />
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'The overview could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatTile label="Users" value={formatNumber(state.data.users)} />
          <StatTile label="Admins" value={formatNumber(state.data.admins)} />
          <StatTile label="Active sessions" value={formatNumber(state.data.activeSessions)} />
          <StatTile label="Live games" value={formatNumber(state.data.liveGames)} />
          <StatTile label="Finished games" value={formatNumber(state.data.finishedGames)} />
          <StatTile
            label="Cache hit rate"
            value={state.data.cacheHitRate === null ? 'No data' : formatPercent(state.data.cacheHitRate)}
          />
        </dl>
      )}
    </>
  );
}
