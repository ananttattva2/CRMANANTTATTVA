const AnnualReturn = require('../models/AnnualReturn');
const Client = require('../models/Client');
async function readSummary(req) {
    const access=await require('./clientController').clientAccessFilter(req.user);
    const client=await Client.findOne({$and:[{_id:req.params.id},access]}).select('data.basic data.annualReturn data.annualReturnCompletionProofs selectedLead assignedServiceId data.importMeta').lean();
    if(!client)throw Object.assign(new Error('Client not found or not accessible.'),{status:404});
    const documents=await AnnualReturn.find({client:client._id}).select('annualYear status filings updatedAt approvalWorkflow').lean();
    const serviceRows=await require('../services/annualReturnPoResolver').resolveServiceHistory({clientMaster:client});
    const byYear=new Map(serviceRows.filter(row=>row.annual && row.annualYear).map(row=>[row.annualYear,{annualYear:row.annualYear,status:'pending'}]));
    const put=(year,filing)=>{if(!year)return;const previous=byYear.get(year);const completed=value=>['completed','complete','filed','approved','compliance_approved'].includes(String(value || '').toLowerCase());const status=filing.approvalWorkflow?.status || filing.status || 'draft';const done=completed(status);if(previous?.completed && !done)return;byYear.set(year,{annualYear:year,status,completed:done,updatedAt:filing.updatedAt || filing.savedAt || null});};
    Object.entries(client.data?.annualReturn?.filings || {}).forEach(([year,filing])=>put(year,filing));
    for(const doc of documents){put(doc.annualYear,doc);Object.entries(doc.filings || {}).forEach(([year,filing])=>put(year,filing));}
    const rows=[...byYear.values()].map(row=>({...row,proof:client.data?.annualReturnCompletionProofs?.[row.annualYear] || null})).sort((a,b)=>b.annualYear.localeCompare(a.annualYear));
    const completed=rows.filter(row=>row.completed).length;
    return { client, access, summary: {ok:true,rows,total:rows.length,completed,pending:rows.length-completed} };
}
exports.get = async (req,res,next) => {
  try { const context=await readSummary(req); return res.json(context.summary); }
  catch(error){if(error.status===404)return res.status(404).json({error:error.message});next(error);}
};

exports.saveProof = async (req,res,next) => {
  try {
    const year=String(req.params.year || '');
    if(!/^20\d{2}-\d{2}$/.test(year))return res.status(400).json({error:'Choose a valid Annual Return year.'});
    const {userHasAnyRole}=require('../utils/userRoles');
    if(userHasAnyRole(req.user,['compliance']) && !userHasAnyRole(req.user,['admin','superadmin']))return res.status(403).json({error:'Your role cannot upload completion proof.'});
    const input=req.body?.proof || {};
    const url=String(input.secureUrl || input.url || '');
    const name=String(input.name || '');
    if(!/^https?:\/\//i.test(url) || !/\.(pdf|png|jpe?g|webp)$/i.test(name))return res.status(400).json({error:'Upload a PDF, PNG, JPG or WebP proof file.'});
    if(Number(input.size)>15*1024*1024)return res.status(400).json({error:'Proof must be 15 MB or smaller.'});
    const {summary,access}=await readSummary(req);
    if(!summary.rows.some(row=>row.annualYear===year))return res.status(400).json({error:'This Annual Return year is not available for this client.'});
    const proof={name:name.slice(0,250),url,secureUrl:url,size:Math.max(0,Number(input.size)||0),uploadedAt:new Date().toISOString(),uploadedBy:String(req.user._id)};
    const saved=await Client.updateOne({$and:[{_id:req.params.id},access]},{$set:{[`data.annualReturnCompletionProofs.${year}`]:proof}});
    if(saved.matchedCount===0)return res.status(404).json({error:'Client not found or not accessible.'});
    return res.json({ok:true,proof});
  }catch(error){if(error.status===404)return res.status(404).json({error:error.message});next(error);}
};
