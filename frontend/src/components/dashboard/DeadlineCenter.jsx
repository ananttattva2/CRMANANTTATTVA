import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock3, X, ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './deadline-center.css';
const buckets = [['24h','24 hours'],['48h','48 hours'],['72h','72 hours'],['7d','7 days']];
const dateLabel = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export default function DeadlineCenter({ currentUser }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [open, setOpen] = useState(false), [bucket, setBucket] = useState('all'), [query, setQuery] = useState(''), [refresh, setRefresh] = useState(0), [page, setPage] = useState(0);
  const dialog = useRef(null);
  const userId = currentUser?._id || currentUser?.id || currentUser?.email;
  useEffect(() => {
    if (!userId) { setLoading(false); return; }
    const controller = new AbortController(); setLoading(true); setError('');
    api.get('/dashboard-insights/deadlines', { signal: controller.signal, ...(refresh ? { params: { refresh } } : {}) }).then(({ data }) => {
      if (!controller.signal.aborted) setData({ ...data, rows: Array.isArray(data?.rows) ? data.rows : [], counts: data?.counts || {}, total: data?.total || 0 });
    }).catch(() => { if (!controller.signal.aborted) setError('Deadline counts could not be loaded. Please refresh to retry.'); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [userId, refresh]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setRefresh(value => value + 1); }, 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement, overflow = document.body.style.overflow;
    dialog.current.showModal(); document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; previous?.focus?.(); };
  }, [open]);
  const select = value => { setBucket(value); setPage(0); setQuery(''); setOpen(true); };
  const rows = (data?.rows || []).filter(row => (bucket === 'all' || (bucket === 'overdue' ? row.overdue : row.bucket === bucket)) && `${row.company} ${row.reference} ${row.rule} ${row.userName}`.toLowerCase().includes(query.toLowerCase()));
  const count = value => data ? (value === 'all' ? data.total : value === 'overdue' ? data.overdue || 0 : data.counts[value] || 0) : '--';
  return <>
    <div className="deadline-navbar" aria-label="Pending deadline counts"><button type="button" className={`deadline-main ${data?.overdue ? 'has-overdue' : ''}`} onClick={() => select('all')} aria-haspopup="dialog"><Clock3 size={16}/><span>Timers</span><b>{count('all')}</b></button><div className="deadline-navbar-buckets">{buckets.map(([id,label]) => <button key={id} type="button" onClick={() => select(id)} aria-label={`${label} deadlines (${count(id)})`}><span>{id === '7d' ? '7 days' : id}</span><b>{count(id)}</b></button>)}</div></div>
    {open && createPortal(<dialog ref={dialog} className="deadline-dialog" aria-labelledby="deadline-heading" onCancel={() => setOpen(false)}><header><span className="deadline-hero-icon"><Clock3 size={25}/></span><div><small>YOUR ACTION CENTER</small><h2 id="deadline-heading">Deadlines & follow-ups</h2><p>Live pending work, grouped by the time allowed for each action.</p></div><button type="button" aria-label="Close deadlines" onClick={() => setOpen(false)}><X size={20}/></button></header>
      <div className="deadline-tabs" aria-label="Filter deadline table">{[['all','All timers'],...buckets,['overdue','Overdue']].map(([id,label]) => <button type="button" key={id} aria-pressed={bucket === id} className={id === 'overdue' ? 'deadline-overdue-tab' : ''} onClick={() => { setBucket(id); setPage(0); }}><span>{label}</span><b>{count(id)}</b></button>)}</div>
      <div className="deadline-toolbar"><span>{rows.length} pending action{rows.length === 1 ? '' : 's'}{data?.updatedAt && <small>Updated {dateLabel(data.updatedAt)} IST</small>}</span><label><Search size={16}/><input aria-label="Search deadlines" placeholder="Company, owner or action..." value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}/></label><button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>Refresh</button></div>
      {error && <p role="alert" className="deadline-error">{error}</p>}
      <div className="deadline-table"><table><thead><tr>{['Action / rule','Company / reference','Owner','Time allowed','Due on (IST)','Status','Action'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{loading && !data ? <tr><td colSpan={7} className="deadline-empty" role="status">Loading your deadlines...</td></tr> : !rows.length ? <tr><td colSpan={7} className="deadline-empty">{error ? 'Please retry to view your pending deadlines.' : 'No pending work in this time bucket.'}</td></tr> : rows.slice(page * 20, (page + 1) * 20).map(row => <tr key={row.id}><td><strong>{row.rule}</strong><small>{row.detail}</small></td><td><strong>{row.company}</strong><small>{row.reference}</small></td><td>{row.userName}</td><td><span className="deadline-period">{buckets.find(([id]) => id === row.bucket)?.[1] || row.bucket}</span></td><td>{dateLabel(row.dueAt)}</td><td><span className={`deadline-status ${row.overdue ? 'overdue' : ''}`}>{row.overdue ? 'Overdue' : 'In progress'}</span></td><td><button type="button" onClick={() => { setOpen(false); navigate(row.path); }} aria-label={`Open ${row.rule} for ${row.company}`}>Open<ArrowUpRight size={14}/></button></td></tr>)}</tbody></table></div>
      <footer><span>Completed actions are excluded. Counts follow your role and active user scope.</span><div><button type="button" disabled={!page} onClick={() => setPage(value => value - 1)}>Previous</button><span>{page + 1} / {Math.max(1, Math.ceil(rows.length / 20))}</span><button type="button" disabled={(page + 1) * 20 >= rows.length} onClick={() => setPage(value => value + 1)}>Next</button></div></footer>
    </dialog>, document.body)}
  </>;
}
