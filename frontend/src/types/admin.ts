export type Role = 'user' | 'admin';

export interface ManagedUser {
  id: string;
  displayName: string;
  email: string;
  role: Role;
  lastLoginAt: string | null;
  createdAt: string;
  activeSessions: number;
}

export interface UserPage {
  total: number;
  items: ManagedUser[];
}

export type CacheStats =
  | { available: false }
  | {
      available: true;
      hits: number;
      misses: number;
      ttlSeconds: number;
      entries: { key: string; gameId: string; ttlSeconds: number }[];
    };

export interface UserSession {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  device: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AdminOverview {
  users: number;
  admins: number;
  activeSessions: number;
  liveGames: number;
  finishedGames: number;
  /** null when Redis is unavailable or has not served a lookup yet. */
  cacheHitRate: number | null;
}
