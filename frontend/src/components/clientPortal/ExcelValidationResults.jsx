import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertTriangle, X, FileSpreadsheet } from 'lucide-react';

export default function ExcelValidationResults({ result }) {
  const [tab, setTab] = useState(result.valid ? 'summary' : 'errors');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(true);
  const dialog = useRef(null);
  useEffect(() => { setTab(result.valid ? 'summary' : 'errors'); setPage(0); setOpen(true); }, [result]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    const keydown = event => {
      if (event.key === 'Escape') setOpen(false);
      if (event.key === 'Tab') {
        const controls = [...dialog.current.querySelectorAll('button:not(:disabled),summary')];
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keydown); previous?.focus?.(); };
  }, [open]);
  const errors = tab === 'warnings' ? result.warnings || [] : result.errors || [];
  const warningTab = tab === 'warnings';
  const pages = Math.max(1, Math.ceil(errors.length / 20));
  const StatusIcon = result.valid ? CheckCircle2 : AlertTriangle;
  return <><button type="button" className={`cp-validation-review ${result.valid ? 'is-valid' : 'is-invalid'}`} onClick={() => setOpen(true)}><StatusIcon size={19} /><span>{result.valid ? 'Excel validation passed' : `${result.totalErrors} issue(s) need correction`}<small>View validation report</small></span></button>{open && createPortal(<div className="cp cp-validation-overlay" onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}><section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="cp-validation-title" className={`cp-excel-validation cp-validation-dialog ${result.valid ? 'is-valid' : 'is-invalid'}`}>
    <header><StatusIcon className="cp-validation-hero-icon" /><div><h3 id="cp-validation-title">{result.valid ? 'Excel validation passed' : result.submitted ? 'Excel uploaded with validation issues' : 'Excel needs correction'}</h3><p role="status">{result.valid ? `${result.rowCount} data row(s) validated successfully.` : result.submitted ? `${result.totalErrors} issue(s) found. Your original Excel was uploaded successfully and is available to your account team for review.` : `${result.totalErrors} issue(s) found. The file was not saved. Please retry the upload.`}</p></div><button type="button" aria-label="Close validation report" onClick={() => setOpen(false)}><X size={20} /></button></header>
    <div className="cp-validation-metrics"><span><FileSpreadsheet size={18} /><strong>{result.rowCount || 0}</strong> rows checked</span><span><strong>{result.columns?.length || 0}</strong> columns reviewed</span><span className={result.totalErrors ? 'is-invalid' : 'is-valid'}><strong>{result.totalErrors || 0}</strong> issues</span></div>
    {result.totalWarnings > 0 && <p className="cp-warning-banner">{result.totalWarnings} value(s) need verification. Warnings highlight unusual quantities or category/material combinations; they do not block upload.</p>}
    <div role="tablist" aria-label="Excel validation"><button type="button" role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>Summary</button>{result.totalWarnings > 0 && <button type="button" role="tab" aria-selected={tab === 'warnings'} onClick={() => { setTab('warnings'); setPage(0); }}>Verify ({result.totalWarnings})</button>}<button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>Data preview</button>{!result.valid && <button type="button" role="tab" aria-selected={tab === 'errors'} onClick={() => { setTab('errors'); setPage(0); }}>Errors ({result.totalErrors})</button>}</div>
    {tab === 'summary' ? <div role="tabpanel"><p><strong>Template:</strong> {result.template || 'Layout did not match a supported template'}</p><p><strong>Sheet:</strong> {result.sheet || 'See Errors for details'}</p><div className="cp-validation-scroll cp-validation-summary-scroll"><table className="cp-validation-summary-table" aria-label="Column validation summary"><thead><tr>{['Excel column', 'Column name', 'Filled entries', 'Passed', 'Errors', 'Status'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{(result.columns || []).map(column => <tr key={column.column} className={column.invalid ? 'cp-summary-error-row' : ''}><td><span className="cp-column-letter">{column.column}</span></td><th scope="row">{column.label}</th><td>{column.filled}</td><td className="cp-summary-passed">{column.checked ? Math.max(0, column.checked - column.invalid) : '—'}</td><td className={column.invalid ? 'cp-summary-errors' : ''}>{column.invalid || 0}</td><td><span className={`cp-summary-status ${column.invalid ? 'is-invalid' : column.warnings ? 'cp-validation-warning' : 'is-valid'}`}>{column.invalid || column.warnings ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}{column.invalid ? 'Needs correction' : column.warnings ? `Verify (${column.warnings})` : column.checked ? 'Passed' : 'Header matched'}</span></td></tr>)}{!result.columns?.length && <tr><td colSpan={6}>Column summary is unavailable. Open Errors for the workbook corrections.</td></tr>}</tbody></table></div></div> : tab === 'preview' ? <div role="tabpanel"><p>First {result.preview?.length || 0} data rows. Green cells passed validation; red cells need correction; amber cells need verification. Other cells are shown for review.</p><div className="cp-validation-scroll"><table><thead><tr><th>Excel row</th>{(result.columns || []).map(column => <th key={column.column}>{column.column} · {column.label}</th>)}</tr></thead><tbody>{(result.preview || []).map(row => <tr key={row.row}><td>{row.row}</td>{row.cells.map(cell => <td key={cell.column} className={!cell.valid ? 'is-invalid' : cell.warning ? 'cp-validation-warning' : cell.checked ? 'is-valid' : ''}>{cell.value || '(blank)'}</td>)}</tr>)}</tbody></table></div></div> : <div role="tabpanel"><div className="cp-validation-scroll"><table><thead><tr>{['Sheet', 'Excel row', 'Cell', 'Column', 'Entered value', 'What to fix', 'Allowed values'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{errors.slice(page * 20, (page + 1) * 20).map((error, index) => <tr className={warningTab ? 'cp-validation-warning' : 'is-invalid'} key={`${error.cell}-${index}`}><td>{error.sheet || '—'}</td><td>{error.row || '—'}</td><td>{error.cell || '—'}</td><td>{error.column}</td><td>{error.value || '(blank)'}</td><td>{error.message}</td><td>{error.allowed?.length > 0 ? <details><summary>Show {error.allowed.length} allowed value(s)</summary><p>{error.allowed.join(' · ')}</p></details> : '—'}</td></tr>)}</tbody></table></div><footer><span>{(warningTab ? result.warningsTruncated : result.truncated) ? `Showing the first ${errors.length} of ${warningTab ? result.totalWarnings : result.totalErrors} issues. Re-upload after correction to check the remaining rows.` : `${errors.length} issue(s)`}</span><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>{page + 1} / {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => setPage(value => value + 1)}>Next</button></footer></div>}
  </section></div>, document.body)}</>;
}
