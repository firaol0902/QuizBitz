import { useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { adminService } from '../../services';
import type { UserSession } from '../../types/admin';
import { formatDateTime } from '../../utils/format';
import { Table } from './Table';

export function AdminSessionsPage() {
  const { state, reload } = useAsync(adminService.listSessions);
  const [revoking, setRevoking] = useState<UserSession | null>(null);

  return (
    <>
      <PageHeader title="Sessions" description="Active sign-ins on every account. Revoking signs that device out at once." />
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'Sessions could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && (
        <Table label="Sessions" columns={['User', 'Device', 'Signed in', 'Last active', 'Actions']}>
          {state.data.map((session) => (
            <tr key={session.id}>
              <td className="font-bold wrap-anywhere" title={session.userEmail}>
                {session.userName}
              </td>
              <td>{session.device}</td>
              <td>{formatDateTime(session.createdAt)}</td>
              <td>{formatDateTime(session.lastActiveAt)}</td>
              <td>
                {session.isCurrent ? (
                  <StatusBadge tone="success">This device</StatusBadge>
                ) : (
                  <Button
                    variant="secondary"
                    aria-label={`Revoke session of ${session.userName} on ${session.device}`}
                    onClick={() => setRevoking(session)}
                  >
                    Revoke
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {revoking && (
        <ConfirmDialog
          title="Revoke session?"
          confirmLabel="Revoke session"
          onClose={() => setRevoking(null)}
          onConfirm={async () => {
            await adminService.revokeSession(revoking.id);
            reload();
          }}
        >
          {revoking.userName} will be signed out on {revoking.device}.
        </ConfirmDialog>
      )}
    </>
  );
}
