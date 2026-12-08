import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileSpreadsheet, Search, X } from 'lucide-react';
import '../../styles/temporary-lead-import-report.css';

export function buildTemporaryLeadImportReport(response, sourceRows, fileName) {
  const saved = (response.inserted || []).map(row => ({ ...row, status: 'saved' }));
  const skipped = (response.skipped || []).map(row => ({ ...row, status: 'not_saved' }));
  const rows = [...saved, ...skipped].map(row => ({
    ...row,
    row: (sourceRows[row.row - 2]?.__rowNum__ ?? row.row - 1) + 1,
    companyName: row.companyName || 'Company name missing'
  })).sort((a, b) => a.row - b.row);
  return { fileName, rows, total: rows.length, saved: saved.length, notSaved: skipped.length };
}

export default function TemporaryLeadImportReport({ report, onClose }) {
  const dialog = useRef(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const element = dialog.current, previous = document.activeElement;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = 'hidden';
    return () => { element.close(); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);
  const search = query.trim().toLowerCase();
  const rows = report.rows.filter(row => (filter === 'all' || row.status === filter) &&
    [row.row, row.companyName, row.tempLeadCode, row.duplicate?.code, row.duplicate?.company, row.error].some(value => String(value || '').toLowerCase().includes(search)));
  return createPortal(<dialog ref={dialog} className="tl-import-report" aria-labelledby="tl-import-title" onCancel={onClose}>
    <header><span className="tl-import-icon"><FileSpreadsheet size={24}/></span><div><small>COLD LEADS / EXCEL UPLOAD</small><h2 id="tl-import-title">Bulk upload results</h2><p>{report.fileName}</p></div><button type="button" className="tl-import-close" aria-label="Close upload results" onClick={onClose}><X size={20}/></button></header>
    <div className="tl-import-content">
      <div className="tl-import-summary">
        {[['all', 'Total processed', report.total], ['saved', 'Saved', report.saved], ['not_saved', 'Not saved / skipped', report.notSaved]].map(([value, label, count]) => <button type="button" key={value} data-tone={value} aria-pressed={filter === value} onClick={() => setFilter(value)}><span>{label}</span><strong>{count}</strong><small>{value === 'all' ? 'View every Excel row' : value === 'saved' ? 'New cold leads created' : 'Check the reason below'}</small></button>)}
      </div>
      <p className="tl-import-note">Saved rows were added to CRM. Not saved rows were skipped; duplicate records already exist in CRM and have not been added again.</p>
      <div className="tl-import-toolbar"><label><Search size={17}/><input aria-label="Search upload results" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search company, Excel row, lead ID or reason…"/></label><label className="tl-import-filter"><span>Status</span><select aria-label="Filter upload results" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All results ({report.total})</option><option value="saved">Saved ({report.saved})</option><option value="not_saved">Not saved ({report.notSaved})</option></select></label></div>
      <div className="tl-import-table"><table><thead><tr>{['Excel row', 'Company name', 'Upload status', 'CRM lead ID', 'Result / reason'].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={`${row.row}-${row.status}`}><td>{row.row}</td><td><strong>{row.companyName}</strong></td><td><span className="tl-import-badge" data-status={row.status}>{row.status === 'saved' ? 'Saved' : 'Not saved'}</span></td><td><strong>{row.tempLeadCode || row.duplicate?.code || '—'}</strong>{row.duplicate?.code && <small>Existing {row.duplicate.source === 'permanent' ? 'permanent' : 'cold'} lead</small>}</td><td>{row.status === 'saved' ? 'Cold lead created successfully.' : row.error || 'Row was skipped.'}{row.duplicate?.company && <small>Existing company: {row.duplicate.company}</small>}</td></tr>)}{!rows.length && <tr><td colSpan={5} className="tl-import-empty">No results match this search or status.</td></tr>}</tbody></table></div>
    </div><footer><span>Showing {rows.length} of {report.total} processed rows · Excel row numbers match your uploaded file.</span><button type="button" onClick={onClose}>Done</button></footer>
  </dialog>, document.body);
}
