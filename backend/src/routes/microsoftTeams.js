const router = require('express').Router();
const multer = require('multer');
const { requireAuth, requireRoles } = require('../middleware/auth');
const { requireTeamsWorker } = require('../services/microsoftTeams/entraAuth');
const controller = require('../controllers/microsoftTeamsController');
const administrators = requireRoles(['admin', 'superadmin']);
// Dedicated Entra application role; never a CRM JWT or an anonymous webhook.
router.post('/worker/claim', requireTeamsWorker, controller.workerClaim);
router.post('/worker/ack', requireTeamsWorker, controller.workerAck);
router.post('/worker/respond', requireTeamsWorker, controller.workerRespond);
router.use(requireAuth);
router.get('/', controller.overview);
router.put('/config', administrators, controller.saveConfig);
router.put('/identities', requireRoles(['superadmin']), controller.mapIdentity);
router.post('/preview', administrators, controller.preview);
router.get('/reports/:id', controller.readReport);
router.get('/documents/:id', controller.downloadDocument);
router.get('/approvals/:id', administrators, controller.readApproval);
router.post('/quotations/:id/request', administrators, controller.manualApproval);
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 8 * 1024 * 1024, fields: 0 } }).single('file');
router.post('/documents/department/:department', (req, res, next) => {
  upload(req, res, error => error ? res.status(400).json({ error: 'ONE_SUPPORTED_DOCUMENT_MAXIMUM_8_MB' }) : next());
}, controller.uploadDocument);
module.exports = router;
