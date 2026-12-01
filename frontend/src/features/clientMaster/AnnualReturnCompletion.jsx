import React, { useEffect, useState } from 'react';
import api from '../../services/api';
import { uploadMedia } from '../../services/mediaUpload';
import { Upload, Eye, Loader2 } from 'lucide-react';
export default function AnnualReturnCompletion({clientId}) {
  const [data,setData]=useState(null),[error,setError]=useState('');
  const [uploading,setUploading]=useState(''),[notice,setNotice]=useState('');
  async function uploadProof(year,file) {
    if(!file)return;
    setError('');setNotice('');
    if(!/\.(pdf|png|jpe?g|webp)$/i.test(file.name) || !file.size || file.size>15*1024*1024){setError('Choose a PDF, PNG, JPG or WebP proof up to 15 MB.');return;}
    setUploading(year);
    try {
      const uploaded=await uploadMedia(file,`crm/annual-return/${clientId}/${year}/completion-proof`);
      const response=await api.put(`/clients/${clientId}/annual-return-summary/${encodeURIComponent(year)}/proof`,{proof:{...uploaded,name:file.name,size:file.size}});
      setData(current=>({...current,rows:current.rows.map(row=>row.annualYear===year?{...row,proof:response.data.proof}:row)}));
      setNotice(`Proof saved for ${year}.`);
    }catch(error){setError(error.response?.data?.error || 'Unable to upload completion proof. Please retry.');}
    finally{setUploading('');}
  }
  useEffect(()=>{const controller=new AbortController();setData(null);setError('');setNotice('');api.get(`/clients/${clientId}/annual-return-summary`,{signal:controller.signal}).then(({data})=>setData(data)).catch(error=>{if(!controller.signal.aborted)setError(error.response?.data?.error || 'Unable to load Annual Return completion.');});return()=>controller.abort();},[clientId]);
  return <section className="p-5"><h2 className="text-lg font-bold">Annual Return Completion</h2><p className="mt-1 text-sm text-slate-500">Year-wise completion for this client. Pending purchase-order years are included.</p>{error && <p role="alert" className="mt-4 text-rose-700">{error}</p>}{notice && <p role="status" className="mt-4 text-emerald-700">{notice}</p>}{!data ? !error && <p role="status" className="p-6">Loading Annual Return summary…</p> : <><div className="my-5 grid gap-3 sm:grid-cols-3">{[['Total Years',data.total],['Completed',data.completed],['Pending',data.pending]].map(([label,value])=><div key={label} className="rounded-xl border bg-teal-50 p-4"><p className="text-sm text-slate-600">{label}</p><strong className="mt-1 block text-2xl text-teal-800">{value}</strong></div>)}</div><div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-slate-50"><tr><th className="p-4">Annual Return Year</th><th className="p-4">Status</th><th className="p-4">Completed</th><th className="p-4">Proof</th></tr></thead><tbody>{data.rows.map(row=><tr key={row.annualYear} className="border-t"><td className="p-4">{row.annualYear}</td><td className="p-4 capitalize">{row.status.replaceAll('_',' ')}</td><td className="p-4 font-bold text-teal-700">{row.completed ? 'Yes' : 'No'}</td><td className="p-4"><div className="flex flex-wrap items-center gap-2">{row.proof?.url && <a href={row.proof.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-teal-200 px-3 py-2 font-semibold text-teal-700"><Eye size={15}/>View proof</a>}<label className={`inline-flex cursor-pointer items-center gap-2 rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white ${uploading?'pointer-events-none opacity-50':''}`}>{uploading===row.annualYear?<Loader2 size={15} className="animate-spin"/>:<Upload size={15}/>}{uploading===row.annualYear?'Uploading…':row.proof?'Replace proof':'Upload proof'}<input type="file" className="sr-only" aria-label={`Upload completion proof for ${row.annualYear}`} accept=".pdf,.png,.jpg,.jpeg,.webp" disabled={Boolean(uploading)} onChange={event=>{uploadProof(row.annualYear,event.target.files?.[0]);event.target.value='';}}/></label></div>{row.proof?.name && <p className="mt-2 max-w-64 truncate text-xs text-slate-500" title={row.proof.name}>{row.proof.name}</p>}</td></tr>)}</tbody></table></div>{!data.rows.length && <p className="p-5 text-slate-500">No Annual Return years found for this client.</p>}</>}</section>;
}
