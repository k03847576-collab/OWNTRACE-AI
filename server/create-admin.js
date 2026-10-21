import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import readline from 'node:readline/promises';

const dataFile = path.resolve(process.env.DATA_FILE || './data/db.json');

function readHidden(prompt) {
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
      for (const input of chunk.toString('utf8')) {
        if (input === '\u0003') return finish(new Error('Cancelled.'));
        if (input === '\r' || input === '\n') return finish();
        if (input === '\u007f' || input === '\b') {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
          continue;
        }
        if (input >= ' ') {
          value += input;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('data', onData);
  });
}

async function main() {
  if (!fs.existsSync(dataFile)) {
    throw new Error(`Data file not found: ${dataFile}. Start the app once to initialize its local demo store, then retry.`);
  }

  let db;
  try {
    db = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read DATA_FILE (${dataFile}): ${error.message}`);
  }
  if (!Array.isArray(db.users)) throw new Error('The data file has no valid users collection.');
  if (db.users.some((user) => user.role === 'admin')) {
    throw new Error('An administrator already exists. Ask an existing administrator to grant access; this bootstrap only creates the first admin.');
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (question) => rl.question(question);
  try {
    const email = (await ask('Administrator email: ')).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    if (db.users.some((user) => user.email.toLowerCase() === email)) throw new Error('An account already uses that email.');
    const name = (await ask('Administrator name: ')).trim();
    if (name.length < 2 || name.length > 80) throw new Error('Name must be between 2 and 80 characters.');
    rl.close();

    const password = await readHidden('Password (minimum 14 characters): ');
    const confirmation = await readHidden('Confirm password: ');
    if (password.length < 14) throw new Error('Choose a password with at least 14 characters.');
    if (password !== confirmation) throw new Error('Passwords do not match.');

    db.users.push({
      id: crypto.randomUUID(),
      name,
      email,
      password: await bcrypt.hash(password, 12),
      role: 'admin',
      orgId: null,
      tokenVersion: 0,
      createdAt: new Date().toISOString(),
    });
    fs.writeFileSync(dataFile, JSON.stringify(db, null, 2), { mode: 0o600 });
    console.log(`Administrator account created for ${email}. The password was not stored in command history.`);
  } finally {
    rl.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
