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
  };
}
