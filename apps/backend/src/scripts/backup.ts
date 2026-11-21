import { config } from '../config.js';
import { createStorage } from '../storage/index.js';

async function main(): Promise<void> {
  const storage = createStorage(config);
  await storage.init();
  try {
    console.log('[backup] Creating atomic SQLite hot backup (VACUUM INTO)...');
    const result = await storage.createHotBackup();
    const sizeKb = (result.sizeBytes / 1024).toFixed(1);
    console.log(
      `[backup] Complete: ${result.filePath} (${sizeKb} KB, createdAt=${result.createdAt})`,
    );
  } finally {
    await storage.close();
  }
}

main().catch((err) => {
  console.error('[backup] Failed:', err);
  process.exit(1);
});
