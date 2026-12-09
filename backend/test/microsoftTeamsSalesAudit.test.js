const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { collect, encrypt } = require('../../scripts/audit-sales-team.cjs');
test('Sales audit reads projected team membership without accessing emails, credentials or write methods', async () => {
  const team = { _id: 'sales-id', name: 'Fixture Sales', members: ['sales-user', 'mismatch'], manager: 'manager' };
  const users = [{ _id: 'sales-user', name: 'Fixture Sales User', teamId: 'sales-id', role: 'sales', isActive: true },
    { _id: 'mismatch', name: 'Fixture Ops User', teamId: 'ops-id', role: 'operations', isActive: true },
    { _id: 'manager', name: 'Fixture Manager', teamId: 'sales-id', role: 'manager', isActive: true }];
  const db = { collection(name) { assert.ok(['teams','users'].includes(name)); return { find(filter, options) {
    assert.ok(options.projection); assert.equal(options.projection.password, undefined); assert.equal(options.projection.email, undefined);
    const rows = name === 'teams' ? [team] : users;
    return { sort() { return this; }, limit() { return this; }, maxTimeMS(n) { assert.equal(n, 10000); return this; }, async toArray() { return rows; } };
  } }; } };
  const report = await collect(db), found = report.candidates[0];
  assert.equal(report.readOnly, true); assert.equal(found.teamId, 'sales-id'); assert.equal(found.members.length, 2);
  assert.equal(found.members[0].eligibleForStrictSalesReport, true); assert.equal(found.members[1].eligibleForStrictSalesReport, false);
  assert.equal(found.leadership[0].includedByDefault, false);
});
test('audit output is encrypted for only the operator key, with authenticated ciphertext', () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pub = Buffer.from(keys.publicKey.export({ format: 'pem', type: 'spki' })).toString('base64');
  const report = { name: 'PRIVATE_FIXTURE_NAME' }, envelope = encrypt(report, pub);
  assert.ok(!JSON.stringify(envelope).includes(report.name));
  const secret = crypto.privateDecrypt({ key: keys.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(envelope.encryptedKey, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', secret, Buffer.from(envelope.nonce, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString()), report);
  assert.throws(() => encrypt(report, 'invalid'));
});
test('read-only audit operation cannot enter any production storage/migration operation', () => {
  const fs = require('node:fs'), path = require('node:path');
  const yaml = fs.readFileSync(path.join(__dirname,'../../.github/workflows/production-diagnostics.yml'),'utf8');
  assert.equal((yaml.match(/if: inputs\.operation != 'diagnostics' && inputs\.operation != 'quick-diagnostics' && inputs\.operation != 'teams-sales-audit'/g)||[]).length,2);
  const script = fs.readFileSync(path.join(__dirname,'../../scripts/audit-sales-team.cjs'),'utf8');
  assert.ok(!/\.(?:insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|createIndex|bulkWrite|save)\s*\(/.test(script));
  assert.ok(script.includes('TEAM_AUDIT_ENCRYPTED=')); assert.ok(!script.includes('console.log(report)'));
});
