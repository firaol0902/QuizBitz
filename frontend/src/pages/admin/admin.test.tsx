import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, adminService, resetDoubles, signInAs } from '../../test/doubles';
import { renderApp } from '../../test/renderApp';

vi.mock('../../services', async () => (await import('../../test/doubles')).servicesModule);
vi.mock('../../services/authService', async () => (await import('../../test/doubles')).authModule);

const users = {
  total: 2,
  items: [
    { id: ADMIN.id, displayName: 'Hana Host', email: ADMIN.email, role: 'admin', lastLoginAt: '2026-12-24T13:40:00Z', createdAt: '2026-12-01T00:00:00Z', activeSessions: 1 },
    { id: 'u2', displayName: 'Dawit Tesfaye', email: 'dawit@example.com', role: 'user', lastLoginAt: null, createdAt: '2026-12-02T00:00:00Z', activeSessions: 0 },
  ],
};

beforeEach(async () => {
  resetDoubles();
  await signInAs(ADMIN);
  adminService.listUsers.mockResolvedValue(users);
});

describe('users', () => {
  it('searches and filters on the server', async () => {
    renderApp('/admin/users');
    await screen.findByText('Dawit Tesfaye');
    fireEvent.change(screen.getByLabelText('Search by name or email'), { target: { value: 'dawit' } });
    await vi.waitFor(() => expect(adminService.listUsers).toHaveBeenLastCalledWith({ search: 'dawit', role: undefined }));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'admin' } });
    await vi.waitFor(() => expect(adminService.listUsers).toHaveBeenLastCalledWith({ search: 'dawit', role: 'admin' }));
  });

  it('shows each role but offers no way to change it: the admin is whoever holds the Hosting class', async () => {
    renderApp('/admin/users');
    expect(await screen.findByText('Dawit Tesfaye')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change role/ })).not.toBeInTheDocument();
    expect(screen.getByText(/whoever holds the Hosting class/)).toBeInTheDocument();
  });
});

describe('sessions', () => {
  it('revokes other sessions after confirmation but never offers to revoke the current one', async () => {
    adminService.listSessions.mockResolvedValue([
      { id: 's1', userId: ADMIN.id, userName: 'Hana Host', userEmail: ADMIN.email, device: 'Chrome on Windows', createdAt: '2026-12-24T08:00:00Z', lastActiveAt: '2026-12-24T13:40:00Z', expiresAt: '2026-12-31T08:00:00Z', isCurrent: true },
      { id: 's2', userId: 'u2', userName: 'Dawit Tesfaye', userEmail: 'dawit@example.com', device: 'Safari on iPhone', createdAt: '2026-12-24T11:50:00Z', lastActiveAt: '2026-12-24T12:05:00Z', expiresAt: '2026-12-31T11:50:00Z', isCurrent: false },
    ]);
    adminService.revokeSession.mockResolvedValue(undefined);
    renderApp('/admin/sessions');
    fireEvent.click(await screen.findByRole('button', { name: /Revoke session of Dawit/ }));
    expect(screen.queryByRole('button', { name: /Revoke session of Hana/ })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke session' }));
    await vi.waitFor(() => expect(adminService.revokeSession).toHaveBeenCalledWith('s2'));
  });
});

describe('cache', () => {
  it('shows real counters and keys', async () => {
    adminService.getCacheStats.mockResolvedValue({ available: true, hits: 30, misses: 10, ttlSeconds: 3600, entries: [{ key: 'leaderboard:g1', gameId: 'g1', ttlSeconds: 3400 }] });
    renderApp('/admin/cache');
    expect(await screen.findByText('75%')).toBeInTheDocument();
    expect(screen.getByText('leaderboard:g1')).toBeInTheDocument();
  });

  it('evicts a cached leaderboard through the API and reloads the real counters', async () => {
    adminService.getCacheStats.mockResolvedValue({ available: true, hits: 1, misses: 1, ttlSeconds: 3600, entries: [{ key: 'leaderboard:g1', gameId: 'g1', ttlSeconds: 3400 }] });
    adminService.evictLeaderboard.mockResolvedValue(undefined);
    renderApp('/admin/cache');
    fireEvent.click(await screen.findByRole('button', { name: 'Evict leaderboard:g1' }));
    await vi.waitFor(() => expect(adminService.evictLeaderboard).toHaveBeenCalledWith('g1'));
    expect(await screen.findByText(/next read of that leaderboard will be a cache MISS/)).toBeInTheDocument();
    await vi.waitFor(() => expect(adminService.getCacheStats).toHaveBeenCalledTimes(2));
  });

  it('shows the server’s refusal to evict', async () => {
    const { ApiError } = await import('../../lib/apiClient');
    adminService.getCacheStats.mockResolvedValue({ available: true, hits: 0, misses: 1, ttlSeconds: 3600, entries: [{ key: 'leaderboard:g1', gameId: 'g1', ttlSeconds: 3400 }] });
    adminService.evictLeaderboard.mockRejectedValue(new ApiError(503, 'CACHE_UNAVAILABLE', 'Redis is unavailable, so nothing can be evicted'));
    renderApp('/admin/cache');
    fireEvent.click(await screen.findByRole('button', { name: 'Evict leaderboard:g1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Redis is unavailable, so nothing can be evicted');
  });

  it('says so when Redis is unavailable instead of inventing numbers', async () => {
    adminService.getCacheStats.mockResolvedValue({ available: false });
    renderApp('/admin/cache');
    expect(await screen.findByRole('alert')).toHaveTextContent('Redis is unavailable');
    expect(screen.queryByText('Hits')).not.toBeInTheDocument();
  });

  it('shows "No data" for the hit rate when there is none', async () => {
    adminService.getOverview.mockResolvedValue({ users: 3, admins: 1, activeSessions: 2, liveGames: 0, finishedGames: 0, cacheHitRate: null });
    renderApp('/admin');
    expect(await screen.findByText('No data')).toBeInTheDocument();
  });
});
