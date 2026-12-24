import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TextField } from '../../components/ui/TextField';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { adminService } from '../../services';
import type { Role } from '../../types/admin';
import { formatDateTime } from '../../utils/format';
import { Table } from './Table';

const SEARCH_DELAY_MS = 300;

export function AdminUsersPage() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');

  // Wait for a pause in typing instead of querying on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(() => adminService.listUsers({ search: search || undefined, role: role || undefined }), [search, role]);
  const { state, reload } = useAsync(load);

  return (
    <>
      <PageHeader
        title="Users"
        description="Roles are not changed here: the admin is whoever holds the Hosting class, until they sign out."
      />
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-60 flex-1">
          <TextField
            label="Search by name or email"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>
        <label className="flex flex-col gap-1.5 font-bold">
          Role
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as Role | '')}
            className="min-h-12 rounded-2xl border-2 border-line bg-navy px-3 text-white"
          >
            <option value="">All roles</option>
            <option value="user">Users</option>
            <option value="admin">Admins</option>
          </select>
        </label>
      </div>
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'Users could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && state.data.items.length === 0 && (
        <p className="text-center text-muted">No users match.</p>
      )}
      {state.status === 'success' && state.data.items.length > 0 && (
        <>
          <p className="text-sm text-muted">
            Showing {state.data.items.length} of {state.data.total}
          </p>
          <Table label="Users" columns={['Name', 'Email', 'Role', 'Last sign-in', 'Sessions']}>
            {state.data.items.map((user) => (
              <tr key={user.id}>
                <td className="font-bold wrap-anywhere">{user.displayName}</td>
                <td className="wrap-anywhere">{user.email}</td>
                <td>
                  <StatusBadge tone={user.role === 'admin' ? 'accent' : 'neutral'}>{user.role}</StatusBadge>
                </td>
                <td>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}</td>
                <td>{user.activeSessions}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}
