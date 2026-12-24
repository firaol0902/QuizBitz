// Makes an existing account an admin: `npm run admin:promote -- someone@example.com`.
// Needs shell access to the server and its .env, which is what makes it safe as the way to
// create the first admin. Later admins can be promoted from the admin panel.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createPrismaClient } from '../src/lib/prisma.js';
import { createPasswordService } from '../src/modules/auth/password.service.js';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const email = z.email().safeParse(process.argv[2]?.trim());
if (!email.success) {
  console.error('Usage: npm run admin:promote -- someone@example.com');
  process.exit(1);
}

const prisma = createPrismaClient(loadConfig({ ...process.env, LOG_LEVEL: 'silent' }));
try {
  const count = await createPasswordService({ prisma }).promoteToAdmin(email.data);
  if (count === 0) {
    console.error(`No account uses ${email.data}. Register it in the app first, then run this again.`);
    process.exitCode = 1;
  } else {
    console.log(`${email.data} is now an admin (${count} account${count === 1 ? '' : 's'}). It takes effect on the next request.`);
  }
} finally {
  await prisma.$disconnect();
}
