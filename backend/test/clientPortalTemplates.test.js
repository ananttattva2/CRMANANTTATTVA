const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('portal templates are isolated by applicant and data category and all downloads exist', async () => {
  const { getPortalDataTemplates } = await import('../../frontend/src/utils/clientPortalTemplates.mjs');
  const files = new Set();
  for (const [applicant, purchase, sales] of [['Brand Owner', 1, 1], ['Importer', 2, 2], ['Producer', 1, 2]]) {
    for (const [kind, count] of [['purchase', purchase], ['sales', sales]]) {
      const templates = getPortalDataTemplates(applicant, kind);
      assert.equal(templates.length, count);
      for (const template of templates) {
        assert.equal(decodeURIComponent(template.url), `/templates/cpcb/${template.filename}`);
        assert.ok(template.filename.startsWith(applicant));
        const bytes = fs.readFileSync(path.resolve(__dirname, '../../frontend/public', decodeURIComponent(template.url).slice(1)));
        assert.equal(bytes.subarray(0, 4).toString('hex'), '504b0304');
        files.add(template.filename);
      }
    }
  }
  assert.equal(files.size, 9);
  assert.equal(getPortalDataTemplates('Brand-Owner', 'sales').length, 1);
  assert.equal(getPortalDataTemplates('Producer (Small & Micro)', 'sales').length, 2);
  assert.deepEqual(getPortalDataTemplates('PIBO', 'sales'), []);
  assert.deepEqual(getPortalDataTemplates('Recycler', 'purchase'), []);
  assert.deepEqual(getPortalDataTemplates('', 'purchase'), []);
  assert.deepEqual(getPortalDataTemplates('Importer', 'po'), []);
});
