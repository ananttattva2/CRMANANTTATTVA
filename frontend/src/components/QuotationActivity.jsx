import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { Mail, Layers, Ban } from 'lucide-react';

const buttonClass = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-teal-800 disabled:opacity-50';
const statusLabels = { accepted: 'Accepted for delivery', failed: 'Failed', processing: 'Awaiting send result' };
const formatDate = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', timeZoneName: 'short' }) : 'Date unavailable';
const serviceName = (item, index) => item.servicesOffered || item.applicableService || item.serviceCategory || `Service ${index + 1}`;
const formatTotal = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value) || 0);

export function QuotationEmailHistory({ quotationId }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(null);
  const endpoint = `/quotations/${quotationId}/email-history`;

  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint, { signal: controller.signal })
      .then(({ data }) => setHistory(data.history))
      .catch(() => {
        if (!controller.signal.aborted) setError('Unable to load email history. Reopen the tab to retry.');
      });
    return () => controller.abort();
  }, [endpoint]);

  async function download(entry) {
    setDownloading(entry._id);
    setError('');
    try {
      const { data } = await api.get(`${endpoint}/${entry._id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = entry.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setError('Unable to download the archived PDF.');
    } finally {
      setDownloading(null);
    }
  }

  return <section aria-label="Email History" className="mx-auto max-w-4xl motion-safe:animate-[fadeIn_.3s_ease-out] space-y-4">
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    <header className="rounded-2xl bg-gradient-to-br from-slate-900 to-teal-900 p-6 text-white shadow-lg"><Mail className="mb-3 h-7 w-7 text-teal-200"/><h2 className="text-xl font-bold">Email activity</h2><p className="mt-2 text-sm text-teal-100">A complete record of quotation emails, revisions and archived documents.</p><span className="mt-4 inline-block rounded-full bg-white/10 px-3 py-1 text-xs">{history?.length || 0} recorded attempts</span></header>
    {!history && !error && <p role="status">Loading email history…</p>}
    {history?.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><Mail className="mx-auto mb-3 h-8 w-8 text-slate-300"/><h3 className="font-bold text-slate-800">No emails sent yet</h3><p className="mt-2 text-sm text-slate-500">Send the approved quotation to your client to start the activity timeline.</p></div>}
    {history?.map((entry, index) => <details key={entry._id || index} className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-teal-200 hover:shadow-md">
      <summary className="cursor-pointer text-slate-800">
        <strong>{entry.subject || 'Quotation email'}</strong>
        <span className="ml-3 text-sm text-slate-600"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${entry.status === 'accepted' ? 'bg-emerald-50 text-emerald-700' : entry.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{statusLabels[entry.status] || entry.status}</span> · {formatDate(entry.sentAt || entry.createdAt)}</span>
      </summary>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 break-words text-sm">
        <dt className="font-bold">Sent by</dt><dd>{[entry.senderName, entry.senderEmail].filter(Boolean).join(' · ') || 'Unavailable'}</dd>
        <dt className="font-bold">To</dt><dd>{entry.to}</dd>
        <dt className="font-bold">CC</dt><dd>{entry.cc?.join(', ') || '—'}</dd>
        <dt className="font-bold">Revision</dt><dd>{entry.revision ?? 'Unavailable'}</dd>
        {entry.rejectedRecipients?.length > 0 && <><dt className="font-bold">Rejected recipients</dt><dd>{entry.rejectedRecipients.join(', ')}</dd></>}
      </dl>
      {entry.error && <p className="mt-3 text-sm text-red-700">{entry.error}</p>}
      <p className="my-3 whitespace-pre-wrap break-words text-sm">{entry.body || 'Email message unavailable for this entry.'}</p>
      {entry.html && <details className="mb-3 text-sm">
        <summary className="cursor-pointer font-bold text-teal-800">View formatted email</summary>
        <iframe title={`Archived email: ${entry.subject}`} sandbox="" loading="lazy" className="mt-2 h-72 w-full rounded border"
          srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">${entry.html}`} />
      </details>}
      {entry.filename
        ? <button type="button" className={buttonClass} disabled={Boolean(downloading)} onClick={() => download(entry)}>{downloading === entry._id ? 'Downloading…' : 'Download archived PDF'}</button>
        : <p className="text-sm text-slate-600">Archived PDF unavailable.</p>}
    </details>)}
  </section>;
}

