import React, { useState } from 'react';
import { Users, X } from 'lucide-react';
import api from '../../services/api';
const idOf = value => String(value?._id || value?.id || value || '');
export default function UserTeamsModal({ user, teams, onClose, onSaved }) {
  const userId = idOf(user);
  const leadership = team => [team.manager, team.operationHead].some(value => idOf(value) === userId);
  const [selected, setSelected] = useState(() => teams.filter(team => [team.manager, team.operationHead, ...(team.members || [])].some(value => idOf(value) === userId)).map(idOf));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await api.put(`/teams/user/${encodeURIComponent(userId)}`, { teamIds: selected }); await onSaved(); onClose(); }
    catch (err) { setError(err?.response?.data?.error || 'Unable to save teams. Please try again.'); }
    finally { setBusy(false); }
  };
  return <div className="fixed inset-0 z-[200] grid place-items-center bg-slate-950/50 p-4"><section role="dialog" aria-modal="true" aria-labelledby="user-teams-title" className="w-full max-w-xl rounded-2xl bg-white shadow-xl"><header className="flex items-center justify-between border-b p-5"><div><h2 id="user-teams-title" className="flex items-center gap-2 text-lg font-bold"><Users size={20} />Manage teams</h2><p className="mt-1 text-sm text-slate-500">{user.name || user.email} · Select multiple teams</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Close team assignment"><X /></button></header><div className="space-y-3 p-5"><input autoFocus aria-label="Search teams" placeholder="Search teams…" value={search} onChange={event => setSearch(event.target.value)} className="w-full rounded-lg border p-3" />{error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<div className="max-h-80 space-y-2 overflow-auto">{teams.filter(team => team.name.toLowerCase().includes(search.toLowerCase())).map(team => <label key={idOf(team)} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3"><input type="checkbox" checked={selected.includes(idOf(team))} disabled={busy || leadership(team)} onChange={event => setSelected(current => event.target.checked ? [...current, idOf(team)] : current.filter(id => id !== idOf(team)))} /><span><strong className="block text-sm">{team.name}</strong><small className="text-slate-500">{leadership(team) ? 'Leadership assignment' : team.manager?.name ? `Manager: ${team.manager.name}` : 'Team member'}</small></span></label>)}{!teams.length && <p className="p-4 text-sm text-slate-500">Create a team first to assign this user.</p>}</div></div><footer className="flex items-center justify-between border-t p-5"><span className="text-sm text-slate-500">{selected.length} teams selected</span><div className="flex gap-2"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border px-4 py-2">Cancel</button><button type="button" disabled={busy} onClick={save} className="rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save teams'}</button></div></footer></section></div>;
}
