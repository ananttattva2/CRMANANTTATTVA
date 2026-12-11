const { safeText, baseUrl } = require('./policy');
const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number(value)) : 'Not available';
const money = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? 'INR ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(value)) : 'Not available';
const text = (value, options = {}) => ({ type: 'TextBlock', text: safeText(value, 300), wrap: true, ...options });
const facts = rows => ({ type: 'FactSet', facts: rows.map(([title, value]) => ({ title, value: String(value) })) });
const columns = items => ({ type: 'ColumnSet', columns: items.map(items => ({ type: 'Column', width: 'stretch', items })) });
function trackedTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return 'Not available';
  const minutes = Math.floor(Math.max(0, Number(seconds)) / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
function salesReportCard(report, test) {
  const snapshot = report.snapshot, metrics = snapshot.metrics || {};
  const staff = [...(snapshot.staff || [])].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en-IN'));
  const value = key => number(metrics[key]);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(report.date || '') ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(report.date + 'T12:00:00Z')) : String(report.date || 'Not available');
  const kpi = (label, count, detail) => [text(label, { size: 'Small', isSubtle: true }), text(count, { size: 'ExtraLarge', weight: 'Bolder', color: 'Accent', spacing: 'None' }), text(detail, { size: 'Small', isSubtle: true, spacing: 'None' })];
  const card = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', msteams: { width: 'Full' },
    body: [text('Sales • Daily performance', { size: 'Large', weight: 'Bolder', color: 'Accent' }),
      text(`ANANTTATTVA CRM  •  ${date} IST`, { size: 'Small', isSubtle: true, spacing: 'None' }),
      text('Previous IST calendar day • Authorized Sales department', { size: 'Small', isSubtle: true, spacing: 'None' }),
      { type: 'Container', style: 'emphasis', spacing: 'Medium', items: [columns([
        kpi('NEW LEADS', value('Leads created in period'), `Closed ${value('Closed leads created in period')} • Cold ${value('Cold leads created')}`),
        kpi('QUOTATIONS', value('Quotations created'), `Approved ${value('Approved quotations created')} • Pending ${value('Pending quotations created')}`),
        kpi('CRM ACTIONS', value('Recorded activity actions'), `${value('Staff in department')} eligible employees`)
      ])] },
      columns([[facts([['Client Masters', value('Client Masters created')], ['Pending clients', value('Pending Client Masters created')], ['Tickets / open', `${value('Tickets created or assigned')} / ${value('Open tickets in period')}`]])],
        [facts([['Invoices', value('Invoices created')], ['Issued billing', money(metrics['Issued invoice total INR'])]])]]),
      text('EMPLOYEE BREAKDOWN', { weight: 'Bolder', separator: true, spacing: 'Medium' }),
      text('Select Details for each employee to see their full breakdown.', { size: 'Small', isSubtle: true, spacing: 'None' })],
    actions: [{ type: 'Action.OpenUrl', title: 'Full report / PDF / Excel', url: `${baseUrl()}/integrations/teams?report=${encodeURIComponent(String(report._id))}` }] };
  if (test) card.body[0].text = '[TEST] ' + card.body[0].text;
  let shown = 0;
  for (const user of staff) {
    const detailId = `sales-person-${shown}`;
    const employee = { type: 'Container', style: 'emphasis', spacing: 'Small', items: [
      text(user.name || 'Unnamed employee', { weight: 'Bolder' }),
      text(`Leads ${number(user.leads)}  •  Quotes ${number(user.quotations)}  •  Actions ${number(user.actions)}`, { color: 'Accent', spacing: 'None' }),
      { type: 'Container', id: detailId, isVisible: false, items: [columns([
        [facts([['Closed leads', number(user.closedLeads)], ['Cold leads', number(user.coldLeads)], ['Client Masters', number(user.clients)], ['Pending clients', number(user.pendingClients)], ['Tickets / open', `${number(user.tickets)} / ${number(user.openTickets)}`]])],
        [facts([['Approved quotes', number(user.approvedQuotations)], ['Pending quotes', number(user.pendingQuotations)], ['Invoices', number(user.invoices)], ['Issued billing', money(user.issuedInvoiceTotal)], ['Tracked active time', trackedTime(user.activeSeconds)]])]
      ])] },
      { type: 'ActionSet', spacing: 'Small', actions: [{ type: 'Action.ToggleVisibility', title: 'Details', targetElements: [detailId] }] }
    ] };
    // Leave room for the footer and the webhook envelope; never silently exceed Teams limits.
    if (shown >= 12 || Buffer.byteLength(JSON.stringify(card)) + Buffer.byteLength(JSON.stringify(employee)) > 22000) break;
    card.body.push(employee); shown++;
  }
  if (!staff.length) card.body.push(text('No eligible employee rows available for this report.', { isSubtle: true }));
  card.body.push(text(`Showing ${shown} of ${staff.length} employees. Full detail and downloads are available in CRM.`, { size: 'Small', isSubtle: true }));
  card.body.push(text('Counts cover records created on the report date; statuses are observed at generation. Issued billing is not payment received. Tracked activity is not attendance.', { size: 'Small', isSubtle: true, separator: true }));
  if (Buffer.byteLength(JSON.stringify(card)) > 24000) throw new Error('TEAMS_CARD_TOO_LARGE');
  return card;
}
module.exports = { salesReportCard, number, money, trackedTime };
