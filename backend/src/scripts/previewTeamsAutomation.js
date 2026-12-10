#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const { reportCard, approvalCard } = require('../services/microsoftTeams/cards');
async function main(args = process.argv.slice(2)) {
  if (args.length !== 4 || args[0] !== '--scenario' || !['report', 'approval', 'webhook'].includes(args[1]) || args[2] !== '--output') throw new Error('Use --scenario report|approval|webhook --output NEW_FILE.json');
  const date = '2026-12-09';
  const card = args[1] !== 'approval'
    ? reportCard({ _id: '000000000000000000000000', date, snapshot: { name: 'Sales — SIMULATED DATA', metrics: { 'Example leads (not runtime data)': 2 } } }, true)
    : approvalCard({ _id: '000000000000000000000000', expiresAt: new Date('2026-12-10T03:30:00Z') }, { quotationNumber: 'TEST-ONLY', companyName: 'SIMULATED COMPANY', grandTotal: 100, status: 'SIMULATED' }, true);
  await fs.writeFile(path.resolve(args[3]), JSON.stringify({ previewOnly: true, noDelivery: true, card, ...(args[1] === 'webhook' ? { webhookPayload: JSON.parse(require('../services/microsoftTeams/webhook').payload(card)) } : {}) }, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ preview: 'created', scenario: args[1], sent: false }));
}
if (require.main === module) main().catch(() => { console.error('INVALID_OR_EXISTING_PREVIEW_OUTPUT'); process.exitCode = 1; });
module.exports = { main };
