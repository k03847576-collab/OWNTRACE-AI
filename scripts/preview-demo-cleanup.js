import fs from 'node:fs';
import path from 'node:path';
import { buildDemoCleanupPreview } from '../server/services/demo-cleanup-plan.js';

const suppliedPath = process.argv[2];
if (!suppliedPath) {
  console.error('Usage: node scripts/preview-demo-cleanup.js <path-to-json-data-file>');
  process.exitCode = 1;
} else {
  const dataFile = path.resolve(suppliedPath);
  try {
    const state = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    console.log(JSON.stringify(buildDemoCleanupPreview(state), null, 2));
  } catch (error) {
    console.error(`Could not create a demo-cleanup preview: ${error.message}`);
    process.exitCode = 1;
  }
}
