const test = require('node:test'), assert = require('node:assert/strict');
const { reportCard } = require('../src/services/microsoftTeams/cards');
const { payload } = require('../src/services/microsoftTeams/webhook');
const { salesReportCard } = require('../src/services/microsoftTeams/salesReportCard');
const report = { _id: '507f1f77bcf86cd799439011', department: 'sales', date: '2026-12-10', snapshot: { department: 'sales', metrics: {
  'Staff in department': 6, 'Leads created in period': 1, 'Closed leads created in period': 0, 'Cold leads created': 0,
  'Quotations created': 2, 'Approved quotations created': 2, 'Pending quotations created': 0, 'Recorded activity actions': 320,
  'Client Masters created': 0, 'Pending Client Masters created': 0, 'Tickets created or assigned': 0, 'Open tickets in period': 0,
  'Invoices created': 0, 'Issued invoice total INR': 0 }, staff: Array.from({ length: 6 }, (_, i) => ({ id: 'fixture-' + i, name: 'Employee ' + i,
    leads: i === 0 ? 1 : 0, closedLeads: 0, coldLeads: 0, clients: 0, pendingClients: 0, quotations: i === 0 ? 2 : 0, approvedQuotations: i === 0 ? 2 : 0,
    pendingQuotations: 0, invoices: 0, issuedInvoiceTotal: 0, tickets: 0, openTickets: 0, actions: i === 0 ? 320 : 0, activeSeconds: 3600 })) } };
function walk(node, result = []) { if (!node || typeof node !== 'object') return result; result.push(node); for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(item => walk(item, result)); else if (value && typeof value === 'object') walk(value, result); return result; }
test('Sales native card has KPI sections and all six actual employee rows with expandable details', () => {
  const card = reportCard(report, false), nodes = walk(card);
  assert.equal(card.version, '1.4'); assert.equal(card.msteams.width, 'Full');
  for (const row of report.snapshot.staff) assert.ok(nodes.some(node => node.text === row.name));
  const details = nodes.filter(node => node.type === 'Action.ToggleVisibility'); assert.equal(details.length, 6);
  assert.equal(new Set(details.map(node => node.targetElements[0])).size, 6);
  for (const action of details) assert.ok(nodes.some(node => node.id === action.targetElements[0] && node.isVisible === false));
  assert.ok(nodes.some(node => node.text?.includes('Showing 6 of 6')));
  assert.ok(nodes.some(node => node.text?.includes('not payment received')));
  assert.ok(Buffer.byteLength(payload(card)) < 24576);
});
test('zero metrics stay zero; absent historical employee metrics are not fabricated', () => {
  const card = salesReportCard({ ...report, snapshot: { ...report.snapshot, staff: [{ name: 'Legacy row', leads: 0, actions: 0 }] } }, false);
  const body = JSON.stringify(card); assert.ok(body.includes('Not available')); assert.ok(body.includes('INR 0')); assert.ok(body.includes('Leads 0'));
});
test('card text escapes names and never copies emails, IPs, customer documents or private payload fields', () => {
  const row = { ...report.snapshot.staff[0], name: '[Employee](https://evil.test) <script>', email: 'secret@example.test', ip: '127.0.0.99', customerDocument: 'private-client.pdf' };
  const card = salesReportCard({ ...report, snapshot: { ...report.snapshot, staff: [row] } }, true), text = JSON.stringify(card);
  assert.ok(card.body[0].text.startsWith('[TEST]')); assert.ok(text.includes('\\['));
  for (const value of [row.email, row.ip, row.customerDocument]) assert.ok(!text.includes(value));
  assert.ok(!walk(card).some(node => ['Action.Submit', 'Action.Execute'].includes(node.type)));
});
test('large department cards remain within limit and explicitly disclose any omitted rows', () => {
  const card = salesReportCard({ ...report, snapshot: { ...report.snapshot, staff: Array.from({ length: 80 }, (_, i) => ({ ...report.snapshot.staff[0], name: 'Long employee name ' + i + 'x'.repeat(120) })) } }, false);
  assert.ok(Buffer.byteLength(payload(card)) < 24576);
  assert.ok(walk(card).some(node => node.text?.includes('of 80 employees')));
});
test('non-Sales report cards retain their existing format', () => {
  const card = reportCard({ ...report, department: 'operations', snapshot: { ...report.snapshot, department: 'operations', name: 'Operations' } }, false);
  assert.equal(card.body[1].type, 'FactSet');
});

test('employee quotation and invoice details come from actual owner fields and reconcile with team totals', async t => {
  const query = rows => ({ select(fields) { this.fields = fields; return this; }, maxTimeMS() { return this; }, lean: async () => rows });
  const users = [{ _id: 'one', name: 'Sales One', role: 'sales', team: 'Sales', isActive: true }, { _id: 'two', name: 'Sales Two', role: 'sales', team: 'Sales', isActive: true }];
  t.mock.method(require('../src/models/User'), 'find', () => query(users));
  t.mock.method(require('../src/models/Team'), 'find', () => query([]));
  for (const name of ['UserSession', 'AuditLog', 'TemporaryLead', 'Client', 'SupportTicket']) t.mock.method(require('../src/models/' + name), 'find', () => query([]));
  t.mock.method(require('../src/models/Lead'), 'find', () => query([{ createdBy: 'one', generatedForUser: 'two', status: 'Closed' }]));
  const quotes = [{ createdBy: 'one', status: 'approved' }, { createdBy: 'two', status: 'submitted' }];
  const invoices = [{ createdBy: 'one', status: 'issued', grandTotal: 1500 }, { createdBy: 'two', status: 'draft', grandTotal: 999 }, { createdBy: 'two', status: 'issued', grandTotal: 2500 }];
  for (const [name, rows] of [['Quotation', quotes], ['ProformaInvoice', invoices]]) t.mock.method(require('../src/models/' + name), 'find', filter => {
    assert.deepEqual(filter.createdBy.$in, ['one', 'two']);
    return { ...query(rows), select(fields) { assert.ok(fields.split(' ').includes('createdBy')); return this; } };
  });
  const { departmentSnapshot, reportBytes } = require('../src/services/microsoftTeams/reports');
  const snapshot = await departmentSnapshot({ key: 'sales', name: 'Sales' }, '2026-12-10');
  const one = snapshot.staff.find(row => row.id === 'one'), two = snapshot.staff.find(row => row.id === 'two');
  assert.equal(one.leads, 0); assert.equal(two.leads, 1); assert.equal(two.closedLeads, 1);
  assert.equal(one.quotations, 1); assert.equal(one.approvedQuotations, 1); assert.equal(two.pendingQuotations, 1);
  assert.equal(one.issuedInvoiceTotal, 1500); assert.equal(two.issuedInvoiceTotal, 2500);
  assert.equal(snapshot.staff.reduce((sum, row) => sum + row.issuedInvoiceTotal, 0), snapshot.metrics['Issued invoice total INR']);
  const xlsx = await reportBytes(snapshot, 'xlsx'), Excel = require('exceljs'), workbook = new Excel.Workbook(); await workbook.xlsx.load(xlsx.bytes);
  const exported = new Map(); workbook.getWorksheet('Staff').eachRow((row, index) => { if (index > 1) exported.set(row.getCell(1).value, row.getCell(12).value); });
  assert.equal(exported.get('Sales One'), 1500); assert.equal(exported.get('Sales Two'), 2500);
  const pdf = await reportBytes(snapshot, 'pdf'); assert.ok(pdf.bytes.toString('latin1').includes('Sales One')); assert.ok(pdf.bytes.toString('latin1').includes('Sales Two'));
});
