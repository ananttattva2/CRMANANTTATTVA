#!/usr/bin/env node
// Proposed operator command only. Never called by CRM startup or a test runner.
async function main(args = process.argv.slice(2)) {
  if (args.join(' ') !== '--check' && args.join(' ') !== '--create --approved') throw new Error('Use --check or the separately approved --create --approved operation');
  require('../config/loadEnv')();
  const mongoose = require('mongoose');
  mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
  const { uri, dbName } = require('../config/mongoConfig').mongoConfig();
  try {
    await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000, maxPoolSize: 2 });
    const models = require('../models/TeamsIntegration');
    if (args[0] === '--create') for (const model of Object.values(models)) { await model.createCollection(); await model.createIndexes(); }
    await require('../services/microsoftTeams/storage').checkIndexes(models);
    console.log(JSON.stringify({ teamsIndexes: 'ready', operation: args[0] === '--check' ? 'read-only check' : 'approved Teams-only index creation' }));
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('TEAMS_INDEX_OPERATION_FAILED'); process.exitCode = 1; });
module.exports = { main };
