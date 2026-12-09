const { startLeadOwnershipAndEmailScheduler } = require('./services/leadOwnershipAndEmailWorkflow');
const { runConsentExpiryReminders, startConsentExpiryReminderScheduler } = require('./services/consentExpiryReminders');
require('./config/loadEnv')();
const { startLegalSlaReminderScheduler } = require('./services/legalSlaReminders');
const { safeMongoError } = require('./config/mongoConfig');
const { singleFlight } = require('./config/databaseReadiness');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const mongoose = require('mongoose');
const { cacheInvalidationPlugin, writeInvalidation } = require('./services/crmCacheInvalidation');
mongoose.plugin(cacheInvalidationPlugin);
const { invalidateDashboardReads } = require('./services/dashboardReadModel');
const { getCrmCache } = require('./services/crmCache');
const { cacheStatus, getClient } = require('./services/redisStore');
const connectDB = require('./config/db');
const authRoutes = require('./routes/auth');
const { startStaffLicenseScheduler } = require('./services/staffLicenses');
const leadRoutes = require('./routes/leads');
const clientRoutes = require('./routes/clients');
const quotationRoutes = require('./routes/quotations');
const proformaInvoiceRoutes = require('./routes/proformaInvoices');
const annualReturnRoutes = require('./routes/annualReturns');
const notificationRoutes = require('./routes/notifications');
const assetRoutes = require('./routes/assets');
const teamRoutes = require('./routes/teams');
const calendarItemRoutes = require('./routes/calendarItems');
const supportTicketRoutes = require('./routes/supportTickets');
const internalTicketRoutes = require('./routes/internalTickets');
const activityLogRoutes = require('./routes/activityLogs');
const complianceIntegrationRoutes = require('./routes/complianceIntegration');
const purchaseOrderRoutes = require('./routes/purchaseOrders');
const purchaseProofRoutes = require('./routes/purchaseProofs');
const healthReportAssignmentRoutes = require('./routes/healthReportAssignments');
const salesMisRoutes = require('./routes/salesMis');
const dashboardInsightsRoutes = require('./routes/dashboardInsights');
const documentRoutes = require('./routes/documents');
const { startPendingApprovalReminderScheduler } = require('./services/pendingApprovalNotifications');
const { runApprovedQuotationPoReminders, startApprovedQuotationPoReminderScheduler } = require('./services/approvedQuotationPoReminders');
const { runPostPoApprovalReminders, startPostPoApprovalReminderScheduler } = require('./services/postPoApprovalReminders');
const { runWeeklyPendingQuotationDigest } = require('./services/weeklyPendingQuotationDigest');
const { runClientComplianceCorrectionReminders, startClientComplianceCorrectionReminderScheduler } = require('./services/clientComplianceCorrectionReminders');
const { startClientOnboardingReminderScheduler, runClientOnboardingReminders } = require('./services/clientOnboardingReminders');
const { startLeadWorkflowReminderScheduler } = require('./services/leadWorkflowReminders');
const { startStaffOnboardingWorkflowScheduler } = require('./services/staffOnboardingWorkflow');
const { startLeadServiceApprovalReminderScheduler, runLeadServiceApprovalReminders } = require('./services/leadServiceApprovalReminders');
const { startProvisionalLeadClosureScheduler } = require('./services/provisionalLeadClosureWorkflow');
const { startTemporaryAssignmentReminderScheduler } = require('./services/temporaryLeadAssignmentReminders');
const { runPurchaseOrderWorkflowReminders, startPurchaseOrderWorkflowReminderScheduler } = require('./services/purchaseOrderWorkflowReminders');
const { applyKnownDataCorrections } = require('./services/knownDataCorrections');
const { pauseExistingPendingClientApprovalTimers } = require('./services/clientReviewReminderLifecycle');
const { runArComplianceApprovalNotificationBackfill } = require('./services/arComplianceNotificationBackfill');
const { backfillDirectSuperAdminQuotationApprovals } = require('./services/quotationApprovalBackfill');

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception', err);
});

process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection', err);
});

const app = express();
// Nginx is a local reverse proxy; trust only loopback when resolving client IPs.
app.set('trust proxy', 'loopback');
const configuredOrigins = [
  process.env.CLIENT_ORIGIN,
  process.env.CLIENT_URLS
]
  .filter(Boolean)
  .join(',');

const allowedOrigins = configuredOrigins
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const productionOrigins = [
  'https://crmananttattva.vercel.app'
];

