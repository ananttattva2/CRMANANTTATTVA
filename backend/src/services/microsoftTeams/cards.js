const { safeText, baseUrl } = require('./policy');
function card(title, facts, link, actions = [], test = false) {
  const value = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4',
    body: [{ type: 'TextBlock', text: `${test ? '[TEST] ' : ''}${safeText(title)}`, weight: 'Bolder', size: 'Medium', wrap: true },
      { type: 'FactSet', facts: facts.map(([key, value]) => ({ title: safeText(key), value: safeText(value, 300) })) }],
    actions: [...actions, { type: 'Action.OpenUrl', title: 'Open securely in CRM', url: link }] };
  if (Buffer.byteLength(JSON.stringify(value)) > 24000) throw new Error('TEAMS_CARD_TOO_LARGE');
  return value;
}
function reportCard(report, test) {
  if (report.department === 'sales' || report.snapshot.department === 'sales') return require('./salesReportCard').salesReportCard(report, test);
  return card(`${report.snapshot.name} daily report`, [['Date IST', report.date], ...Object.entries(report.snapshot.metrics)], `${baseUrl()}/integrations/teams?report=${report._id}`, [], test);
}
function approvalCard(request, quotation, test) {
  const value = card('Quotation approval requested', [['Quotation', quotation.quotationNumber || 'Quotation'], ['Company', quotation.companyName],
    ['Amount INR', quotation.grandTotal], ['CRM stage', quotation.status], ['Valid until', new Date(request.expiresAt).toISOString()]],
  `${baseUrl()}/integrations/teams?approval=${request._id}`, ['APPROVED', 'REJECTED'].map(decision => ({
    type: 'Action.Submit', title: decision === 'APPROVED' ? 'Approve' : 'Reject', data: { decision }
  })), test);
  value.body.push({ type: 'Input.Text', id: 'remarks', placeholder: 'Remarks (required for rejection)', isMultiline: true, maxLength: 500 });
  return value;
}
module.exports = { card, reportCard, approvalCard };
