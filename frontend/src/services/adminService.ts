import { apiRequest } from '../lib/apiClient';
import type { AdminOverview, CacheStats, UserPage, UserSession } from '../types/admin';
import type { AdminService } from './contracts';

export const httpAdminService: AdminService = {
  getOverview: () => apiRequest<AdminOverview>('/api/admin/overview'),
  listUsers: ({ search, role }) => {
    const params = new URLSearchParams({ limit: '100' });
    if (search) params.set('search', search);
    if (role) params.set('role', role);
    return apiRequest<UserPage>(`/api/admin/users?${params.toString()}`);
  },
  setRole: async (userId, role) => {
    await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/role`, { method: 'PATCH', body: { role } });
  },
  getCacheStats: () => apiRequest<CacheStats>('/api/admin/cache'),
  listSessions: () => apiRequest<UserSession[]>('/api/admin/sessions'),
  revokeSession: (sessionId) => apiRequest<void>(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
};
