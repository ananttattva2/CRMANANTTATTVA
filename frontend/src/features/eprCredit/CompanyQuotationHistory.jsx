import cancellationAmounts from '../../../../shared/quotationCancellation.cjs';
import React from 'react';
import { Eye, Mail } from 'lucide-react';
import creditPricing from '../../../../shared/eprCreditPricing.cjs';
import { countQuotationServices } from '../../utils/quotationServiceView.mjs';

export function QuotationServiceCounts({ closed, open }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold tabular-nums" title={`${closed} closed / ${open} open services`}>
      <span className="sr-only">{closed} closed, {open} open services</span>
      <span aria-hidden="true" className="text-emerald-700">{closed}</span>
      <span aria-hidden="true" className="text-slate-400">/</span>
      <span aria-hidden="true" className="text-red-600">{open}</span>
    </span>
  );
}

export function CreditRequestButton({ quotation, onRequest }) {
  if (!quotation.items?.some(creditPricing.isCredit)) return null;
  return <button type="button" onClick={() => onRequest(quotation)} className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-700 transition hover:-translate-y-0.5 hover:bg-violet-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500">Request for Credit Change</button>;
}

export function QuotationStatus({ quotation }) {
  const cancelled = (quotation.serviceCancellationHistory || []).filter(entry => entry.status === 'cancelled').reduce((sum, entry) => sum + (entry.items?.length || 1), 0);
  const pending = (quotation.serviceCancellationHistory || []).filter(entry => entry.status === 'review_requested').reduce((sum, entry) => sum + (entry.items?.length || 1), 0);
  const active = quotation.items?.length || 0;
  const approved = ['approved', 'admin_approved'].includes(quotation.status);
  return <div className="flex flex-wrap gap-1.5 text-[11px] font-bold normal-case">
    {cancelled > 0 && <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-red-700">{cancelled} Cancelled</span>}
    {active > 0 && <span className={`rounded-full border px-2.5 py-1 ${approved ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>{cancelled ? `${active} ` : ''}{approved ? 'Approved' : (quotation.status || 'draft').replaceAll('_', ' ')}</span>}
    {pending > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">{pending} cancellation review</span>}
  </div>;
}

export default function CompanyQuotationHistory({ quotations, serviceView, onView, onEdit, onRequestCredit, renderApproval, canRevise, formatDate, formatAmount }) {
  return <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[1200px] text-left text-xs"><thead className="bg-slate-100 uppercase text-slate-500"><tr>{['Quotation No.', 'Date', 'Valid Until', 'Items', 'Amount', 'Cancelled Amount', serviceView ? 'Service Status' : 'Lead Status', 'Email History', 'Quotation Status', 'Actions'].map(heading => <th key={heading} scope="col" className="p-3">{heading}</th>)}</tr></thead><tbody>{quotations.map((row, index) => <tr key={row._id || row.id} className={`border-t ${index === 0 ? 'bg-emerald-50/60' : ''}`}>
    <td className="p-3 font-black text-orange-600"><span className="inline-flex items-center gap-2">{row.quotationNumber || '-'}{index === 0 && <em className="rounded-full bg-emerald-600 px-2 py-1 text-[9px] font-black uppercase not-italic tracking-wide text-white">Latest</em>}</span></td>
    <td className="p-3 font-bold">{formatDate(row.quotationDate || row.createdAt)}</td><td className="p-3 font-bold">{formatDate(row.validUntil)}</td>
    <td className="p-3 font-black">
      {row.serviceSummary?.items.length ?? row.items?.length ?? 0}
      {row.serviceSummary && (
        <ul className="mt-1 space-y-1 font-medium text-slate-700">
          {row.serviceSummary.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              {item.servicesOffered || item.applicableService || item.serviceCategory || item.eprCategory || item.businessCategory || 'Unnamed service'}
              {item.servicesForYear && <span className="text-slate-500"> · {item.servicesForYear}</span>}
            </li>
          ))}
        </ul>
      )}
    </td>
    <td className="p-3 font-black text-orange-600">{row.serviceSummary?.total === null ? 'Shared pricing' : formatAmount(row.serviceSummary?.total ?? (Number(row.grandTotal) || 0))}</td>
    <td className="p-3 font-bold text-red-600">{formatAmount(cancellationAmounts.quotationCancelledAmount(row))}</td>
    <td className="p-3">
      {row.serviceSummary
        ? <span className={`font-black uppercase ${row.serviceSummary.status === 'closed' ? 'text-red-600' : 'text-emerald-700'}`}>{row.serviceSummary.status}</span>
        : <QuotationServiceCounts {...countQuotationServices(row)} />}
    </td>
    <td className="p-3">
      <button type="button" onClick={() => onView(row, 'Email History')} className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-teal-200 bg-white px-3 py-2 font-bold text-teal-800">
        <Mail className="h-3.5 w-3.5" aria-hidden="true" /> View history
      </button>
    </td>
    <td className="p-3 font-black uppercase"><QuotationStatus quotation={row} /></td>
    <td className="p-3"><div className="flex min-w-[340px] flex-wrap items-center gap-2"><button type="button" onClick={() => onView(row)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-3 py-2 font-black text-emerald-700"><Eye className="h-3.5 w-3.5"/> View</button><CreditRequestButton quotation={row} onRequest={onRequestCredit}/>{renderApproval(row)}{canRevise(row) && <button type="button" onClick={() => onEdit(row)} className="rounded-lg border px-3 py-2 font-black text-orange-600">Edit</button>}</div></td>
  </tr>)}</tbody></table></div>;
}
