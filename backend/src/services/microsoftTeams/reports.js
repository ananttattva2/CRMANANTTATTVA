const { id, admin, fail } = require('./policy');
const Team = require('../../models/Team');
const User = require('../../models/User');
const { buildUserProductivityReport, reportDateRange } = require('../userProductivityReport');
async function members(department) {
  if (department.consolidated) return User.find({ isActive: { $ne: false } }).select('name email crmUserId role roles team teamId managerId lastLogin').lean();
  const teams = await Team.find({ _id: { $in: department.crmTeamIds } }).select('members manager operationHead').lean();
  if (department.membershipPolicy === 'sales-members-only') {
    const ids = [...new Set(teams.flatMap(team => team.members || []).map(id))];
    return User.find({ isActive: { $ne: false }, _id: { $in: ids }, teamId: { $in: department.crmTeamIds } }).select('name email crmUserId role roles team teamId managerId lastLogin').lean();
  }
  const ids = [...new Set(teams.flatMap(team => [...team.members, team.manager, team.operationHead]).filter(Boolean).map(id))];
  return User.find({ isActive: { $ne: false }, $or: [{ _id: { $in: ids } }, { teamId: { $in: department.crmTeamIds } }] }).select('name email crmUserId role roles team teamId managerId lastLogin').lean();
}
async function canReadDepartment(user, department) {
  if (admin(user)) return true;
  return !department.consolidated && (await members(department)).some(member => id(member) === id(user));
}
async function departmentSnapshot(department, label) {
  const users = await members(department.key === 'sales' && department.reportTransport === 'webhook' ? { ...department, membershipPolicy: 'sales-members-only' } : department), ids = users.map(user => user._id), period = reportDateRange(label, label);
  const createdAt = { $gte: period.start, $lte: period.end }, owner = { createdBy: { $in: ids } };
  // Queries fail the snapshot as a whole. Never turn a database error into zero.
  const [sessions, activities, leads, temporaryLeads, clients, tickets, quotations, invoices] = await Promise.all([
    require('../../models/UserSession').find({ userId: { $in: ids }, loginAt: createdAt }).maxTimeMS(15000).lean(),
    require('../../models/AuditLog').find({ userId: { $in: ids }, occurredAt: createdAt }).maxTimeMS(15000).lean(),
    require('../../models/Lead').find({ createdAt, $or: [owner, { generatedForUser: { $in: ids } }] }).maxTimeMS(15000).lean(),
    require('../../models/TemporaryLead').find({ ...owner, createdAt, isActive: { $ne: false } }).maxTimeMS(15000).lean(),
    require('../../models/Client').find({ ...owner, createdAt }).maxTimeMS(15000).lean(),
    require('../../models/SupportTicket').find({ createdAt, $or: [owner, { assignedTo: { $in: ids } }] }).select('createdBy assignedTo status').maxTimeMS(15000).lean(),
    require('../../models/Quotation').find({ ...owner, createdAt }).select('status grandTotal').maxTimeMS(15000).lean(),
    require('../../models/ProformaInvoice').find({ ...owner, createdAt }).select('status grandTotal').maxTimeMS(15000).lean()
  ]);
  const ticketStats = users.map(user => {
    const own = tickets.filter(ticket => id(ticket.assignedTo || ticket.createdBy) === id(user));
    return { _id: user._id, total: own.length, open: own.filter(ticket => ['Open', 'In Progress'].includes(ticket.status)).length, resolved: own.filter(ticket => ['Resolved', 'Closed'].includes(ticket.status)).length };
  });
  const work = buildUserProductivityReport({ users, sessions, activities, leads, temporaryLeads, clients, ticketStats, period, now: period.end });
  const metrics = {
    'Staff in department': users.length, 'Leads created in period': work.summary.totalLeads,
    'Closed leads created in period': work.summary.closedLeads,
    'Cold leads created': temporaryLeads.length, 'Client Masters created': clients.length,
    'Pending Client Masters created': work.users.reduce((sum, row) => sum + row.pendingClients, 0),
    'Tickets created or assigned': tickets.length, 'Open tickets in period': tickets.filter(ticket => ['Open', 'In Progress'].includes(ticket.status)).length,
    'Quotations created': quotations.length, 'Pending quotations created': quotations.filter(row => ['submitted', 'admin_approved'].includes(row.status)).length,
    'Approved quotations created': quotations.filter(row => row.status === 'approved').length,
    'Invoices created': invoices.length, 'Issued invoice total INR': invoices.filter(row => row.status === 'issued').reduce((sum, row) => sum + Number(row.grandTotal || 0), 0),
    'Recorded activity actions': work.summary.actions
  };
  return { department: department.key, name: department.name, date: label, timezone: 'Asia/Kolkata', metrics,
    note: 'Daily report covers records created during the previous IST calendar day; statuses are observed at generation. Invoice totals are billed amounts, not payments received.',
    staff: work.users.map(row => ({ id: id(row.id), name: row.name, role: row.role, leads: row.totalLeads, clients: row.clientMasters, actions: row.activityCount, activeSeconds: row.activeSeconds, tickets: row.tickets.total })) };
}
async function reportBytes(snapshot, format) {
  if (format === 'xlsx') {
    const Excel = require('exceljs'), workbook = new Excel.Workbook();
    const sheet = workbook.addWorksheet('Department summary');
    sheet.addRows([['Ananttattva CRM', snapshot.name], ['Date IST', snapshot.date], ...Object.entries(snapshot.metrics), ['Definition', snapshot.note]]);
    sheet.columns = [{ width: 48 }, { width: 80 }];
    const staff = workbook.addWorksheet('Staff'); staff.addRow(['Name', 'Role', 'Leads', 'Client Masters', 'Actions', 'Active seconds', 'Tickets']);
    snapshot.staff.forEach(row => staff.addRow([row.name, row.role, row.leads, row.clients, row.actions, row.activeSeconds, row.tickets]));
    staff.columns.forEach(column => { column.width = 22; });
    return { bytes: Buffer.from(await workbook.xlsx.writeBuffer()), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
  if (format === 'pdf') {
    const { jsPDF } = require('jspdf'), doc = new jsPDF(); let y = 20;
    const line = (text, size = 11) => {
      doc.setFontSize(size);
      for (const part of doc.splitTextToSize(String(text), 175)) { if (y > 275) { doc.addPage(); y = 20; } doc.text(part, 15, y); y += 7; }
    };
    line('Ananttattva CRM - Department report', 16); line(`${snapshot.name} | ${snapshot.date} IST`, 13);
    for (const [key, value] of Object.entries(snapshot.metrics)) line(`${key}: ${value}`);
    line(snapshot.note, 9);
    return { bytes: Buffer.from(doc.output('arraybuffer')), mime: 'application/pdf' };
  }
  throw fail('UNSUPPORTED_REPORT_FORMAT');
}
module.exports = { members, canReadDepartment, departmentSnapshot, reportBytes };
