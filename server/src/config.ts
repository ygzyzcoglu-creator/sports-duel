export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  corsOrigins: string[];
  starterCoins: number;
  isProduction: boolean;
  /** Optional: enables the Socket.IO Redis adapter for running several server instances. */
  redisUrl?: string;
  /** Public origin of the web client (payment return URLs). */
  appOrigin: string;
  payments: {
    /** Stripe Checkout. Both keys are required to take real payments. */
    stripeSecretKey?: string;
    stripeWebhookSecret?: string;
    /** Test provider that never charges money. Never available in production. */
    sandbox: boolean;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === 'production';
  const jwtSecret = env.JWT_SECRET ?? (isProduction ? '' : 'dev-only-insecure-secret-change-me');
  if (isProduction && jwtSecret.length < 32) throw new Error('JWT_SECRET (>=32 chars) is required in production');
  return {
    port: Number(env.PORT ?? 3001),
    host: env.HOST ?? '0.0.0.0',
    databaseUrl: env.DATABASE_URL ?? 'postgres://sportsduel:sportsduel@localhost:5432/sportsduel',
    jwtSecret,
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
    starterCoins: Number(env.STARTER_COINS ?? 500),
    isProduction,
    redisUrl: env.REDIS_URL || undefined,
    appOrigin: env.APP_ORIGIN ?? (env.CORS_ORIGINS ?? 'http://localhost:5173').split(',')[0]!.trim(),
    payments: {
      stripeSecretKey: env.STRIPE_SECRET_KEY || undefined,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined,
      sandbox: !isProduction && env.PAYMENTS_SANDBOX !== 'false',
    },
  };
}
