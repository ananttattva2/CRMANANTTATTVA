const Client=require('../models/Client');
const { Types } = require('mongoose');
const {clientMasterSourceRecordFilter}=require('./clientMasterVisibility');
const {clientMasterGroup,getAssignedServiceId,getSelectedLeadId,resolveClientMasterData,mergePopulated}=require('./clientMasterResolver');
const id=value=>String(value?._id||value||'');
const token=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const SHARED_SECTIONS=['companyOverview','basic','registeredAddress','communicationAddress','compliance','msmeRows','cte','cpcb','cpcbScreenshots','processDiagrams','otp','otpContacts','authorised','authorisedPersons','coordinating','coordinatingPersons'];
const leadCode=record=>String(record.data?.selectedLeadSnapshot?.leadCode||record.data?.importMeta?.leadNumber||record.selectedLead?.leadCode||'').trim().toUpperCase();
function sameLead(target,source){
 const a=getSelectedLeadId(target),b=getSelectedLeadId(source);
 if(a&&b)return a===b;
 const code=leadCode(target);return Boolean(code&&code===leadCode(source));
}
function applicant(data){return token(data.basic?.subApplicantType||data.basic?.piboCategory||data.selectedLeadSnapshot?.subApplicantType||data.selectedLeadSnapshot?.piboCategory);}
function groupForService(record, serviceId, lead) {
 const selection = lead?.serviceSelections?.find(row => id(row.assignedServiceId || row.serviceAssignmentId || row.assignmentId) === serviceId);
 const snapshot = record.data?.selectedLeadSnapshot;
 const service = selection || snapshot;
 return service?.plantUnit ? clientMasterGroup(service) : '';
}
function compatibleSource(target,source,serviceId){
 if(id(target._id)===id(source._id)||!sameLead(target,source))return false;
 const otherService=getAssignedServiceId(source);
 if(otherService&&otherService!==serviceId){
  const lead = target.selectedLead?.serviceSelections ? target.selectedLead : source.selectedLead;
  const targetGroup = groupForService(target, serviceId, lead);
  if (!targetGroup || targetGroup !== groupForService(source, otherService, lead)) return false;
 }
 const a=resolveClientMasterData(target,serviceId),b=resolveClientMasterData(source,otherService || serviceId);
 if(!applicant(a)||applicant(a)!==applicant(b))return false;
 const category=data=>token(data.basic?.eprCategory||data.selectedLeadSnapshot?.eprCategory);
 if(category(a)&&category(b)&&category(a)!==category(b))return false;
 return true;
}
function hydrateClientData(record,sources=[],serviceId=getAssignedServiceId(record)){
 let result=resolveClientMasterData(record,serviceId);
 const candidates=sources.filter(source=>compatibleSource(record,source,serviceId)).sort((a,b)=>Number(b.workflowStatus==='submitted')-Number(a.workflowStatus==='submitted')||new Date(b.updatedAt||0)-new Date(a.updatedAt||0)||id(b._id).localeCompare(id(a._id)));
 for(const source of candidates){
  const saved=resolveClientMasterData(source,getAssignedServiceId(source) || serviceId);
  const fallback=Object.fromEntries(SHARED_SECTIONS.filter(key=>saved[key]!==undefined).map(key=>[key,saved[key]]));
  // Pending CPCB onboarding intentionally locks these sections; do not restore
  // credentials or restricted fields through an older source in that state.
  if(result.cpcbOnboarding?.cpcbPortalRegistered===false)for(const key of ['compliance','msmeRows','cte','cpcb','cpcbScreenshots','processDiagrams'])delete fallback[key];
  result=mergePopulated(result,fallback);
 }
 return result;
}
async function resolveHydratedClientData(record,serviceId=getAssignedServiceId(record),options={}){
 const leadId=getSelectedLeadId(record);
 const code=leadCode(record);
 if(!leadId&&!code)return resolveClientMasterData(record,serviceId);
 const identity=[];
 if(leadId){
  const references = /^[a-f\d]{24}$/i.test(leadId) ? [leadId, new Types.ObjectId(leadId)] : [leadId];
  identity.push(...['selectedLead','data.selectedLead','data.sourceLeadId','data.selectedLeadSnapshot.id','data.selectedLeadSnapshot._id','data.selectedLeadSnapshot.sourceLeadId'].map(key=>({[key]:{$in:references}})));
 }
 if(code)identity.push(...['data.selectedLeadSnapshot.leadCode','data.importMeta.leadNumber'].map(key=>({[key]:code})));
 const Model=options.ClientModel||Client;
 const sources=await Model.find({$and:[{_id:{$ne:record._id}},{$or:identity},clientMasterSourceRecordFilter(),options.accessFilter||{}]}).select('_id selectedLead assignedServiceId workflowStatus updatedAt data').lean();
 return hydrateClientData(record,sources,serviceId);
}
module.exports={compatibleSource,hydrateClientData,resolveHydratedClientData};
