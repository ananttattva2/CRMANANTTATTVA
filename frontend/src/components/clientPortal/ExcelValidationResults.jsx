import React, { useEffect, useState } from 'react';

export default function ExcelValidationResults({ result }) {
  const [tab, setTab] = useState(result.valid ? 'summary' : 'errors');
  const [page, setPage] = useState(0);
  useEffect(() => { setTab(result.valid ? 'summary' : 'errors'); setPage(0); }, [result]);
  const errors = result.errors || [];
  const pages = Math.max(1, Math.ceil(errors.length / 20));
  return <section className="cp-excel-validation" aria-label="Excel validation results">
    <header><h3>{result.valid ? 'Excel validation passed' : 'Excel needs correction'}</h3><p role="status">{result.valid ? `${result.rowCount} data row(s) validated successfully.` : `${result.totalErrors} issue(s) found. Nothing was uploaded. Correct the file in Excel and upload it again.`}</p></header>
    <div role="tablist" aria-label="Excel validation"><button type="button" role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>Summary</button>{!result.valid && <button type="button" role="tab" aria-selected={tab === 'errors'} onClick={() => setTab('errors')}>Errors ({result.totalErrors})</button>}</div>
    {tab === 'summary' ? <div role="tabpanel"><p><strong>Template:</strong> {result.template || 'Layout did not match a supported template'}</p><p><strong>Sheet:</strong> {result.sheet || 'See Errors for details'}</p><p><strong>Data rows checked:</strong> {result.rowCount || 0}</p><p>Values are checked against the original template dropdowns, including State and Country lists. Removing Excel validation rules does not bypass these checks.</p></div> : <div role="tabpanel"><div className="cp-validation-scroll"><table><thead><tr>{['Sheet', 'Excel row', 'Cell', 'Column', 'Entered value', 'What to fix', 'Allowed values'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{errors.slice(page * 20, (page + 1) * 20).map((error, index) => <tr key={`${error.cell}-${index}`}><td>{error.sheet || '—'}</td><td>{error.row || '—'}</td><td>{error.cell || '—'}</td><td>{error.column}</td><td>{error.value || '(blank)'}</td><td>{error.message}</td><td>{error.allowed?.length > 0 ? <details><summary>Show {error.allowed.length} allowed value(s)</summary><p>{error.allowed.join(' · ')}</p></details> : '—'}</td></tr>)}</tbody></table></div><footer><span>{result.truncated ? `Showing the first ${errors.length} of ${result.totalErrors} issues. Re-upload after correction to check the remaining rows.` : `${errors.length} issue(s)`}</span><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>{page + 1} / {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => setPage(value => value + 1)}>Next</button></footer></div>}
  </section>;
}
