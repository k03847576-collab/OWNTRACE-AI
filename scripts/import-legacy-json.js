import fs from 'node:fs';
import path from 'node:path';
import { assertSafeImportExecution, buildLegacyImportPlan } from '../server/import/legacy-import.js';

const args = new Map(process.argv.slice(2).map((argument) => {
  const [key, value = 'true'] = argument.replace(/^--/, '').split('=', 2);
  return [key, value];
}));

if (!args.has('source')) {
  throw new Error('Provide --source=<path> and use --dry-run. The utility will never choose a private JSON source automatically.');
}

const sourcePath = path.resolve(args.get('source'));
const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const execute = args.get('execute') === 'true';
assertSafeImportExecution({ execute, target: args.get('target'), environment: args.get('environment') });

const plan = buildLegacyImportPlan(source, { includeDemo: args.get('include-demo') === 'true' });
// Intentionally output counts and identifiers only; never include private fields.
console.log(JSON.stringify({
  dryRun: plan.dryRun,
  validation: plan.validation,
  sourceCounts: plan.sourceCounts,
  plannedCounts: plan.plannedCounts,
  skippedDemoCounts: plan.skippedDemoCounts,
  inferredTimestampCounts: plan.inferredTimestampCounts,
  mappingCount: plan.mappings.length,
}, null, 2));
