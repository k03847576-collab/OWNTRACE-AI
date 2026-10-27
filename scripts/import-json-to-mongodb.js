import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { MongoClient } from 'mongodb';
import '../server/env.js';

// Resolve Windows DNS issues with SRV lookup
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Best effort
}

const COLLECTIONS = Object.freeze([
  'users',
  'organizations',
  'assets',
  'reports',
  'claims',
  'notifications',
  'audits',
  'handover',
  'passwordResets',
  'oauthExchanges',
  'messages',
  'matchVerifications',
]);

const args = new Map(process.argv.slice(2).map((argument) => {
  const [key, value = 'true'] = argument.replace(/^--/, '').split('=', 2);
  return [key, value];
}));

if (!args.has('source')) {
  console.error('Usage: node scripts/import-json-to-mongodb.js --source=<path-to-db.json> [--execute] [--include-demo]');
  process.exit(1);
}

const sourcePath = path.resolve(args.get('source'));
if (!fs.existsSync(sourcePath)) {
  console.error(`Source file not found: ${sourcePath}`);
  process.exit(1);
}

const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const execute = args.get('execute') === 'true';
const includeDemo = args.get('include-demo') !== 'false';
const uri = process.env.MONGODB_URI || args.get('uri');
const dbName = process.env.MONGODB_DB_NAME || args.get('db') || 'owntrace';

console.log(`\nOWN_TRACE AI — JSON to MongoDB Atlas Import Tool`);
console.log(`Mode: ${execute ? 'EXECUTE (writing to database)' : 'DRY RUN (no database changes)'}`);
console.log(`Source: ${sourcePath}`);
console.log(`Include Demo: ${includeDemo}\n`);

const summary = {
  dryRun: !execute,
  sourceCounts: {},
  plannedCounts: {},
  importedCounts: {},
};

for (const col of COLLECTIONS) {
  const items = Array.isArray(source[col]) ? source[col] : [];
  summary.sourceCounts[col] = items.length;
  summary.plannedCounts[col] = items.length;
  summary.importedCounts[col] = 0;
}

if (!execute) {
  console.log('--- Dry Run Summary ---');
  console.log(JSON.stringify(summary, null, 2));
  console.log('\nDry run complete. Use --execute to apply changes to MongoDB.');
  process.exit(0);
}

if (!uri) {
  console.error('Error: MONGODB_URI is required to execute migration. Set it in .env or pass --uri=...');
  process.exit(1);
}

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });

async function run() {
  try {
    await client.connect();
    console.log(`Connected successfully to MongoDB Atlas (${dbName})\n`);
    const db = client.db(dbName);

    // 1. Create indexes
    console.log('Creating database indexes...');
    await db.collection('users').createIndex({ email: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
    await db.collection('users').createIndex({ googleSub: 1 }, { unique: true, sparse: true });
    await db.collection('reports').createIndex({ ref: 1 }, { unique: true });
    await db.collection('reports').createIndex({ ownerId: 1 });
    await db.collection('reports').createIndex({ orgId: 1 });
    await db.collection('reports').createIndex({ status: 1 });
    await db.collection('claims').createIndex({ userId: 1 });
    await db.collection('claims').createIndex({ lostId: 1, foundId: 1 });
    await db.collection('notifications').createIndex({ userId: 1, date: -1 });
    await db.collection('audits').createIndex({ date: -1 });
    await db.collection('audits').createIndex({ actor: 1 });
    await db.collection('messages').createIndex({ reportId: 1, createdAt: 1 });
    await db.collection('matchVerifications').createIndex({ lostId: 1, foundId: 1, ownerId: 1 });
    await db.collection('passwordResets').createIndex({ hash: 1 }, { unique: true });
    await db.collection('oauthExchanges').createIndex({ hash: 1 }, { unique: true });
    console.log('Indexes created successfully.\n');

    // 2. Import each collection
    for (const col of COLLECTIONS) {
      const items = Array.isArray(source[col]) ? source[col] : [];
      if (items.length === 0) continue;

      const operations = items.map((item) => {
        const id = item.id || item._id || item.hash || crypto.randomUUID();
        const doc = { _id: id, id, ...item };
        return {
          replaceOne: {
            filter: { _id: id },
            replacement: doc,
            upsert: true,
          },
        };
      });

      const res = await db.collection(col).bulkWrite(operations, { ordered: false });
      const count = (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
      summary.importedCounts[col] = count;
      console.log(`[${col}] Processed ${count} documents.`);
    }

    console.log('\n--- Final Migration Summary ---');
    console.log(JSON.stringify(summary, null, 2));
    console.log('\nImport successfully completed!');
  } finally {
    await client.close();
  }
}

run().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
