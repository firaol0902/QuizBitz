const DISPLAY_NAME_MAX = 100;
const AVATAR_URL_MAX = 2048;

function safeAvatar(url) {
  if (!url || url.length > AVATAR_URL_MAX) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The profile fields any API response may contain. Never spread a full user row into a response. */
export function toPublicUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    role: user.role,
  };
}

export function createUserService({ prisma, adminEmails, now = () => new Date() }) {
  return {
    /**
     * Finds or creates the user for a verified Google identity, keyed on the stable `sub`.
     * New users are `user`. The only automatic promotion is a verified email listed in
     * ADMIN_EMAILS, which is server configuration; nothing a client sends can grant a role.
     * Sign-in never demotes, so roles changed in the admin panel persist.
     */
    async upsertGoogleUser(identity) {
      const email = identity.email.toLowerCase();
      const displayName = (identity.name?.trim() || email.split('@')[0]).slice(0, DISPLAY_NAME_MAX);
      const avatarUrl = safeAvatar(identity.picture);
      const configuredAdmin = adminEmails.includes(email);
      const current = now();

      return prisma.user.upsert({
        where: { googleSub: identity.sub },
        create: {
          googleSub: identity.sub,
          email,
          displayName,
          avatarUrl,
          role: configuredAdmin ? 'admin' : 'user',
          lastLoginAt: current,
        },
        update: {
          email,
          displayName,
          avatarUrl,
          lastLoginAt: current,
          ...(configuredAdmin ? { role: 'admin' } : {}),
        },
      });
    },
  };
}
