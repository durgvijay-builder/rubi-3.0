import { PrismaClient } from '@prisma/client';
import { PrismaTaskRepository } from './db/repository.js';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.log('[R.U.B.I. Seed] DATABASE_URL not set; skipping database seed.');
    return;
  }
  const prisma = new PrismaClient();
  const repo = new PrismaTaskRepository(prisma);
  try {
    await repo.init();
    console.log('[R.U.B.I. Seed] Database ready and seeded.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[R.U.B.I. Seed] Error:', err);
  process.exit(1);
});
