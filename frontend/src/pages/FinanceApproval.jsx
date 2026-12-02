import { uploadMedia } from '../services/mediaUpload';
import PaymentStatusCell from '../components/PaymentStatusCell';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileText, LockKeyhole, RefreshCw, ShieldCheck, X } from 'lucide-react';
import DashboardShell from '../components/dashboard/DashboardShell';
import api, { clearStoredSession, readApiError } from '../services/api';
import { hasAnyRole } from '../constants/dashboard';
import useCrmRefresh from '../hooks/useCrmRefresh';

const labels = { SPECIAL_FINANCE_APPROVED: 'Finance approved · PO awaited', PO_DEADLINE_FROZEN: 'Frozen · PO deadline expired', PO_AWAITED: 'Special Approval · PO awaited', FINANCE_READY: 'Finance review pending', LEAD_OWNER_PENDING: 'Awaiting lead owner request', LEAD_CLOSURE_PENDING: 'Awaiting Lead Closure Approval', FINANCE_RELEASED: 'Management approved · Finance decision pending', FINALIZED: 'Final decision recorded' };
const money = value => Number(value || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
const emailNotice = (message, email) => {
  if (!email) return message;
  if (email.error) return `${message} Email notification could not be sent.`;
  if (!email.recipients) return `${message} No email recipients were found.`;
  if (email.failed) return `${message} Email sent to ${email.sent} of ${email.recipients} recipients; ${email.failed} failed.`;
  return `${message} Email sent to ${email.sent} recipient${email.sent === 1 ? '' : 's'}.`;
};
const date = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : '—';
const paymentDateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const basic = po => Number(po.quotationBasicAmount) || (po.quotationItems || []).reduce((sum,item) => sum + (Number(item.unit) || 1) * Number(item.basicAmount || 0), 0);
const poRows = row => row.payload?.poYearRows || row.payload?.poRows || row.payload?.purchaseOrders || [];
const reviewTabs = [
  { key: 'finance', label: 'Finance Approval Pending', stages: ['FINANCE_READY', 'PO_AWAITED', 'PO_DEADLINE_FROZEN'] },
  { key: 'management', label: 'Special Approval', stages: ['LEAD_OWNER_PENDING', 'LEAD_CLOSURE_PENDING'] },
  { key: 'approved', label: 'Approved', stages: ['FINANCE_RELEASED', 'SPECIAL_FINANCE_APPROVED', 'FINALIZED'] },
  { key: 'further', label: 'Further Annual Return', stages: ['FINANCE_READY', 'FINANCE_RELEASED', 'FINALIZED'] }
];
const requestTab = { key: 'request', label: 'Request Approval', stages: ['LEAD_OWNER_PENDING'] };
const rowsForTab = (rows, tab) => rows.flatMap(row => {
  if (!tab.stages.includes(row.poReview?.stage) || (row.poReview.stage === 'FINALIZED' && row.poReview.finalStatus !== 'APPROVED')) return [];
  const payments = row.annualReturnPayments || [];
  if (tab.key === 'management' || tab.key === 'request') return [row];
  if (tab.key === 'further') return payments.filter(payment => payment.further).map(annualPayment => ({ ...row, annualPayment }));
  const first = payments.find(payment => !payment.further);
  return first ? [{ ...row, annualPayment: first }] : payments.length ? [] : [row];
});
const needsPaymentDate = modal => modal?.action === 'request-approval' ||
  (modal?.action === 'refer' && (modal.row.specialApprovalDirect || modal.paymentDateRequired));
const closedWithoutApproval = row => row.poReview?.stage === 'FINALIZED' && row.poReview.finalStatus !== 'APPROVED';
function Terms({ review }) {
  return <section className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4"><h3 className="font-bold text-slate-900">Terms & Conditions</h3>{review?.terms?.length ? review.terms.map((term, index) => <div key={`${term.poNumber}-${index}`} className="rounded-lg border bg-white p-3"><h4 className="text-sm font-bold">{term.poNumber}{term.quotationNumber ? ` · ${term.quotationNumber}` : ''}</h4><p className="mt-2 whitespace-pre-wrap text-sm"><strong>Selected payment term: </strong>{term.paymentTerm || 'Not recorded'}</p><div className="mt-2 text-sm"><strong>Additional / custom terms</strong>{term.customTerms?.length ? <ul className="mt-1 list-disc space-y-1 pl-5">{term.customTerms.map((text, i) => <li key={i} className="whitespace-pre-wrap">{text}</li>)}</ul> : <p className="text-slate-500">None recorded</p>}</div></div>) : <p className="text-sm text-slate-500">No terms were recorded with this submission.</p>}</section>;
}
export default function FinanceApproval() {
  const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; } });
  const [rows, setRows] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [tab, setTab] = useState('finance'), [query, setQuery] = useState(''), [stage, setStage] = useState(''), [page, setPage] = useState(1);
  const [modal, setModal] = useState(null), [remarks, setRemarks] = useState(''), [paymentDate, setPaymentDate] = useState(''), [saving, setSaving] = useState(false);
  const [proofFile, setProofFile] = useState(null);
  const [paymentModal, setPaymentModal] = useState(null);
  const [resendingId, setResendingId] = useState('');
  const request = useRef(0), detailRequest = useRef(0), dialog = useRef(null), paymentDialog = useRef(null);
  const finance = hasAnyRole(user, ['accounts', 'finance']), management = hasAnyRole(user, ['superadmin', 'admin']);
  const superAdmin = hasAnyRole(user, ['superadmin']);
  const leadOwnerView = !finance && !management;
  async function load() {
    const ticket = ++request.current;
    setLoading(true); setError('');
    try { const { data } = await api.get('/leads/finance-approvals'); if (ticket === request.current) setRows(data.approvals || []); }
    catch (failure) { if (ticket === request.current) setError(readApiError(failure, 'Unable to load Finance approvals.')); }
    finally { if (ticket === request.current) setLoading(false); }
  }
  useEffect(() => { void load(); void api.get('/auth/me').then(response => setUser(response.data.user)).catch(() => {}); return () => { request.current++; detailRequest.current++; }; }, []);
  useEffect(() => { if (leadOwnerView) { if (tab !== 'request') setTab('request'); } else if (tab === 'request') { setTab('finance'); } }, [leadOwnerView, tab]);
  useCrmRefresh(load);
  useEffect(() => { if (modal && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [modal]);
  useEffect(() => { if (paymentModal && paymentDialog.current && !paymentDialog.current.open) paymentDialog.current.showModal(); }, [paymentModal]);
  const tabs = leadOwnerView ? [requestTab] : reviewTabs;
  const activeTab = tabs.find(item => item.key === tab) || tabs[0];
  useEffect(() => { setPage(1); }, [tab, query, stage]);
  const filtered = useMemo(() => {
    const tabRows = stage === 'CLOSED_WITHOUT_APPROVAL' ? rows.filter(closedWithoutApproval) : rowsForTab(rows, activeTab);
    const search = query.trim().toLowerCase();
    return tabRows.filter(row => (!stage || stage === 'CLOSED_WITHOUT_APPROVAL' || row.poReview?.stage === stage)
      && `${row.clientName} ${row.uniqueId} ${row.payload?.poSubmittedByName || ''} ${row.leadOwnerName || ''} ${row.annualPayment?.year || ''}`.toLowerCase().includes(search));
  }, [rows, activeTab, query, stage]);
  const pages = Math.max(1, Math.ceil(filtered.length / 10)), safePage = Math.min(page, pages), visible = filtered.slice((safePage - 1) * 10, safePage * 10);
  function openAction(row, action, status = '') { setRemarks(''); setPaymentDate(''); setProofFile(null); setModal({ row, action, status }); }
  function showEmailNotification(data) {
    const message = emailNotice(data.message, data.emailNotification);
    const deliveryFailed = data.emailNotification && (
      data.emailNotification.error || !data.emailNotification.recipients || data.emailNotification.failed
    );
    setNotice(deliveryFailed ? '' : message);
    setError(deliveryFailed ? message : '');
  }
  async function openDetail(row) {
    if (row.specialClosure) { setModal({ row, action: 'detail' }); return; }
    const ticket = ++detailRequest.current;
    setModal({ row, action: 'detail', loading: true });
    try { const { data } = await api.get(`/leads/finance-approvals/${row._id}`); if (ticket === detailRequest.current) setModal(current => current?.row._id === row._id && current.action === 'detail' ? { row: data.approval, action: 'detail' } : current); }
    catch (failure) { if (ticket === detailRequest.current) setModal(current => current?.action === 'detail' ? { ...current, loading: false, error: readApiError(failure) } : current); }
  }
  function close() { if (!saving) { detailRequest.current++; setModal(null); } }
  async function submit(event) {
    event.preventDefault();
    if (!modal || !remarks.trim() || saving) return;
    if (needsPaymentDate(modal) && !paymentDate) return;
    setSaving(true);
    try {
      const payload = { remarks: remarks.trim(), status: modal.status, version: modal.row.poReview.version };
      if (modal.poNumberConfirmed) payload.acknowledgedPoNumberSignature = modal.poNumberCorrection?.signature;
      if (needsPaymentDate(modal)) payload.paymentDate = paymentDate;
      if (proofFile) {
        const uploaded = await uploadMedia(proofFile, 'crm/leads/finance-approvals');
        payload.proof = { url: uploaded.secureUrl || uploaded.url, name: uploaded.name || proofFile.name };
      }
      const { data } = await api.post(`/leads/finance-approvals/${modal.row._id}/${modal.action}`, payload);
      if (modal.action === 'refer') {
        setTab('management'); setStage('');
      } else if (modal.action === 'lead-closure-approve') {
        setTab('approved'); setStage('');
      }
      setModal(null); await load(); showEmailNotification(data);
    } catch (failure) { setModal(current => ({ ...current, paymentDateRequired: current?.paymentDateRequired || failure.response?.data?.paymentDateRequired, poNumberCorrection: failure.response?.data?.poNumberCorrection, poNumberConfirmed: false, error: readApiError(failure) })); }
    finally { setSaving(false); }
  }
  async function resendOwnerNotification(row) {
    if (resendingId) return;
    setResendingId(row._id); setNotice(''); setError('');
    try {
      const { data } = await api.post(`/leads/finance-approvals/${row._id}/resend-owner-notification`);
      showEmailNotification(data);
    } catch (failure) {
      setError(readApiError(failure, 'Unable to resend the lead owner email.'));
    } finally { setResendingId(''); }
  }
  function openPaymentStatus(row, status) {
    const pos = row.annualPayment?.rows || poRows(row);
    const poAmount = pos.reduce((sum, po) => sum + Number(po.poAmount || 0), 0);
    setPaymentModal({ row, status, confirmAmount: null, amount: '', paymentDate: '', paymentMode: '', bank: '', referenceNumber: '', remarks: '', saving: false, error: '', poAmount });
  }
  const canSubmitPayment = paymentModal && paymentModal.confirmAmount !== null &&
    paymentModal.paymentDate && paymentModal.paymentMode && paymentModal.bank &&
    paymentModal.referenceNumber.trim() && paymentModal.remarks.trim() &&
    (paymentModal.confirmAmount || Number(paymentModal.amount) > 0);

  async function submitPaymentStatus(event) {
    event.preventDefault();
    if (!paymentModal || paymentModal.saving) return;
    if (!canSubmitPayment) return;
    setPaymentModal(current => ({ ...current, saving: true, error: '' }));
    try {
      const payload = {
        status: paymentModal.status,
        confirmAmount: paymentModal.confirmAmount,
        paymentDate: paymentModal.paymentDate,
        paymentMode: paymentModal.paymentMode,
        ...(paymentModal.row.annualPayment ? { annualReturnYear: paymentModal.row.annualPayment.year } : {}),
        bank: paymentModal.bank,
        referenceNumber: paymentModal.referenceNumber.trim(),
        remarks: String(paymentModal.remarks || '').trim()
      };
      if (!paymentModal.confirmAmount) payload.amount = Number(paymentModal.amount);
      const { data } = await api.post(`/leads/finance-approvals/${paymentModal.row._id}/payment-status`, payload);
      setPaymentModal(null); await load(); showEmailNotification(data);
    } catch (failure) {
      setPaymentModal(current => ({ ...current, saving: false, error: readApiError(failure, 'Unable to record payment status.') }));
    }
  }
  async function logout() { clearStoredSession(); window.location.assign('/'); }
  return <DashboardShell currentUser={user} onLogout={logout} onOpenProfile={() => {}}><main className="min-h-screen space-y-5 bg-slate-50 p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-white p-5"><div className="flex items-start gap-3"><span className="rounded-xl bg-indigo-50 p-3 text-indigo-700"><ShieldCheck/></span><div><h1 className="text-2xl font-bold text-slate-900">Finance & Special Approvals</h1><p className="mt-1 text-sm text-slate-500">Finance can approve directly or request Special Approval with remarks</p></div></div><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50"><RefreshCw size={16} className={loading ? 'animate-spin' : ''}/>Refresh</button></header>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">{notice}</p>}{error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">{error}</p>}
    <section className="overflow-hidden rounded-2xl border bg-white"><div role="tablist" aria-label="PO review stages" className="flex flex-wrap gap-2 border-b p-4">{tabs.map(({ key, label, stages }) => <button type="button" role="tab" aria-selected={activeTab.key === key} id={`review-tab-${key}`} aria-controls="review-panel" key={key} onClick={() => { setTab(key); setStage(''); }} className={`rounded-lg px-4 py-2 text-sm font-bold ${activeTab.key === key ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'}`}>{label} <span className="ml-2 rounded bg-white/20 px-1.5">{rowsForTab(rows, { key, stages }).length}</span></button>)}</div>
      <div id="review-panel" role="tabpanel" aria-labelledby={`review-tab-${activeTab.key}`}>
        <div className="flex flex-wrap gap-3 p-4"><input aria-label="Search PO reviews" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search company, lead ID, owner or submitted user…" className="min-w-60 flex-1 rounded-lg border px-3 py-2 text-sm"/><select aria-label="Filter review stage" value={stage} onChange={event => setStage(event.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">All stages</option>{activeTab.key === 'finance' && <option value="CLOSED_WITHOUT_APPROVAL">Rejected / Revision required</option>}{activeTab.stages.map(key => <option key={key} value={key}>{labels[key]}</option>)}</select></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[1320px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr>{['Company / Lead', 'Service', 'Annual Return Year', 'PO amount', 'PO proof / Terms', 'Basic amount', 'Lead Owner', 'Submitted by', 'Approval source', 'PO uploaded', 'Status', 'Payment status', 'Actions'].map(label => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{visible.map(row => { const review = row.poReview, pos = row.annualPayment?.rows || poRows(row); return <tr key={`${row._id}:${row.annualPayment?.year || ''}`} className="border-t align-top"><td className="px-4 py-4"><button type="button" onClick={() => openDetail(row)} className="text-left font-bold text-slate-900 hover:text-teal-700">{row.clientName}</button><small className="mt-1 block text-slate-500">{row.uniqueId || row.payload?.leadCode}</small></td><td className="px-4 py-4">{row.payload?.service?.servicesOffered || row.payload?.service?.eprCategory || '—'}</td><td className="whitespace-nowrap px-4 py-4">{row.annualPayment?.year || row.annualReturnPayments?.map(payment => payment.year).join(', ') || '—'}</td><td className="whitespace-nowrap px-4 py-4">{row.specialClosure ? 'PO awaited' : money(pos.reduce((sum, po) => sum + Number(po.poAmount || 0), 0))}</td><td className="px-4 py-4"><button type="button" onClick={() => openDetail(row)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold text-indigo-700"><FileText size={14}/>{row.specialClosure ? 'View special approval' : 'View PO & Terms'}</button></td><td className="whitespace-nowrap px-4 py-4">{pos.some(po => basic(po)) ? money(pos.reduce((sum,po) => sum + basic(po),0)) : '—'}</td><td className="px-4 py-4">{row.leadOwnerName || '—'}</td><td className="px-4 py-4">{row.payload?.poSubmittedByName || row.createdByName || '—'}</td><td className="px-4 py-4 text-xs"><span className={row.approvalSource === 'Special Approval' || review.managementGoAhead ? 'rounded-lg bg-amber-50 px-2 py-1 font-bold text-amber-800' : 'text-slate-500'}>{row.approvalSource || (review.managementGoAhead ? 'Special Approval' : 'Regular PO')}</span></td><td className="px-4 py-4 text-xs text-slate-500">{row.specialClosure ? 'Not uploaded' : date(row.payload?.poSubmittedAt || row.createdAt)}</td><td className="px-4 py-4"><span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold ${review.frozen ? 'bg-amber-50 text-amber-800' : 'bg-teal-50 text-teal-800'}`}>{review.frozen && <LockKeyhole size={13}/>} {review.stage === 'FINALIZED' ? review.finalStatus?.replaceAll('_',' ') : labels[review.stage]}</span></td><td className="px-4 py-4"><PaymentStatusCell payment={row.annualPayment ? row.annualPayment.payment : review.paymentStatus} canUpdate={finance && row.annualPayment?.unlocked !== false && !row.specialClosure && !['LEAD_OWNER_PENDING', 'LEAD_CLOSURE_PENDING'].includes(review.stage)} companyName={row.clientName} onUpdate={status => openPaymentStatus(row, status)} />{row.annualPayment?.waitingForYear && <small className="mt-1 block text-amber-800">Awaiting complete payment for {row.annualPayment.waitingForYear}</small>}</td><td className="px-4 py-4"><div className="flex flex-wrap gap-2">{row.specialClosure ? <div className="space-y-2"><span className="block text-xs text-amber-800">{row.frozen ? 'Frozen · PO deadline expired' : review.specialFinanceApproval ? `Approved by ${review.specialFinanceApproval.name} · PO awaited` : 'Awaiting client PO'} · {row.payload?.poDeadline ? `Due ${date(row.payload.poDeadline)}` : 'Follow up with lead owner'}</span>{finance && !row.frozen && !review.specialFinanceApproval && <button type="button" onClick={() => openAction(row, 'approve-special-closure')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Approve</button>}</div> : tab === 'request' ? review.stage === 'LEAD_OWNER_PENDING' ? <button type="button" className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white" onClick={() => openAction(row, 'request-approval')}>Request for Management Approval</button> : <small className="text-slate-500">No action available</small> : tab === 'management' ? review.stage === 'LEAD_OWNER_PENDING' ? <button type="button" disabled={Boolean(resendingId)} onClick={() => resendOwnerNotification(row)} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-900 disabled:opacity-50">{resendingId === row._id ? 'Sending…' : 'Resend owner email'}</button> : review.stage === 'LEAD_CLOSURE_PENDING' && superAdmin ? <button type="button" className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white" onClick={() => openAction(row, 'lead-closure-approve')}>Approve with Remarks</button> : <small className="text-slate-500">{review.stage === 'LEAD_CLOSURE_PENDING' ? 'Super Admin approval required' : 'Lead Closure Approval recorded'}</small> : review.stage === 'FINANCE_READY' && finance ? <><button type="button" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white" onClick={() => openAction(row, 'approve', 'APPROVED')}>Approve</button><button type="button" className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700" onClick={() => openAction(row, 'refer')}>Special Approval</button></> : review.stage === 'FINANCE_RELEASED' && finance ? [['APPROVED','Approve'],['REJECTED','Reject'],['REVISION_REQUIRED','Revise']].map(([status,label]) => <button type="button" key={status} onClick={() => openAction(row,'final',status)} className={`rounded-lg border px-3 py-2 text-xs font-bold ${status === 'APPROVED' ? 'border-emerald-600 bg-emerald-600 text-white' : status === 'REJECTED' ? 'border-rose-200 text-rose-700' : 'border-amber-200 text-amber-700'}`}>{label}</button>) : <small className="text-slate-500">{review.frozen ? 'Frozen until Lead Closure Approval' : review.stage === 'FINALIZED' ? 'Review complete' : 'Accounts / Finance action required'}</small>}</div></td></tr>; })}{!visible.length && <tr><td colSpan={13} className="p-10 text-center text-slate-500">{loading ? 'Loading PO reviews…' : 'No PO reviews match these filters.'}</td></tr>}</tbody></table></div>
      <footer className="flex items-center justify-between border-t p-4 text-xs text-slate-500"><span>{filtered.length} PO reviews · Page {safePage} of {pages}</span><div className="flex gap-2"><button type="button" disabled={safePage === 1} onClick={() => setPage(value => value - 1)} className="rounded border px-3 py-2 disabled:opacity-40">Previous</button><button type="button" disabled={safePage >= pages} onClick={() => setPage(value => value + 1)} className="rounded border px-3 py-2 disabled:opacity-40">Next</button></div></footer></div>
    </section>
    {modal && <dialog ref={dialog} aria-labelledby="po-review-title" onCancel={event => { if (saving) event.preventDefault(); else close(); }} className="max-h-[90vh] w-[min(760px,94vw)] overflow-auto rounded-2xl border p-0 shadow-2xl backdrop:bg-slate-950/50"><form onSubmit={submit}><header className="sticky top-0 flex items-center justify-between border-b bg-white p-5"><div><h2 id="po-review-title" className="text-xl font-bold">{modal.action === 'approve' ? 'Finance Approval' : modal.action === 'refer' ? 'Send for Special Approval' : modal.action === 'request-approval' ? 'Request for Management Approval' : modal.action === 'lead-closure-approve' ? 'Lead Closure Approval' : modal.action === 'final' ? `Finance: ${modal.status.replaceAll('_',' ')}` : 'PO review details'}</h2><p className="mt-1 text-sm text-slate-500">{modal.row.clientName} · {modal.row.uniqueId}</p></div><button type="button" aria-label="Close review" onClick={close} disabled={saving} className="rounded-lg p-2 disabled:opacity-40"><X/></button></header><div className="space-y-4 p-5">
      {modal.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{modal.error}</p>}{modal.poNumberCorrection && <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm"><h3 className="font-bold">Review corrected PO number</h3>{modal.poNumberCorrection.changes.map((change, index) => <p key={index} className="mt-2">Admin-reviewed number: <strong>{change.previous}</strong><br/>Current PO number: <strong>{change.current}</strong></p>)}<p className="mt-2">PO amount, proof, terms and service match the Admin-reviewed details.</p><label className="mt-3 flex items-start gap-2 font-semibold"><input type="checkbox" checked={Boolean(modal.poNumberConfirmed)} disabled={saving} onChange={event => setModal(current => ({ ...current, poNumberConfirmed: event.target.checked }))}/>I have reviewed and confirm the current PO number.</label></section>}{modal.loading && <p role="status">Loading submitted PO proof…</p>}
      {modal.row.poReview?.financeReferral && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h3 className="font-bold">Finance remarks</h3><p className="mt-2 whitespace-pre-wrap text-sm">{modal.row.poReview.financeReferral.remarks}</p><small className="mt-2 block text-amber-800">{modal.row.poReview.financeReferral.name} · {date(modal.row.poReview.financeReferral.at)}</small></section>}
      {modal.row.poReview?.leadOwnerRequest && <section className="rounded-xl border border-blue-200 bg-blue-50 p-4"><h3 className="font-bold">{modal.row.poReview.leadOwnerRequest.submittedByFinance ? 'Payment date supplied by Finance' : 'Lead owner request'}</h3>{modal.row.poReview.leadOwnerRequest.paymentDate && <p className="mt-1 text-sm"><strong>Payment date: </strong>{paymentDateLabel(modal.row.poReview.leadOwnerRequest.paymentDate)}</p>}{modal.row.poReview.leadOwnerRequest.paymentData && <p className="mt-1 text-sm"><strong>Payment details: </strong>{modal.row.poReview.leadOwnerRequest.paymentData}</p>}{modal.row.poReview.leadOwnerRequest.remarks && <p className="mt-2 whitespace-pre-wrap text-sm"><strong>Remarks: </strong>{modal.row.poReview.leadOwnerRequest.remarks}</p>}<small className="mt-2 block text-blue-800">{modal.row.poReview.leadOwnerRequest.name} · {date(modal.row.poReview.leadOwnerRequest.at)}</small></section>}
      {modal.row.poReview?.leadClosureApproval && <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="flex items-center gap-2 font-bold"><CheckCircle2 size={16}/>Lead Closure Approval</h3><p className="mt-2 whitespace-pre-wrap text-sm">{modal.row.poReview.leadClosureApproval.remarks}</p><small>{modal.row.poReview.leadClosureApproval.name} · {date(modal.row.poReview.leadClosureApproval.at)}</small></section>}
      {modal.row.specialClosure && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h3 className="font-bold">{modal.row.frozen ? 'Client/service frozen' : 'Closed through Special Approval'}</h3>{modal.row.frozen && <p role="alert" className="mt-3 font-semibold text-rose-800">{modal.row.freezeMessage}</p>}<p className="mt-2 text-sm">The service is provisionally closed. The client PO is awaited; Finance review continues after PO submission.</p>{/^https?:\/\//i.test(modal.row.payload?.specialApprovalProofUrl || '') && <a className="mt-3 inline-block font-semibold text-teal-700 underline" href={modal.row.payload.specialApprovalProofUrl} target="_blank" rel="noopener noreferrer">View special approval proof</a>}</section>}
      {modal.row.poReview?.specialFinanceApproval && <section className="rounded-xl border border-emerald-100 bg-emerald-50 p-4"><h3 className="font-bold">Special closure approved by Finance</h3><p>{modal.row.poReview.specialFinanceApproval.remarks}</p><small>{modal.row.poReview.specialFinanceApproval.name} · {date(modal.row.poReview.specialFinanceApproval.at)}</small></section>}
      <Terms review={modal.row.poReview}/>
      {modal.action === 'detail' && <section className="space-y-2"><h3 className="font-bold">Submitted PO records</h3>{poRows(modal.row).map((po,index) => <div className="rounded-lg border p-3 text-sm" key={index}><strong>{po.poNumber || po.poNo || `PO ${index + 1}`}</strong> · {money(po.poAmount)} · {po.fy || po.poFinancialYear || 'Year not recorded'}{(/^https?:\/\//i.test(po.poFileUrl || po.poProofUrl || '') || /^data:(application\/pdf|image\/(png|jpe?g|gif|webp));base64,/i.test(po.poFileUrl || po.poProofUrl || '')) && <a href={po.poFileUrl || po.poProofUrl} download={String(po.poFileUrl || po.poProofUrl).startsWith('data:') ? po.poFileName || 'PO-proof' : undefined} target={String(po.poFileUrl || po.poProofUrl).startsWith('data:') ? undefined : '_blank'} rel="noopener noreferrer" className="ml-3 font-semibold text-indigo-700 underline">{String(po.poFileUrl || po.poProofUrl).startsWith('data:') ? 'Download PO proof' : 'View PO proof'}</a>}</div>)}<h3 className="pt-2 font-bold">Review activity</h3><ol>{modal.row.poReview?.history?.map((entry,index) => <li key={index} className="border-b py-3 text-sm"><strong>{entry.event.replaceAll('_',' ')} · {entry.name}</strong><p className="whitespace-pre-wrap">{entry.remarks}</p><small className="text-slate-500">{date(entry.at)}</small>{/^https:\/\//i.test(entry.proof?.url || '') && <a href={entry.proof.url} target="_blank" rel="noopener noreferrer" className="ml-3 text-teal-700 underline">{entry.proof.name || 'View proof'}</a>}</li>)}</ol></section>}
      {modal.action !== 'detail' && <><p className="text-sm text-slate-500">{modal.action === 'approve-special-closure' ? 'Approve this special closure while the PO is awaited. The original 7-working-day PO deadline is not extended. Missing the deadline freezes this client/service.' : modal.action === 'approve' ? 'Finance approval will unlock lead closure for the user.' : modal.action === 'refer' ? (needsPaymentDate(modal) ? 'Add the payment date and remarks to send this request directly to Super Admin.' : 'Submitting your remarks freezes this PO and sends it to the lead owner to request management approval.') : modal.action === 'request-approval' ? 'Review Finance remarks and enter the payment date along with your remarks to request management approval.' : modal.action === 'lead-closure-approve' ? 'Review Finance remarks and the lead owner request, then add your approval remarks.' : 'This is the final Finance decision for the PO reviewed above.'}</p>{needsPaymentDate(modal) && <label className="block text-sm font-bold">Payment date *<input type="date" autoFocus required value={paymentDate} onChange={event => setPaymentDate(event.target.value)} disabled={saving} className="mt-2 block w-full rounded-lg border p-3 font-normal"/></label>}<label className="block text-sm font-bold">{modal.action === 'refer' ? 'Finance remarks' : modal.action === 'request-approval' ? 'Remarks' : modal.action === 'lead-closure-approve' ? 'Lead Closure Approval remarks' : modal.action === 'approve-special-closure' ? 'Special closure approval remarks' : modal.action === 'approve' ? 'Finance approval remarks' : 'Final decision remarks'} *<textarea required maxLength={2500} rows={5} value={remarks} onChange={event => setRemarks(event.target.value)} disabled={saving} className="mt-2 w-full rounded-lg border p-3 font-normal"/></label>{!modal.row.specialClosure && <label className="block text-sm font-bold">Proof (optional)<input type="file" accept="image/*,.pdf" disabled={saving} onChange={event => setProofFile(event.target.files?.[0] || null)} className="mt-2 block w-full rounded-lg border p-3 font-normal"/></label>}</>}
      </div><footer className="sticky bottom-0 flex justify-end gap-2 border-t bg-white p-4"><button type="button" disabled={saving} onClick={close} className="rounded-lg border px-4 py-2 text-sm font-bold">{modal.action === 'detail' ? 'Close' : 'Cancel'}</button>{modal.action !== 'detail' && <button type="submit" disabled={saving || !remarks.trim() || (modal.poNumberCorrection && !modal.poNumberConfirmed) || (needsPaymentDate(modal) && !paymentDate)} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{saving ? 'Saving…' : modal.action === 'approve-special-closure' ? 'Approve Special Closure' : modal.action === 'approve' ? 'Approve & Unlock Closure' : modal.action === 'refer' ? 'Send for Special Approval' : modal.action === 'request-approval' ? 'Request for Management Approval' : modal.action === 'lead-closure-approve' ? 'Approve with Remarks' : 'Save final decision'}</button>}</footer></form></dialog>}
    {paymentModal && <dialog ref={paymentDialog} aria-labelledby="payment-status-title" className="max-h-[90vh] w-[min(560px,94vw)] overflow-auto rounded-2xl border p-0 shadow-2xl backdrop:bg-slate-950/50" onCancel={event => { if (paymentModal.saving) event.preventDefault(); else setPaymentModal(null); }}><form onSubmit={submitPaymentStatus}><header className="flex items-center justify-between border-b p-5"><div><h2 id="payment-status-title" className="text-xl font-bold">{paymentModal.status === 'COMPLETE_RECEIVED' ? 'Complete Payment Received' : 'Advance Payment Received'}</h2><p className="mt-1 text-sm text-slate-500">{paymentModal.row.clientName} · {paymentModal.row.uniqueId}{paymentModal.row.annualPayment && ` · Annual Return ${paymentModal.row.annualPayment.year}`}</p></div><button type="button" aria-label="Close" onClick={() => !paymentModal.saving && setPaymentModal(null)} className="rounded-lg p-2 disabled:opacity-40"><X/></button></header><div className="space-y-4 p-5">{paymentModal.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{paymentModal.error}</p>}<div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4"><p className="text-sm text-slate-700">Kindly confirm the received amount as per PO amount.</p><p className="mt-2 text-2xl font-bold text-slate-900">{money(paymentModal.poAmount)}</p><small className="text-slate-500">Total PO amount</small></div>{paymentModal.confirmAmount === null ? <div className="flex gap-3"><button type="button" onClick={() => setPaymentModal(current => current ? { ...current, confirmAmount: true } : current)} className="flex-1 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-bold text-white">Yes</button><button type="button" onClick={() => setPaymentModal(current => current ? { ...current, confirmAmount: false } : current)} className="flex-1 rounded-lg border border-rose-200 px-4 py-3 text-sm font-bold text-rose-700">No</button></div> : paymentModal.confirmAmount === true ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Confirmed: received amount equals PO amount ({money(paymentModal.poAmount)}).</p> : <label className="block text-sm font-bold">Received amount *<input type="number" min="0" step="0.01" autoFocus required value={paymentModal.amount} onChange={event => setPaymentModal(current => current ? { ...current, amount: event.target.value } : current)} disabled={paymentModal.saving} placeholder="Enter the amount received" className="mt-2 w-full rounded-lg border p-3 font-normal"/></label>}
      {paymentModal.confirmAmount !== null && <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-bold">Payment receipt date *
          <input type="date" required value={paymentModal.paymentDate}
            onChange={event => setPaymentModal(current => ({ ...current, paymentDate: event.target.value }))}
            disabled={paymentModal.saving} className="mt-2 w-full rounded-lg border p-3 font-normal"/>
        </label>
        <label className="block text-sm font-bold">Mode of payment *
          <select name="paymentMode" required value={paymentModal.paymentMode}
            onChange={event => setPaymentModal(current => ({ ...current, paymentMode: event.target.value }))}
            disabled={paymentModal.saving} className="mt-2 w-full rounded-lg border p-3 font-normal">
            <option value="">Select payment mode</option>
            <option>Cheque</option>
            <option>Bank Transfer</option>
          </select>
        </label>
        <label className="block text-sm font-bold">Bank name *
          <select name="bank" required value={paymentModal.bank}
            onChange={event => setPaymentModal(current => ({ ...current, bank: event.target.value }))}
            disabled={paymentModal.saving} className="mt-2 w-full rounded-lg border p-3 font-normal">
            <option value="">Select bank</option>
            <option>IDFC First</option>
            <option>ICICI Bank</option>
          </select>
        </label>
        <label className="block text-sm font-bold">Cheque / UTR No. *
          <input name="referenceNumber" type="text" required maxLength={100} value={paymentModal.referenceNumber}
            onChange={event => setPaymentModal(current => ({ ...current, referenceNumber: event.target.value }))}
            disabled={paymentModal.saving} className="mt-2 w-full rounded-lg border p-3 font-normal"/>
        </label>
      </div>}
      {paymentModal.confirmAmount !== null && <label className="block text-sm font-bold">Narration *<textarea required rows={3} maxLength={500} value={paymentModal.remarks} onChange={event => setPaymentModal(current => current ? { ...current, remarks: event.target.value } : current)} disabled={paymentModal.saving} placeholder="Enter payment narration" className="mt-2 w-full rounded-lg border p-3 font-normal"/></label>}</div><footer className="sticky bottom-0 flex justify-end gap-2 border-t bg-white p-4"><button type="button" disabled={paymentModal.saving} onClick={() => setPaymentModal(null)} className="rounded-lg border px-4 py-2 text-sm font-bold">Cancel</button>{paymentModal.confirmAmount !== null && <button type="submit" disabled={paymentModal.saving || !canSubmitPayment} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{paymentModal.saving ? 'Saving…' : 'Submit'}</button>}</footer></form></dialog>}
  </main></DashboardShell>;
}
