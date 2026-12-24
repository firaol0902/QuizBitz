import type { Role } from './admin';

export interface AuthProviders {
  google: boolean;
  password: boolean;
}

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: Role;
}
