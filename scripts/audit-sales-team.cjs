// Read-only native-driver audit. No CRM models, scheduler, indexes or writes.
// Staff details leave this process only in an encrypted envelope for the operator.
const { createRequire } = require('node:module');
const path = require('node:path');
const crypto = require('node:crypto');
async function collect(db) {
  const teams = await db.collection('teams').find({ name: /sales/i }, { projection: { _id: 1, name: 1, crmTeamId: 1, members: 1, manager: 1, operationHead: 1 } }).sort({ name: 1 }).limit(21).maxTimeMS(10000).toArray();
  if (teams.length > 20) throw Error('Too many candidates');
  const ids = teams.map(row => row._id), memberIds = teams.flatMap(row => [...(row.members || []), row.manager, row.operationHead]).filter(Boolean);
  const users = await db.collection('users').find({ $or: [{ _id: { $in: memberIds } }, { teamId: { $in: ids } }] },
    { projection: { _id: 1, name: 1, role: 1, isActive: 1, teamId: 1, team: 1 } }).sort({ name: 1 }).limit(2001).maxTimeMS(10000).toArray();
  if (users.length > 2000) throw Error('Too many members');
  const str = value => String(value || '');
  return { readOnly: true, capturedAt: new Date().toISOString(), candidates: teams.map(team => ({
    name: team.name, teamId: str(team._id), crmTeamId: team.crmTeamId || null,
    members: users.filter(user => (team.members || []).some(value => str(value) === str(user._id))).map(user => ({
      id: str(user._id), name: user.name, role: user.role, active: user.isActive !== false,
      primaryTeamId: str(user.teamId), primaryTeamName: user.team || '',
      eligibleForStrictSalesReport: user.isActive !== false && str(user.teamId) === str(team._id)
    })),
    leadership: users.filter(user => [team.manager, team.operationHead].filter(Boolean).some(value => str(value) === str(user._id)))
      .map(user => ({ id: str(user._id), name: user.name, role: user.role, assignment: str(team.manager) === str(user._id) ? 'manager' : 'operationHead', includedByDefault: false })),
    primaryOnlyUsers: users.filter(user => str(user.teamId) === str(team._id) && !(team.members || []).some(value => str(value) === str(user._id)))
      .map(user => ({ id: str(user._id), name: user.name, role: user.role, includedByDefault: false }))
  })) };
}
function encrypt(value, publicKeyB64) {
  const key = crypto.createPublicKey(Buffer.from(publicKeyB64 || '', 'base64'));
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) throw Error('Invalid audit public key');
  const secret = crypto.randomBytes(32), nonce = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', secret, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const encryptedKey = crypto.publicEncrypt({ key, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, secret);
  secret.fill(0);
  return Object.fromEntries(Object.entries({ encryptedKey, nonce, tag: cipher.getAuthTag(), ciphertext }).map(([name, bytes]) => [name, bytes.toString('base64')]));
}
async function main() {
  const root = path.resolve(process.argv[2]), backend = path.join(root, 'backend');
  const appRequire = createRequire(path.join(backend, 'package.json'));
  const pub = process.argv[3];
  // Validate the public key before opening a database connection.
  encrypt({ validationOnly: true }, pub);
  appRequire('dotenv').config({ path: path.join(backend, '.env'), quiet: true });
  const config = require(path.join(backend, 'src/config/mongoConfig')).mongoConfig();
  const { MongoClient } = appRequire('mongoose').mongo;
  const client = new MongoClient(config.uri, { authSource: config.authSource, maxPoolSize: 1, connectTimeoutMS: 10000,
    serverSelectionTimeoutMS: 10000, appName: 'CRM-Sales-Team-ReadOnly-Audit' });
  try {
    await client.connect();
    const report = await collect(client.db(config.dbName));
    console.log('TEAM_AUDIT_ENCRYPTED=' + JSON.stringify(encrypt(report, pub)));
    console.log('TEAM_AUDIT_READ_ONLY_COMPLETE');
  } finally { await client.close(); }
}
if (require.main === module) main().catch(() => { console.error('TEAM_AUDIT_FAILED'); process.exitCode = 1; });
module.exports = { collect, encrypt };
