import { randomBytes, createHash } from 'node:crypto';

const [rawEmail, rawOrigin] = process.argv.slice(2);
if (!rawEmail || !rawOrigin) {
  console.error('Usage: node scripts/create-invite.mjs <email> <adminOrigin>');
  process.exit(1);
}

const email = rawEmail.trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Invalid email address');
  process.exit(1);
}

const origin = rawOrigin.trim().replace(/\/+$/, '');
const token = randomBytes(32).toString('base64url');
const tokenHash = createHash('sha256').update(token).digest('hex');
const now = new Date();
const expires = new Date(now.getTime() + 48 * 60 * 60 * 1000);
const sql = (s) => "'" + s.replace(/'/g, "''") + "'";

const insert =
  'INSERT INTO invites (token_hash, email, expires_at, created_at, created_by) VALUES (' +
  [tokenHash, email, expires.toISOString(), now.toISOString(), 'setup'].map(sql).join(', ') +
  ')';

console.log('Invite link (valid 48 hours, one use):\n' + origin + '/invite?token=' + token + '\n');
console.log('Run this to register the invite:\n');
console.log('npx wrangler d1 execute DB --remote --command "' + insert.replace(/"/g, '\\"') + '"');
