const { closedPoClientFilter } = require('./clientClosedPoDirectory');
const { getCrmCache } = require('./crmCache');

async function clientDirectoryEligibilityFilter({ search = '', baseFilter = {} } = {}) {
  if (String(search).trim()) {
    const Client = require('../models/Client');
    const mongoose = require('mongoose');
    const escaped = String(search).trim().slice(0,100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escaped, 'i');
    const fields = ['companyIdentity','data.importMeta.uniqueId','data.importMeta.leadNumber','data.importMeta.companyName','data.basic.clientLegalName','data.basic.tradeName','data.registeredAddress.city','data.registeredAddress.state','data.registeredAddress.pincode','data.basic.eprCategory','data.basic.piboCategory','data.cpcb.status','data.otp.mobile','data.otp.personName','data.importMeta.createdBy','data.importMeta.createdByEmail'];
    const candidates = await Client.find({ $and: [baseFilter, { $or: fields.map(field => ({ [field]: expression })) }] })
      .select('selectedLead data.selectedLead data.selectedLeadSnapshot.id data.selectedLeadSnapshot.leadCode data.sourceLeadId data.importMeta.leadNumber').maxTimeMS(10000).lean();
    if (!candidates.length) return { _id: { $in: [] } };
    const references = candidates.flatMap(client => [client.selectedLead,client.data?.selectedLead,client.data?.selectedLeadSnapshot?.id,client.data?.sourceLeadId]).filter(Boolean).map(String);
    const ids = [...new Set(references.filter(value => mongoose.isValidObjectId(value)))];
    const codes = [...new Set([...references.filter(value => !mongoose.isValidObjectId(value)),...candidates.flatMap(client => [client.data?.selectedLeadSnapshot?.leadCode,client.data?.importMeta?.leadNumber]).filter(Boolean).map(String)])];
    return closedPoClientFilter(undefined, { requireStaff: true, leadFilter: { $or: [{ _id: { $in: ids } }, { leadCode: { $in: codes } }] } });
  }
  return getCrmCache().remember('client-directory-eligible-services:v1', () =>
    closedPoClientFilter(undefined, { requireStaff: true })
  );
}

module.exports = { clientDirectoryEligibilityFilter };
