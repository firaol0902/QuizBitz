import { z } from 'zod';

// `URL.origin` normalises its input, so comparing against it rejects paths,
// trailing slashes and wildcards that would never match a browser Origin header.
const exactOrigin = z.string().refine(
  (value) => {
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
    } catch {
      return false;
    }
  },
  { message: 'must be an exact origin such as https://quiz.example.com' },
);

// `KEY=` in an env file means "not set", not "set to the empty string".
const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

// The value shipped in .env.example. Accepting it in production would mean a public secret.
export const EXAMPLE_SESSION_SECRET = 'replace-with-output-of-openssl-rand-hex-32';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    FRONTEND_URL: exactOrigin,
    BACKEND_URL: exactOrigin,
    ALLOWED_ORIGINS: z
      .string()
      .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
      .pipe(z.array(exactOrigin).min(1)),
    // Signs and hashes session credentials from the authentication stage on.
    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    // Google OAuth client. Optional outside production so the API can run before it is
    // registered; sign-in then reports a configuration error instead of pretending to work.
    GOOGLE_CLIENT_ID: optionalText,
    GOOGLE_CLIENT_SECRET: optionalText,
    // Verified Google emails that are made admins when they sign in. The only way to get the
    // first admin; later admins can be promoted from the admin panel.
    ADMIN_EMAILS: z
      .string()
      .default('')
      .transform((value) =>
        value.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
      )
      .pipe(z.array(z.email())),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  })
  .superRefine((env, ctx) => {
    // The SPA is the API's main caller; forgetting it would block every browser request.
    if (!env.ALLOWED_ORIGINS.includes(env.FRONTEND_URL)) {
      ctx.addIssue({ code: 'custom', path: ['ALLOWED_ORIGINS'], message: 'must include FRONTEND_URL' });
    }

    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_SECRET'],
        message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
      });
    }

    if (env.NODE_ENV !== 'production') return;
    if (!env.GOOGLE_CLIENT_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_ID'],
        message: 'is required in production: players can only sign in with Google',
      });
    }
    // Secure cookies and OAuth redirects require https end to end.
    for (const key of ['FRONTEND_URL', 'BACKEND_URL']) {
      if (!env[key].startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'must be an https origin in production' });
      }
    }
    if (env.ALLOWED_ORIGINS.some((origin) => !origin.startsWith('https://'))) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOWED_ORIGINS'],
        message: 'must only contain https origins in production',
      });
    }
    if (env.SESSION_SECRET === EXAMPLE_SESSION_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'must not be the placeholder from .env.example in production',
      });
    }
  });

/** Validates configuration at startup. Errors name the variable but never echo its value. */
export function loadConfig(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const env = result.data;
  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    frontendUrl: env.FRONTEND_URL,
    backendUrl: env.BACKEND_URL,
    allowedOrigins: Object.freeze(env.ALLOWED_ORIGINS),
    sessionSecret: env.SESSION_SECRET,
    google: env.GOOGLE_CLIENT_ID
      ? Object.freeze({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET })
      : null,
    adminEmails: Object.freeze(env.ADMIN_EMAILS),
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
  });
}
