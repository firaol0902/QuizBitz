import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env itself. Real environment variables win over the file.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // `prisma generate` needs no connection, so an unset URL is acceptable during install.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