export function QuotationServiceCancellations({ quotation, onChange }) {
  const [selection, setSelection] = useState(null);
  const [checked, setChecked] = useState([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const items = quotation.items || [];
  const canCancel = items.length > 0 && quotation.updatedAt && (quotation.source || 'crm').toLowerCase() === 'crm';

  async function submit(indices, preview) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post(`/quotations/${quotation._id}/service-cancellations`, {
        indices, preview, version: new Date(quotation.updatedAt).toISOString(),
        ...(preview ? {} : { reason, requiresReview: selection.requiresReview })
      });
      if (preview) {
        setSelection({ ...data, indices });
        setReason('');
      } else {
        onChange(data.quotation);
        setSelection(null);
        setChecked([]);
        if (data.workflowWarning) setError(data.workflowWarning);
        setNotice(data.requiresReview ? 'Cancellation review requested.' : data.draft ? 'Service cancelled.' : 'Service cancelled. The revised quotation is awaiting approval.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to process the cancellation. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Quotation services" className="mx-auto max-w-4xl motion-safe:animate-[fadeIn_.3s_ease-out] space-y-5">
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="text-teal-800">{notice}</p>}
    <header className="rounded-2xl bg-gradient-to-br from-slate-900 to-teal-900 p-6 text-white shadow-lg">
      <div className="flex items-center gap-3"><Layers className="h-6 w-6"/><h2 className="text-xl font-bold">Quotation services</h2></div>
      <p className="mt-2 text-sm text-teal-100">Manage services together. One cancellation, one shared remark.</p>
      <div className="mt-5 flex gap-2 text-xs font-semibold"><span className="rounded-full bg-white/10 px-3 py-1.5">{items.length} active services</span><span className="rounded-full bg-white/10 px-3 py-1.5">{formatTotal(quotation.grandTotal)}</span></div>
    </header>
    {canCancel && <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-100 bg-white/95 p-4 shadow-sm backdrop-blur">
      <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold text-slate-700"><input type="checkbox" className="h-4 w-4 accent-teal-700" disabled={busy || Boolean(selection)} checked={checked.length === items.length} onChange={event => setChecked(event.target.checked ? items.map((_, index) => index) : [])}/>Select all <span className="text-slate-400">{checked.length} selected</span></label>
      <button type="button" disabled={busy || Boolean(selection) || !checked.length} onClick={() => submit(checked, true)} className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-red-700 disabled:opacity-40"><Ban className="h-4 w-4"/>{busy ? 'Preparing…' : `Cancel selected (${checked.length})`}</button>
    </div>}
    <ul className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {items.map((item, index) => <li key={index} className={`flex items-center gap-4 border-b border-slate-100 p-5 last:border-0 motion-safe:transition-colors ${checked.includes(index) ? 'bg-teal-50' : 'hover:bg-slate-50'}`}>
        {canCancel && <input aria-label={`Select ${serviceName(item, index)}`} type="checkbox" className="h-4 w-4 accent-teal-700" disabled={busy || Boolean(selection)} checked={checked.includes(index)} onChange={event => setChecked(current => event.target.checked ? [...current, index] : current.filter(value => value !== index))}/>}
        <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-sm font-bold text-teal-700 sm:flex">{String(index + 1).padStart(2, '0')}</span>
        <div className="min-w-0 flex-1"><strong className="text-sm text-slate-900">{serviceName(item, index)}</strong><div className="mt-1 text-xs text-slate-500">{[item.serviceCategory, item.servicesForYear].filter(Boolean).join(' · ')}</div></div>
        {canCancel && <button type="button" className={`${buttonClass} hover:border-red-200 hover:bg-red-50 hover:text-red-700`} disabled={busy || Boolean(selection)} onClick={() => submit([index], true)}>Cancel Service</button>}
      </li>)}
    </ul>
    {selection && <form className="space-y-4 rounded-2xl border border-red-200 bg-white p-6 shadow-lg" onSubmit={event => { event.preventDefault(); submit(selection.indices, false); }}>
      <h3 className="font-bold">Cancel {selection.indices.length} selected service(s)</h3>
      <p>Current total {formatTotal(quotation.grandTotal)} · Proposed total {formatTotal(selection.total)}</p>
      {selection.combined && <p className="text-sm">A combined pricing group keeps its package price while it contains services.</p>}
      {selection.requiresReview && <p className="text-sm">A purchase order, proforma invoice, or closed service requires review. Admin and Finance will receive the request.</p>}
      <label className="block text-sm font-bold">Shared cancellation remark
        <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} required className="mt-1 block w-full rounded-lg border p-2 font-normal" />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass} disabled={busy} onClick={() => setSelection(null)}>Back</button>
        <button type="submit" className={buttonClass} disabled={busy || !reason.trim()}>{busy ? 'Saving…' : selection.requiresReview ? 'Request Review' : 'Confirm Cancellation'}</button>
      </div>
    </form>}
    {quotation.serviceCancellationHistory?.length > 0 && <div className="space-y-2">
      <h3 className="font-bold">Cancellation History</h3>
      {[...quotation.serviceCancellationHistory].reverse().map((entry, index) => <article key={index} className="rounded-lg border bg-white p-4 text-sm">
        <strong>{(entry.items || [entry.item]).map((item, i) => serviceName(item, i)).join(', ')}</strong>
        <p>{entry.status === 'review_requested' ? 'Review requested' : 'Cancelled'} · {entry.userName || entry.userEmail} · {formatDate(entry.at)}</p>
        <p className="whitespace-pre-wrap break-words">{entry.reason}</p>
      </article>)}
    </div>}
  </section>;
}
