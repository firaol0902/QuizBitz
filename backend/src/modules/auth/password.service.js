import { AppError } from '../../lib/errors.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/passwords.js';

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');

/**
 * Email-and-password accounts. New accounts are always `user`: an email typed into a form is
 * not verified, so nothing about it (including ADMIN_EMAILS) can grant a role. The first admin
 * is promoted with `npm run admin:promote`, which needs shell access to the server.
 */
export function createPasswordService({ prisma, now = () => new Date() }) {
  return {
    async register({ displayName, email, password }) {
      const normalized = email.toLowerCase();
      const existing = await prisma.user.findFirst({
        where: { email: normalized, passwordHash: { not: null } },
        select: { id: true },
      });
      if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
      try {
        return await prisma.user.create({
          data: { email: normalized, displayName, passwordHash: await hashPassword(password), role: 'user', lastLoginAt: now() },
        });
      } catch (err) {
        // Two registrations raced; the partial unique index let only one through.
        if (err?.code === 'P2002') throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
        throw err;
      }
    },

    /** The same error and roughly the same time whether the email is unknown or the password wrong. */
    async authenticate({ email, password }) {
      const user = await prisma.user.findFirst({ where: { email: email.toLowerCase(), passwordHash: { not: null } } });
      if (!user) {
        await burnPasswordCheck(password);
        throw invalidCredentials();
      }
      if (!(await verifyPassword(password, user.passwordHash))) throw invalidCredentials();
      return prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now() } });
    },

    /** Used by the admin:promote command. */
    async promoteToAdmin(email) {
      const result = await prisma.user.updateMany({ where: { email: email.toLowerCase() }, data: { role: 'admin' } });
      return result.count;
    },
  };
}
