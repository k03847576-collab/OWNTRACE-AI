import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import readline from 'node:readline/promises';

const dataFile = path.resolve(process.env.DATA_FILE || './data/db.json');

function readHidden(prompt) {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) throw new Error('Run this command in an interactive terminal so the password can be entered privately.');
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
        if (char === '\u007f' || char === '\b') { value = value.slice(0, -1); process.stdout.write('\b \b'); continue; }
        if (char >= ' ') { value += char; process.stdout.write('*'); }
      }
    };
    process.stdin.on('data', onData);
  });
}

async function main() {
  if (!fs.existsSync(dataFile)) throw new Error(`Data file not found: ${dataFile}.`);
  let db;
  try { db = JSON.parse(fs.readFileSync(dataFile, 'utf8')); }
  catch (error) { throw new Error(`Could not read DATA_FILE (${dataFile}): ${error.message}`); }
  if (!Array.isArray(db.users)) throw new Error('The data file has no valid users collection.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let email;
  try { email = (await rl.question('Existing administrator email: ')).trim().toLowerCase(); }
  finally { rl.close(); }
  const admins = db.users.filter(user => user.role === 'admin' && String(user.email || '').toLowerCase() === email);
  if (admins.length !== 1) throw new Error('No unique administrator account matched that email. No data was changed.');
  const password = await readHidden('New password (14+ characters, mixed case, number, symbol): ');
  const confirmation = await readHidden('Confirm new password: ');
  if (password.length < 14 || Buffer.byteLength(password, 'utf8') > 72 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) throw new Error('Password must be 14–72 bytes and include lowercase, uppercase, a number, and a symbol.');
  if (password !== confirmation) throw new Error('Passwords do not match. No data was changed.');
  const user = admins[0];
  user.password = await bcrypt.hash(password, 12);
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  db.passwordResets = (db.passwordResets || []).filter(reset => reset.userId !== user.id);
  db.audits ||= [];
  db.audits.unshift({ id: crypto.randomUUID(), actor: user.id, action: 'account.password_recovered', record: user.id, date: new Date().toISOString() });
  const temporary = `${dataFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, dataFile);
  console.log(`Password updated for ${email}. Existing sessions for this account were invalidated.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
