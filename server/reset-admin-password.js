import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import bcrypt from 'bcryptjs';
import { MongoClient } from 'mongodb';
import { resolvePersistenceConfig } from './config/persistence.js';
import { projectRoot } from './env.js';

try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Best effort fallback
}

const dataFile = path.resolve(projectRoot, process.env.DATA_FILE || './data/db.json');

export function readHidden(prompt) {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    throw new Error('Run this command in an interactive terminal so the password can be entered privately.');
  }
  return new Promise((resolve, reject) => {
    let value = '';
    process.stdout.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = (error) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdout.write('\n');
      error ? reject(error) : resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') return finish(new Error('Cancelled.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
          continue;
        }
        if (char >= ' ') {
          value += char;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('data', onData);
  });
}

export function validateAdminPassword(password) {
  if (typeof password !== 'string') {
    throw new Error('Password must be 14–72 bytes and include lowercase, uppercase, a number, and a symbol.');
  }
  if (
    password.length < 14
    || Buffer.byteLength(password, 'utf8') > 72
    || !/[a-z]/.test(password)
    || !/[A-Z]/.test(password)
    || !/[0-9]/.test(password)
    || !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new Error('Password must be 14–72 bytes and include lowercase, uppercase, a number, and a symbol.');
  }
}

export async function resetAdminPasswordInMongo(db, { email, password, now = () => new Date().toISOString() }) {
  if (!db || typeof db.collection !== 'function') {
    throw new TypeError('A valid MongoDB database instance is required.');
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Administrator email is required.');
  }

  validateAdminPassword(password);

  const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matchingUsers = await db.collection('users').find({
    email: { $regex: new RegExp(`^${escapedEmail}$`, 'i') },
  }).toArray();

  if (matchingUsers.length === 0) {
    throw new Error('No unique administrator account matched that email. No data was changed.');
  }
  if (matchingUsers.length > 1) {
    throw new Error('No unique administrator account matched that email. No data was changed.');
  }

  const user = matchingUsers[0];
  if (user.role !== 'admin') {
    throw new Error('The matched account is not an administrator. No data was changed.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const nextTokenVersion = Number(user.tokenVersion || 0) + 1;
  const timestamp = now();

  let updateResult;
  try {
    updateResult = await db.collection('users').updateOne(
      { _id: user._id, role: 'admin' },
      {
        $set: {
          password: passwordHash,
          tokenVersion: nextTokenVersion,
          updatedAt: timestamp,
        },
      }
    );
  } catch (error) {
    throw new Error(`Database update failed: ${error.message}`);
  }

  if (!updateResult?.acknowledged || updateResult?.matchedCount !== 1 || updateResult?.modifiedCount !== 1) {
    throw new Error('Database update failed. No changes were committed.');
  }

  try {
    await db.collection('passwordResets').deleteMany({
      $or: [{ userId: user.id }, { userId: user._id }],
    });
  } catch {
    // Best-effort cleanup of reset tokens
  }

  const auditId = crypto.randomUUID();
  try {
    await db.collection('audits').insertOne({
      _id: auditId,
      id: auditId,
      actor: user.id || user._id,
      action: 'account.password_recovered',
      record: user.id || user._id,
      visibility: 'admin_only',
      date: timestamp,
    });
  } catch {
    // Best-effort audit logging
  }

  return {
    ok: true,
    userId: user.id || user._id,
    tokenVersion: nextTokenVersion,
  };
}

export async function resetAdminPasswordInJson(targetFile, { email, password, now = () => new Date().toISOString() }) {
  if (!fs.existsSync(targetFile)) {
    throw new Error(`Data file not found: ${targetFile}.`);
  }
  let db;
  try {
    db = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read DATA_FILE (${targetFile}): ${error.message}`);
  }
  if (!Array.isArray(db.users)) {
    throw new Error('The data file has no valid users collection.');
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Administrator email is required.');
  }

  validateAdminPassword(password);

  const matchingUsers = db.users.filter((user) => String(user.email || '').trim().toLowerCase() === normalizedEmail);
  if (matchingUsers.length === 0) {
    throw new Error('No unique administrator account matched that email. No data was changed.');
  }
  if (matchingUsers.length > 1) {
    throw new Error('No unique administrator account matched that email. No data was changed.');
  }

  const user = matchingUsers[0];
  if (user.role !== 'admin') {
    throw new Error('The matched account is not an administrator. No data was changed.');
  }

  user.password = await bcrypt.hash(password, 12);
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  const timestamp = now();
  user.updatedAt = timestamp;

  db.passwordResets = (db.passwordResets || []).filter((reset) => reset.userId !== user.id && reset.userId !== user._id);
  db.audits ||= [];
  db.audits.unshift({
    id: crypto.randomUUID(),
    actor: user.id || user._id,
    action: 'account.password_recovered',
    record: user.id || user._id,
    visibility: 'admin_only',
    date: timestamp,
  });

  const temporary = `${targetFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, targetFile);

  return {
    ok: true,
    userId: user.id || user._id,
    tokenVersion: user.tokenVersion,
  };
}

export async function main() {
  const persistence = resolvePersistenceConfig(process.env);

  if (persistence.mode === 'postgres') {
    throw new Error('PostgreSQL persistence mode is not supported by this password recovery utility.');
  }

  let email = String(process.env.ADMIN_RESET_EMAIL || '').trim().toLowerCase();
  let password = process.env.ADMIN_RESET_PASSWORD;

  if (!email || !password) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (!email) {
        const rawEmail = await rl.question('Existing administrator email: ');
        email = String(rawEmail || '').trim().toLowerCase();
      }
    } finally {
      rl.close();
    }

    if (!email) {
      throw new Error('Administrator email is required.');
    }

    if (!password) {
      password = await readHidden('New password (14+ characters, mixed case, number, symbol): ');
      const confirmation = await readHidden('Confirm new password: ');
      if (password !== confirmation) {
        throw new Error('Passwords do not match. No data was changed.');
      }
    }
  }

  validateAdminPassword(password);

  if (persistence.mode === 'mongodb') {
    const client = new MongoClient(persistence.connectionString, {
      maxPoolSize: 1,
      serverSelectionTimeoutMS: 10_000,
    });
    try {
      await client.connect();
      const db = client.db(persistence.dbName);
      await resetAdminPasswordInMongo(db, { email, password });
      console.log(`Password updated for ${email}. Existing sessions for this account were invalidated.`);
    } finally {
      await client.close().catch(() => {});
    }
  } else {
    await resetAdminPasswordInJson(dataFile, { email, password });
    console.log(`Password updated for ${email}. Existing sessions for this account were invalidated.`);
  }
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
