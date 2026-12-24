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

export function createUserService({ prisma, now = () => new Date() }) {
  /**
   * The account for a Google identity, in this order:
   * 1. the account already linked to this Google `sub` (the stable identity);
   * 2. otherwise exactly one unlinked account created before Google-only sign-in with the same
   *    email, which is then linked. Safe because google.js only accepts an ID token whose email
   *    Google has verified, and an unlinked account cannot be signed in to any other way, so
   *    nobody else can hold it. Two or more candidates are ambiguous: none is linked;
   *  3. otherwise a new account.
   */
  async function findOrLink(tx, identity, email) {
    const linked = await tx.user.findUnique({ where: { googleSub: identity.sub } });
    if (linked) return { user: linked, linkedNow: false };
    const candidates = await tx.user.findMany({ where: { googleSub: null, email }, take: 2 });
    if (candidates.length !== 1) return { user: null, linkedNow: false };
    return { user: candidates[0], linkedNow: true };
  }

  return {
    /**
     * Finds, links or creates the user for a verified Google identity (see findOrLink).
     * Signing in never touches the role: everyone starts as `user`, and the only way to become
     * `admin` is to take the Hosting class (host.service.js).
     */
    async upsertGoogleUser(identity) {
      if (identity.emailVerified !== true) throw new Error('upsertGoogleUser needs a verified email');
      const email = identity.email.toLowerCase();
      const displayName = (identity.name?.trim() || email.split('@')[0]).slice(0, DISPLAY_NAME_MAX);
      const avatarUrl = safeAvatar(identity.picture);
      const profile = { email, displayName, avatarUrl, lastLoginAt: now() };

      const attempt = () =>
        prisma.$transaction(async (tx) => {
          const { user, linkedNow } = await findOrLink(tx, identity, email);
          if (!user) {
            return tx.user.create({
              data: { googleSub: identity.sub, ...profile, role: 'user' },
            });
          }
          // Linking is conditional on the row still being unlinked, so two concurrent first
          // sign-ins cannot both claim it; the loser retries and finds the linked account.
          if (linkedNow) {
            const claimed = await tx.user.updateMany({
              where: { id: user.id, googleSub: null },
              data: { googleSub: identity.sub, ...profile },
            });
            if (claimed.count !== 1) throw Object.assign(new Error('link race'), { code: 'P2002' });
            return tx.user.findUniqueOrThrow({ where: { id: user.id } });
          }
          return tx.user.update({ where: { id: user.id }, data: profile });
        });

      try {
        return await attempt();
      } catch (err) {
        // A concurrent first sign-in for the same Google account created or linked it first.
        if (err?.code !== 'P2002') throw err;
        return attempt();
      }
    },

  };
}
