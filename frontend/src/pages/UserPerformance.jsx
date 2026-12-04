import activeUsers from '../../../shared/activeUsers.cjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Clock3, RefreshCw, TrendingUp, Users, FileCheck2, Search } from 'lucide-react';
import DashboardShell from '../components/dashboard/DashboardShell';
import api from '../services/api';

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const panel = 'rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6 motion-safe:transition-all motion-safe:duration-300 hover:shadow-md';
const pageSize = 15;

function dateRange() {
  const today = dateFormat.format(new Date());
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

const displayDate = value => value ? dateTimeFormat.format(new Date(value)) : '—';
const operations = [
  ['onTime', 'Within 48 hours', 'bg-emerald-700 text-white'],
  ['late', 'Over 48 to 72 hours', 'bg-amber-100 text-amber-950'],
  ['veryLate', 'Over 72 hours', 'bg-red-100 text-red-900'],
  ['overdue', 'Open and overdue', 'bg-violet-100 text-violet-900']
];
const sales = [
  ['generated', 'Leads generated', 'bg-teal-800'],
  ['quoted', 'Leads with a quotation', 'bg-teal-600'],
  ['closed', 'Leads closed as won', 'bg-teal-500']
];

function DetailTable({ metric, users, detailRef }) {
  const [page, setPage] = useState(0);
  const { rows, kind, title } = metric;
  const userNames = new Map(users.map(user => [user.id, user.name]));
  const columns = {
    operation: ['Type', 'Assigned at', 'Completed at', 'Completed by', 'Elapsed hours'],
    funnel: ['Generated at', 'Quotations', 'Won at'],
    quotation: ['Generated at'],
    release: ['Unassigned at', 'Last activity']
  };
  function values(row) {
    switch (kind) {
      case 'operation': return [row.kind, displayDate(row.assignedAt), displayDate(row.completedAt), row.completedBy || '—', numberFormat.format(row.hours)];
      case 'funnel': return [displayDate(row.at), row.quotationCount, displayDate(row.closedAt)];
      case 'release': return [displayDate(row.at), displayDate(row.lastActivityAt)];
      default: return [displayDate(row.at)];
    }
  }

  return <section ref={detailRef} tabIndex={-1} aria-label={title} className={`${panel} scroll-mt-6`}>
    <h2 className="text-lg font-bold text-slate-900">{title} <span className="ml-1 text-sm text-slate-500">({numberFormat.format(rows.length)})</span></h2>
    {rows.length === 0 ? <p className="mt-3 text-sm text-slate-600">No matching records.</p> : <>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-700">
            <tr>{['Reference', kind === 'operation' ? 'Activity' : 'Company', 'User', ...columns[kind]].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-3">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <tr key={`${row.id}:${row.userId}`}>
              {[row.reference || '—', row.label || '—', userNames.get(row.userId) || '—', ...values(row)].map((value, index) => <td key={index} className="px-3 py-3 text-slate-700">{value}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>{page * pageSize + 1}–{Math.min(rows.length, (page + 1) * pageSize)} of {rows.length}</span>
        <div className="flex gap-2">
          <button type="button" className={`${field} disabled:opacity-40`} disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className={`${field} disabled:opacity-40`} disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>
    </>}
  </section>;
}

export default function UserPerformance() {
  const [currentUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
  });
  const [range, setRange] = useState(dateRange);
  const [period, setPeriod] = useState(range);
  const [team, setTeam] = useState('');
  const [user, setUser] = useState('');
  const [request, setRequest] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const detailRef = useRef(null);
  useEffect(() => { if (selected) detailRef.current?.focus(); }, [selected]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/dashboard-insights/user-performance', { params: period, signal: controller.signal })
      .then(({ data: result }) => { if (!controller.signal.aborted) setData(result); })
      .catch(err => {
        if (!controller.signal.aborted) {
          setData(null);
          setError(err.response?.data?.error || 'Unable to load performance data.');
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [period, request]);

  const users = (data?.users || []).filter(activeUsers.isActiveUser);
  const teams = [...new Set(users.map(person => person.team))].sort();
  const visibleUsers = users.filter(person => !team || person.team === team).sort((a, b) => a.name.localeCompare(b.name));
  const metrics = useMemo(() => {
    if (!data) return {};
    const ids = new Set(data.users.filter(person => activeUsers.isActiveUser(person) && (!team || person.team === team) && (!user || person.id === user)).map(person => person.id));
    const filter = rows => rows.filter(row => ids.has(row.userId))
      .sort((a, b) => String(b.at || b.completedAt || b.assignedAt).localeCompare(String(a.at || a.completedAt || a.assignedAt)));
    const activity = filter(data.operations);
    const generated = filter(data.funnel);
    return {
      ...Object.fromEntries(operations.map(([id, title]) => [id, { title, kind: 'operation', rows: activity.filter(row => row.stage === id) }])),
      generated: { title: sales[0][1], kind: 'funnel', rows: generated },
      quoted: { title: sales[1][1], kind: 'funnel', rows: generated.filter(row => row.quotationCount > 0) },
      closed: { title: sales[2][1], kind: 'funnel', rows: generated.filter(row => row.closedAt) },
      quotations: { title: 'Quotations generated', kind: 'quotation', rows: filter(data.quotations) },
      unsent: { title: 'Approved · not sent to client', kind: 'quotation', rows: filter(data.quotations).filter(row => row.approved && !row.sent) },
      unassigned: { title: 'Unassigned after 30 days of inactivity', kind: 'release', rows: filter(data.unassigned) }
    };
  }, [data, team, user]);
  const count = id => metrics[id]?.rows.length || 0;
  const completed = count('onTime') + count('late') + count('veryLate');
  const percent = (part, total) => total ? `${numberFormat.format(100 * part / total)}%` : '—';

  return <DashboardShell currentUser={currentUser}>
    <div className="mx-auto max-w-screen-2xl space-y-5 motion-safe:animate-[fadeIn_.4s_ease-out] bg-gradient-to-br from-emerald-50/50 via-slate-50 to-sky-50/40 p-4 sm:p-6">
      <header>
        <h1 className="text-2xl font-black text-slate-950 sm:text-3xl">User Performance</h1>
        <p className="mt-1 text-sm text-slate-600">Operations turnaround and Sales conversion</p>
      </header>
      <form className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4" onSubmit={event => {
        event.preventDefault();
        setPeriod({ ...range });
        setSelected(null);
      }}>
        <label className="grid gap-1 text-sm font-semibold">From<input className={field} type="date" required max={range.to || dateRange().to} value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
        <label className="grid gap-1 text-sm font-semibold">To<input className={field} type="date" required min={range.from} max={dateRange().to} value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
        <button className="rounded-lg bg-teal-800 px-4 py-2 text-sm font-bold text-white" type="submit">Apply dates</button>
        <label className="grid gap-1 text-sm font-semibold">Team<select className={field} value={team} onChange={event => { setTeam(event.target.value); setUser(''); setSelected(null); }}>
          <option value="">All visible teams</option>{teams.map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm font-semibold">User<select className={field} value={user} onChange={event => { setUser(event.target.value); setSelected(null); }}>
          <option value="">All visible users</option>{visibleUsers.map(person => <option key={person.id} value={person.id}>{person.name}{person.active ? '' : ' (inactive)'}</option>)}
        </select></label>
        <button className={`${field} flex items-center gap-2`} type="button" onClick={() => { setSelected(null); setRequest(value => value + 1); }}><RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh</button>
      </form>
      {loading && <p role="status" className={panel}>Loading user performance…</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!loading && data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ['Total users', users.filter(person => (!team || person.team === team) && (!user || person.id === user)).length, Users, 'from-emerald-50 to-green-100/70', 'text-emerald-700'],
            ['Total operations', completed + count('overdue'), Clock3, 'from-sky-50 to-cyan-100/70', 'text-sky-700'],
            ['Total sales leads', count('generated'), TrendingUp, 'from-violet-50 to-purple-100/70', 'text-violet-700'],
            ['Conversion rate', percent(count('closed'), count('generated')), FileCheck2, 'from-amber-50 to-orange-100/70', 'text-orange-700']
          ].map(([label, value, Icon, gradient, tone]) => <article key={label} className={`flex items-center gap-4 rounded-2xl border border-white bg-gradient-to-br ${gradient} p-5 shadow-sm motion-safe:transition-transform motion-safe:duration-300 hover:-translate-y-1`}><span className={`rounded-2xl bg-white/70 p-3 ${tone}`}><Icon className="h-6 w-6"/></span><div><p className="text-xs font-semibold text-slate-600">{label}</p><p className="mt-1 text-3xl font-black tabular-nums text-slate-900">{value}</p></div></article>)}
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <section className={panel} aria-labelledby="operations-performance">
            <div className="flex items-center justify-between gap-3">
              <h2 id="operations-performance" className="flex items-center gap-2 text-xl font-black text-slate-900"><Clock3 className="h-5 w-5 text-teal-700" aria-hidden="true" />Operations</h2>
              <span className="text-sm font-bold text-teal-800">{percent(count('onTime'), completed)} within 48 hours</span>
            </div>
            <p className="mb-4 mt-2 text-sm text-slate-600">Calendar to-dos and follow-ups assigned in the selected period. Timing uses elapsed hours.</p>
            <div className="flex flex-col items-center gap-5 sm:flex-row"><div className="relative h-40 w-40 shrink-0 rounded-full" role="img" aria-label={`${completed + count('overdue')} total operations`} style={{ background: `conic-gradient(#059669 0 ${100 * count('onTime') / (completed + count('overdue') || 1)}%, #fbbf24 0 ${100 * (count('onTime') + count('late')) / (completed + count('overdue') || 1)}%, #fb7185 0 ${100 * completed / (completed + count('overdue') || 1)}%, #a78bfa 0 100%)` }}><div className="absolute inset-5 flex flex-col items-center justify-center rounded-full bg-white"><strong className="text-4xl font-black text-slate-900">{completed + count('overdue')}</strong><span className="text-xs text-slate-500">Total operations</span></div></div><div className="w-full space-y-2">
              {operations.map(([id, label, tone]) => <button key={id} type="button" aria-pressed={selected === id} onClick={() => setSelected(id)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-bold motion-safe:transition-transform hover:translate-x-1 hover:brightness-95 ${tone}`}>
                {label}<span className="flex items-center gap-2"><strong className="text-xl">{numberFormat.format(count(id))}</strong><ArrowUpRight aria-hidden="true" className="h-4 w-4" /></span>
              </button>)}
            </div></div>
          </section>
          <section className={panel} aria-labelledby="sales-performance">
            <div className="flex items-center justify-between gap-3">
              <h2 id="sales-performance" className="flex items-center gap-2 text-xl font-black text-slate-900"><TrendingUp className="h-5 w-5 text-teal-700" aria-hidden="true" />Sales</h2>
              <span className="text-sm font-bold text-teal-800">{percent(count('closed'), count('generated'))} won</span>
            </div>
            <p className="mb-3 mt-2 text-sm text-slate-600">Leads generated in the selected period, with quotation and win outcomes through the end date.</p>
            {sales.map(([id, label, tone]) => <button key={id} type="button" aria-pressed={selected === id} onClick={() => setSelected(id)}
              className="mb-2 block w-full rounded-lg px-2 py-1 text-left hover:bg-slate-50">
              <span className="mb-1 flex justify-between gap-2 text-sm font-bold text-slate-800">{label}<span>{numberFormat.format(count(id))}</span></span>
              <span aria-hidden="true" className="block h-3 rounded-full bg-slate-100">
                <span className={`block h-full rounded-full motion-safe:transition-all motion-safe:duration-700 ${tone}`} style={{ width: `${count('generated') ? 100 * count(id) / count('generated') : 0}%` }} />
              </span>
            </button>)}
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {['quotations', 'unassigned', 'unsent'].map(id => <button key={id} type="button" aria-pressed={selected === id} onClick={() => setSelected(id)}
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-bold hover:brightness-95 ${id === 'unassigned' ? 'bg-orange-100 text-orange-950' : 'bg-teal-50 text-teal-900'}`}>
                {metrics[id].title}<strong className="text-lg">{numberFormat.format(count(id))}</strong>
              </button>)}
            </div>
          </section>
        </div>
        <section className={panel} aria-label="User performance details">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-lg font-black text-slate-900"><Users className="h-5 w-5 text-emerald-700"/>User Performance Details</h2><label className="flex items-center gap-2 rounded-lg border px-3 py-2"><Search className="h-4 w-4 text-slate-400"/><input aria-label="Search users and teams" placeholder="Search users, teams…" value={search} onChange={event => setSearch(event.target.value)} className="min-w-0 text-sm outline-none"/></label></div>
          <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm"><thead className="bg-emerald-50 text-xs text-slate-600"><tr>{['User', 'Team', 'Leads generated', 'Quotations', 'Won', 'Pending operations', 'Conversion', 'Approved · unsent', 'Status'].map(label => <th key={label} scope="col" className="px-3 py-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleUsers.filter(person => (!user || person.id === user) && `${person.name} ${person.team}`.toLowerCase().includes(search.toLowerCase())).map(person => {
            const amount = id => (metrics[id]?.rows || []).filter(row => row.userId === person.id).length;
            return <tr key={person.id} className="transition-colors hover:bg-slate-50"><td className="px-3 py-3 font-semibold"><span className="mr-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{person.name.split(' ').map(word => word[0]).slice(0, 2).join('')}</span>{person.name}</td><td className="px-3 py-3"><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{person.team}</span></td>{['generated', 'quotations', 'closed', 'overdue'].map(id => <td key={id} className="px-3 py-3 tabular-nums">{amount(id)}</td>)}<td className="px-3 py-3 font-bold text-emerald-700">{percent(amount('closed'), amount('generated'))}</td><td className="px-3 py-3 font-bold text-amber-700">{amount('unsent')}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${person.active ? 'bg-green-50 text-green-700' : 'bg-orange-50 text-orange-700'}`}>{person.active ? 'Active' : 'Inactive'}</span></td></tr>;
          })}</tbody></table></div>
        </section>
        {metrics[selected] && <DetailTable key={selected} users={users} metric={metrics[selected]} detailRef={detailRef} />}
      </>}
    </div>
  </DashboardShell>;
}
