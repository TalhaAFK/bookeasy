import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// One .env at the repo root; in CI/production the variables come from the environment.
config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // `prisma generate` doesn't need a database, so don't fail when DATABASE_URL is unset (CI, Docker build).
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
