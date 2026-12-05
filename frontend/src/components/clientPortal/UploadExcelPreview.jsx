import React, { useEffect, useRef, useState } from 'react';
import { Download, X, FileSpreadsheet, AlertTriangle, Eye } from 'lucide-react';
import api from '../../services/api';

export default function UploadExcelPreview({ row, downloading, downloadError, onDownload, onClose }) {
  const dialog = useRef(null);
  const [state, setState] = useState({ loading: true });
  const [sheet, setSheet] = useState('');
  const [confirmDownload, setConfirmDownload] = useState(false);
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow;
    dialog.current.showModal(); document.body.style.overflow = 'hidden';
    const controller = new AbortController();
    (async () => {
      try {
        const [{ data }, XLSX] = await Promise.all([
          api.get(`/client-portal/staff/uploads/${row._id}/preview`, { responseType: 'arraybuffer', signal: controller.signal }),
          import('xlsx')
        ]);
        if (controller.signal.aborted) return;
        const workbook = XLSX.read(data, { type: 'array', sheetRows: 10, cellDates: true, cellHTML: false, cellFormula: false });
        const sheets = workbook.SheetNames.filter((_, index) => !workbook.Workbook?.Sheets?.[index]?.Hidden).map(name => {
          const worksheet = workbook.Sheets[name];
          const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
          const columns = Array.from({ length: Math.min(range.e.c + 1, 80) }, (_, index) => XLSX.utils.encode_col(index));
          const rows = Array.from({ length: Math.min(range.e.r + 1, 10) }, (_, r) => columns.map((_, c) => {
            const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
            return cell ? XLSX.utils.format_cell(cell) : '';
          }));
          return { name, columns, rows, clipped: range.e.c >= 80 };
        });
        setState({ sheets }); setSheet(sheets[0]?.name || '');
      } catch (error) {
        if (!controller.signal.aborted) setState({ error: 'We could not preview this workbook. You can download the original file using the button above.' });
      }
    })();
    return () => { controller.abort(); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, [row._id]);
  const current = state.sheets?.find(item => item.name === sheet);
  return <dialog ref={dialog} className="cdu-dialog cdu-excel-preview" aria-labelledby="cdu-preview-title" onCancel={onClose}>
    <header><span className="cdu-preview-icon"><FileSpreadsheet size={25}/></span><div className="cdu-preview-title"><small>WORKBOOK PREVIEW</small><h2 id="cdu-preview-title">{row.name}</h2><p>{row.company} / {row.applicantType} / {row.dataType === 'sales' ? 'Sales data' : 'Purchase data'}</p></div><div className="cdu-preview-buttons"><button type="button" className="cdu-primary" disabled={downloading} onClick={() => setConfirmDownload(true)}><Download size={16}/>{downloading ? 'Downloading...' : 'Download Excel'}</button><button type="button" aria-label="Close Excel preview" onClick={onClose}><X size={20}/></button></div></header>
    {confirmDownload && <section className="cdu-download-alert" role="alert" aria-labelledby="cdu-download-alert-title">
      <h3 id="cdu-download-alert-title">{row.review?.status === 'complete' ? 'Download completed data' : row.review?.downloadedAt ? 'Review timer is already active' : 'Downloading starts your review timer'}</h3>
      <p>{row.review?.status === 'complete' ? 'This data is marked Complete. Downloading it will not restart review reminders.' : row.review?.downloadedAt ? `The timer started on ${new Date(row.review.downloadedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST. Downloading again will not reset it.` : 'Your 7-calendar-day review period starts as soon as the first Excel download is recorded.'}</p>
      {row.review?.status !== 'complete' && <><ol><li><strong>7 days:</strong> Review the Excel and mark the data Complete.</li><li><strong>Next 48 hours:</strong> A grace period applies if the review is incomplete.</li><li><strong>Manager escalation:</strong> If still incomplete, the manager is notified with a further 48 hours to complete the review.</li><li><strong>Admin / Super Admin:</strong> Unresolved reviews are escalated after the manager period.</li></ol><p>Raw data and Partially complete keep the timer active. Only Complete stops review reminders.</p>{row.review?.reminderAt && <p><strong>Current deadline:</strong> {new Date(row.review.reminderAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</p>}</>}
      <div><button type="button" disabled={downloading} onClick={() => setConfirmDownload(false)}>Cancel</button><button type="button" className="cdu-primary" disabled={downloading} onClick={async () => { await onDownload(row); setConfirmDownload(false); }}>{downloading ? 'Starting download…' : 'Confirm & download Excel'}</button></div>
    </section>}
    <div className="cdu-preview-meta"><span><Eye size={16}/>First 10 worksheet rows / original file</span><span>{row.review?.downloadedAt ? 'Review timer started on first download' : 'Preview only - your 7-day review timer starts when you download'}</span></div>
    {row.validation?.valid === false && <div className="cdu-preview-warning"><AlertTriangle size={18}/><span><strong>Template mismatch / data needs review</strong>The original file has been accepted. Review the data and select Raw data if needed.</span></div>}
    {downloadError && <p role="alert" className="cdu-preview-warning">{downloadError}</p>}
    <div className="cdu-preview-body">{state.loading ? <p role="status" className="cdu-preview-empty">Preparing your workbook preview...</p> : state.error ? <p role="alert" className="cdu-preview-empty">{state.error}</p> : <>
      <div className="cdu-sheet-tabs" role="tablist" aria-label="Workbook sheets">{state.sheets?.map(item => <button type="button" role="tab" aria-selected={sheet === item.name} key={item.name} onClick={() => setSheet(item.name)}>{item.name}</button>)}</div>
      <div className="cdu-preview-table"><table aria-label="First 10 Excel rows"><thead><tr><th scope="col">Row</th>{current?.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{current?.rows.map((cells, index) => <tr key={index}><th scope="row">{index + 1}</th>{cells.map((value, c) => <td key={c} title={value}>{value || <span className="cdu-blank-cell">-</span>}</td>)}</tr>)}</tbody></table></div>
      {!current && <p className="cdu-preview-empty">No visible worksheets were found.</p>}{current?.clipped && <p className="cdu-preview-empty">Showing the first 80 columns. Download the workbook to view all columns.</p>}
    </>}</div><footer>The preview shows the uploaded file as received. Download the Excel to review all rows and sheets.</footer>
  </dialog>;
}
