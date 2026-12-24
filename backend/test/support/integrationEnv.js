import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/config/env.js';

// CI provides real environment variables; locally they come from the root .env.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const config = loadConfig({ ...process.env, LOG_LEVEL: 'silent' });