for (const origin of productionOrigins) {
  if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin);
}

app.use(cors({
  origin: (origin, callback) => callback(
    null,
    !origin || allowedOrigins.includes(origin) || /\.vercel\.app$/.test(origin)
  )
}));
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '12mb' }));
app.use('/api', writeInvalidation);
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && /^\/api\/(clients|leads|teams|dashboard-insights|pending-approvals)(?:\/|$)/.test(req.originalUrl)) {
    res.on('finish', () => { if (res.statusCode < 400) invalidateDashboardReads(); });
  }
  next();
});

let schedulerStarted = false;
let dbReady;
let dbInitialized = false;
const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

const connectAndStartServices = singleFlight(function () {
  dbInitialized = false;
  dbReady = connectDB().then(() => { dbInitialized = true; });
  dbReady.then(async () => {
    await applyKnownDataCorrections().catch((error) => console.error('Known CRM data correction failed', error));
    await pauseExistingPendingClientApprovalTimers().catch((error) => console.error('Pending client reminder reconciliation failed', error));
    // Deliver any Manager-approved AR handoffs created before decision
    // notifications were introduced. The backfill is idempotent per review.
    await runArComplianceApprovalNotificationBackfill().catch((error) => console.error('AR Compliance notification backfill failed', error));
    // Quotations created before direct Super Admin routing are migrated once
    // and then recovered into the read-optimised PendingApproval index on read.
    await backfillDirectSuperAdminQuotationApprovals().catch((error) => console.error('Quotation approval backfill failed', error));
    // Run once on every deployment/startup so legacy RED records immediately
    // receive their fresh 24-hour recovery window and email notification.
    await runClientComplianceCorrectionReminders().catch((error) => console.error('Compliance correction startup scan failed', error));
    invalidateDashboardReads();
    await getCrmCache().invalidate();
    getClient();
    // Persistent interval schedulers must never run inside short-lived serverless
    // function instances. Their work is handled by explicit cron endpoints.
    if (!schedulerStarted && !isServerlessRuntime) {
      startStaffLicenseScheduler();
      startLeadOwnershipAndEmailScheduler();
      startConsentExpiryReminderScheduler();
      startPendingApprovalReminderScheduler();
      startClientComplianceCorrectionReminderScheduler();
      startClientOnboardingReminderScheduler();
      startLeadWorkflowReminderScheduler();
      startStaffOnboardingWorkflowScheduler();
      startLeadServiceApprovalReminderScheduler();
      startProvisionalLeadClosureScheduler();
      startTemporaryAssignmentReminderScheduler();
      startPurchaseOrderWorkflowReminderScheduler();
      startApprovedQuotationPoReminderScheduler();
      startPostPoApprovalReminderScheduler();
      startLegalSlaReminderScheduler();
      require('./services/clientUploadReviewNotifications').startClientUploadReviewScheduler();
      schedulerStarted = true;
    }
  }).catch(error => console.error('CRM startup services failed', safeMongoError(error)));
  return dbReady;
});

connectAndStartServices().catch((err) => {
  console.error('Database startup failed', safeMongoError(err));
});

app.use('/api', async (req, res, next) => {
  try {
    if (!dbInitialized || mongoose.connection.readyState !== 1 || connectAndStartServices.isPending()) {
      await connectAndStartServices();
    }
  } catch (err) {
    return res.status(503).json({
      error: 'Database unavailable. Please check MongoDB Atlas connection.',
      code: 'DATABASE_UNAVAILABLE'
    });
  }
  return next();
});

app.get('/api/health', (req, res) => res.json({
  ok: true,
  database: mongoose.connection.readyState === 1 ? 'connected' : 'unavailable',
  cache: cacheStatus(),
  release: String(process.env.DEPLOY_COMMIT || process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12) || undefined
}));

app.get('/api/internal/client-upload-review-reminders', async (req, res) => {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret || String(req.get('authorization') || '').trim() !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized cron request' });
  try { res.json({ ok: true, ...await require('./services/clientUploadReviewNotifications').runClientUploadReviewReminders() }); }
  catch { res.status(500).json({ error: 'Review reminders failed' }); }
});

