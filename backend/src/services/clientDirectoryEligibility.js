const { closedPoClientFilter } = require('./clientClosedPoDirectory');
const { getCrmCache } = require('./crmCache');

async function clientDirectoryEligibilityFilter({ search = '', baseFilter = {} } = {}) {
  if (String(search).trim()) {
    const Client = require('../models/Client');
    const mongoose = require('mongoose');
    const query = String(search).trim().slice(0, 100);
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escaped, 'i');
    const companyWords = query.match(/[\p{L}\p{N}]+/gu) || [];
    const companyExpression = companyWords.length ? new RegExp(companyWords.join('[\\s.,()&/-]*'), 'i') : expression;
    const companyFields = ['companyIdentity', 'data.importMeta.companyName', 'data.basic.clientLegalName', 'data.basic.tradeName', 'data.companyOverview.companyName', 'data.selectedLeadSnapshot.company'];
    const fields = ['data.importMeta.uniqueId','data.importMeta.leadNumber','data.registeredAddress.city','data.registeredAddress.state','data.registeredAddress.pincode','data.basic.eprCategory','data.basic.piboCategory','data.cpcb.status','data.otp.mobile','data.otp.personName','data.importMeta.createdBy','data.importMeta.createdByEmail'];
    const match = { $or: [...companyFields.map(field => ({ [field]: companyExpression })), ...fields.map(field => ({ [field]: expression }))] };
    const candidates = await Client.find({ $and: [baseFilter, match] })
      .select('selectedLead data.selectedLead data.selectedLeadSnapshot.id data.selectedLeadSnapshot.leadCode data.sourceLeadId data.importMeta.leadNumber').maxTimeMS(10000).lean();
    const references = candidates.flatMap(client => [client.selectedLead,client.data?.selectedLead,client.data?.selectedLeadSnapshot?.id,client.data?.sourceLeadId]).filter(Boolean).map(String);
    const ids = [...new Set(references.filter(value => mongoose.isValidObjectId(value)))];
    const codes = [...new Set([...references.filter(value => !mongoose.isValidObjectId(value)),...candidates.flatMap(client => [client.data?.selectedLeadSnapshot?.leadCode,client.data?.importMeta?.leadNumber]).filter(Boolean).map(String)])];
    const byLeadName = closedPoClientFilter(undefined, { requireStaff: true, leadFilter: { company: companyExpression } });
    if (!ids.length && !codes.length) return byLeadName;
    const [namedLeadClients, matchingClients] = await Promise.all([
      byLeadName,
      closedPoClientFilter(undefined, { requireStaff: true, leadFilter: { $or: [{ _id: { $in: ids } }, { leadCode: { $in: codes } }] } })
    ]);
    return { $or: [namedLeadClients, { $and: [match, matchingClients] }] };
  }
  return getCrmCache().remember('client-directory-eligible-services:v1', () =>
    closedPoClientFilter(undefined, { requireStaff: true })
  );
}

module.exports = { clientDirectoryEligibilityFilter };
