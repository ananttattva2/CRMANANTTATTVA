import React, { useEffect, useState } from 'react';
import api from '../services/api';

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

  return <section aria-label="Email History" className="mx-auto max-w-3xl space-y-3">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!history && !error && <p role="status">Loading email history…</p>}
    {history?.length === 0 && <p>No quotation emails recorded.</p>}
    {history?.map((entry, index) => <details key={entry._id || index} className="rounded-lg border bg-white p-4">
      <summary className="cursor-pointer">
        <strong>{entry.subject || 'Quotation email'}</strong>
        <span className="ml-3 text-sm text-slate-600">{statusLabels[entry.status]} · {formatDate(entry.sentAt || entry.createdAt)}</span>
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
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const items = quotation.items || [];
  const canCancel = items.length > 1 && quotation.updatedAt && (quotation.source || 'crm').toLowerCase() === 'crm';

  async function submit(index, preview) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post(`/quotations/${quotation._id}/service-cancellations`, {
        index, preview, version: new Date(quotation.updatedAt).toISOString(),
        ...(preview ? {} : { reason, requiresReview: selection.requiresReview })
      });
      if (preview) {
        setSelection({ ...data, index });
        setReason('');
      } else {
        onChange(data.quotation);
        setSelection(null);
        if (data.workflowWarning) setError(data.workflowWarning);
        setNotice(data.requiresReview ? 'Cancellation review requested.' : data.draft ? 'Service cancelled.' : 'Service cancelled. The revised quotation is awaiting approval.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to process the cancellation. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Quotation services" className="mx-auto max-w-3xl space-y-4">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status" className="text-teal-800">{notice}</p>}
    <ul className="divide-y rounded-lg border bg-white">
      {items.map((item, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><strong>{serviceName(item, index)}</strong><div className="text-sm text-slate-600">{[item.serviceCategory, item.servicesForYear].filter(Boolean).join(' · ')}</div></div>
        {canCancel && <button type="button" className={buttonClass} disabled={busy || Boolean(selection)} onClick={() => submit(index, true)}>Cancel Service</button>}
      </li>)}
    </ul>
    {selection && <form className="space-y-3 rounded-lg border bg-white p-4" onSubmit={event => { event.preventDefault(); submit(selection.index, false); }}>
      <h3 className="font-bold">{serviceName(items[selection.index], selection.index)}</h3>
      <p>Current total {formatTotal(quotation.grandTotal)} · Proposed total {formatTotal(selection.total)}</p>
      {selection.combined && <p className="text-sm">A combined pricing group keeps its package price while it contains services.</p>}
      {selection.requiresReview && <p className="text-sm">A purchase order, proforma invoice, or closed service requires review. Admin and Finance will receive the request.</p>}
      <label className="block text-sm font-bold">Cancellation reason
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
        <strong>{serviceName(entry.item, entry.index)}</strong>
        <p>{entry.status === 'review_requested' ? 'Review requested' : 'Cancelled'} · {entry.userName || entry.userEmail} · {formatDate(entry.at)}</p>
        <p className="whitespace-pre-wrap break-words">{entry.reason}</p>
      </article>)}
    </div>}
  </section>;
}
