import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import DashboardShell from '../components/dashboard/DashboardShell'
import api, { readApiError } from '../services/api'
import { exportWithReason } from '../utils/dataExport.mjs'
import { isSummaryDashboardAdmin } from '../utils/defaultLanding.mjs'

const timeFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata'
})

function time(value) {
  return value ? timeFormat.format(new Date(value)) : ''
}

async function getPage(user, before, signal) {
  const { data } = await api.get('/data-exports', { params: { user, before }, signal })
  return data
}

const columns = {
  'Audit reference': row => row._id,
  'User ID': row => row.userId,
  'User': row => row.userName || '',
  'Email': row => row.userEmail || '',
  'Section': row => row.section,
  'File': row => row.filename,
  'Reason': row => row.reason,
  'Authorized (IST)': row => time(row.createdAt),
  'Download started (IST)': row => time(row.downloadStartedAt),
  'Admin email status': row => row.emailStatus || ''
}
const tableColumns = Object.entries(columns).filter(([name]) => !['Audit reference', 'User ID'].includes(name))

export default function DownloadHistory() {
  const [user] = useState(() => JSON.parse(localStorage.getItem('user') || 'null'))
  const isAdmin = isSummaryDashboardAdmin(user)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState({ user: '' })
  const [page, setPage] = useState({ rows: [], nextCursor: null })
  const [busy, setBusy] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    getPage(filter.user, undefined, controller.signal).then(setPage).catch(err => {
      if (!controller.signal.aborted) setError(readApiError(err, 'Unable to load download history.'))
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false)
    })
    return () => controller.abort()
  }, [filter])

  function refresh(value) {
    setError('')
    setBusy(true)
    setPage({ rows: [], nextCursor: null })
    setFilter({ user: value })
  }

  async function loadMore() {
    setBusy(true)
    setError('')
    try {
      const next = await getPage(filter.user, page.nextCursor)
      setPage({ rows: [...page.rows, ...next.rows], nextCursor: next.nextCursor })
    } catch (err) {
      setError(readApiError(err, 'Unable to load more records.'))
    } finally { setBusy(false) }
  }

  async function download() {
    setExporting(true)
    setError('')
    try {
      const records = []
      let cursor
      do {
        const next = await getPage(filter.user, cursor)
        records.push(...next.rows)
        cursor = next.nextCursor
      } while (cursor)
      if (!records.length) return
      const XLSX = await import('xlsx')
      const workbook = XLSX.utils.book_new()
      const rows = records.map(row => Object.fromEntries(Object.entries(columns).map(([label, read]) => [label, read(row)])))
      const sheet = XLSX.utils.json_to_sheet(rows)
      XLSX.utils.book_append_sheet(workbook, sheet, 'Download History')
      const filename = 'CRM-Excel-Download-History.xlsx'
      if (await exportWithReason(filename, () => XLSX.writeFile(workbook, filename))) refresh(filter.user)
    } catch (err) {
      setError(readApiError(err, 'Unable to export download history.'))
    } finally { setExporting(false) }
  }

  return <DashboardShell currentUser={user}>
    <main className="space-y-5 p-5 sm:p-8">
      <header>
        <h1 className="text-3xl font-black text-slate-950">Excel Download History</h1>
        <p className="mt-2 text-sm text-slate-600">{isAdmin ? 'Review Excel exports by CRM user.' : 'Review your Excel exports.'} A blank start time means the download was authorized but the browser start was not recorded.</p>
      </header>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); refresh(search.trim()) }}>
        {isAdmin && <label className="grid gap-1 text-sm font-semibold">User name or email
          <input value={search} onChange={event => setSearch(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" />
        </label>}
        <button disabled={busy || exporting} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-50">{isAdmin ? 'Apply filter' : 'Refresh'}</button>
        <button type="button" onClick={download} disabled={busy || exporting || !page.rows.length} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
          <Download size={16} />{exporting ? 'Preparing Excel…' : 'Download history as Excel'}
        </button>
      </form>
      {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-100"><tr>{tableColumns.map(([name]) => <th key={name} scope="col" className="px-3 py-3">{name}</th>)}</tr></thead>
          <tbody>{page.rows.map(row => <tr key={row._id} className="border-t border-slate-200">
            {tableColumns.map(([name, read]) => <td key={name} className="min-w-28 break-words px-3 py-3 align-top">{read(row) || '—'}</td>)}
          </tr>)}</tbody>
        </table>
        {!page.rows.length && <p className="p-5 text-sm text-slate-600">{busy ? 'Loading download history…' : 'No Excel downloads found.'}</p>}
      </div>
      {page.nextCursor && <button type="button" onClick={loadMore} disabled={busy || exporting} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-50">{busy ? 'Loading…' : 'Load more'}</button>}
    </main>
  </DashboardShell>
}