app.get('/api/internal/post-po-approval-reminders', async (req, res) => {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (String(req.get('authorization') || '').trim() !== `Bearer ${secret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...await runPostPoApprovalReminders({ dryRun: req.query.dryRun === 'true' }) }); }
  catch (error) { return res.status(500).json({ ok: false, error: 'Post-approval reminder scan failed' }); }
});

app.get('/api/internal/consent-expiry-reminders', async (req, res) => {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret) return res.status(503).json({ ok:false, error:'CRON_SECRET is not configured' });
  if (String(req.get('authorization') || '') !== `Bearer ${secret}`) return res.status(401).json({ ok:false, error:'Unauthorized cron request' });
  try { return res.json({ ok:true, ...await runConsentExpiryReminders() }); }
  catch (error) { return res.status(500).json({ ok:false, error:'Consent reminder run failed' }); }
});

app.get('/api/internal/client-onboarding-reminders', async (req, res) => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authorization = String(req.get('authorization') || '').trim();
  if (!cronSecret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runClientOnboardingReminders()) }); }
  catch (error) { return res.status(500).json({ ok: false, error: error.message || 'Reminder run failed' }); }
});
app.get('/api/internal/approved-quotation-po-reminders', async (req, res) => {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (String(req.get('authorization') || '').trim() !== `Bearer ${secret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runApprovedQuotationPoReminders({ dryRun: req.query.dryRun === 'true' })) }); }
  catch (error) { console.error('Approved quotation PO reminders failed', { name: error.name, code: error.code });return res.status(500).json({ ok: false, error: 'Unable to run quotation PO reminders' }); }
});
app.get('/api/internal/weekly-pending-quotation-digest', async (req, res) => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authorization = String(req.get('authorization') || '').trim();
  if (!cronSecret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runWeeklyPendingQuotationDigest()) }); }
  catch (error) {
    console.error('Weekly pending quotation digest failed', error);
    return res.status(500).json({ ok: false, error: error.message || 'Weekly quotation digest failed' });
  }
});
app.get('/api/internal/lead-service-approval-reminders', async (req, res) => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authorization = String(req.get('authorization') || '').trim();
  if (!cronSecret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runLeadServiceApprovalReminders()) }); }
  catch (error) { return res.status(500).json({ ok: false, error: error.message || 'Service approval reminder run failed' }); }
});
app.get('/api/internal/client-compliance-correction-reminders', async (req, res) => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authorization = String(req.get('authorization') || '').trim();
  if (!cronSecret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runClientComplianceCorrectionReminders()) }); }
  catch (error) { return res.status(500).json({ ok: false, error: error.message || 'Compliance correction reminder run failed' }); }
});
app.get('/api/internal/purchase-order-workflow-reminders', async (req, res) => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authorization = String(req.get('authorization') || '').trim();
  if (!cronSecret) return res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured' });
  if (authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ ok: false, error: 'Unauthorized cron request' });
  try { return res.json({ ok: true, ...(await runPurchaseOrderWorkflowReminders()) }); }
  catch (error) {
    console.error('Purchase Order workflow reminder run failed', error);
    return res.status(500).json({ ok: false, error: error.message || 'Purchase Order reminder run failed' });
  }
});
app.get('/api/cache/revision', require('./middleware/auth').requireAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ revision: await getCrmCache().revision(), ...cacheStatus() });
});

  app.use('/api/client-portal', require('./routes/clientPortal'));
  app.use('/api/auth', authRoutes);
  app.use('/api/assets', assetRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/quotations', quotationRoutes);
app.use('/api/data-exports', require('./routes/dataExports'));
app.use('/api/proforma-invoices', proformaInvoiceRoutes);
app.use('/api/annual-returns', annualReturnRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/calendar-items', calendarItemRoutes);
app.use('/api/support-tickets', supportTicketRoutes);
app.use('/api/internal-tickets', internalTicketRoutes);
app.use('/api/activity-logs', activityLogRoutes);
app.use('/api/integrations/compliance', complianceIntegrationRoutes);
app.use('/api/integrations/microsoft-teams', require('./routes/microsoftTeams'));
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/purchase-proofs', purchaseProofRoutes);
app.use('/api/health-report-assignments', healthReportAssignmentRoutes);
app.use('/api/sales-mis', salesMisRoutes);
app.use('/api/dashboard-insights', dashboardInsightsRoutes);
app.use('/api/documents', documentRoutes);

app.get('/', (req, res) => res.send({
  ok: true,
  env: process.env.NODE_ENV,
  release: String(process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12) || undefined
}));

const PORT = process.env.PORT || 4000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
}

module.exports = app;
