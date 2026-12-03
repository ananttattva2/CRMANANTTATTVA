import React from 'react';
import { Check, Clock3, FileCheck2, History, Circle } from 'lucide-react';
export const reviewStatus = { received: 'File received', in_review: 'Under review', partial: 'Partially received', resubmitted: 'Revised file received', complete: 'Complete' };
const date = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST' : '';
export function TaskItems({ tasks = [], editable = false, onChange }) {
  return <ul className="ur-tasks">{tasks.map(task => <li key={task.id} className={task.done ? 'is-done' : ''}>{editable ? <label><input type="checkbox" checked={Boolean(task.done)} onChange={event => onChange(task.id, event.target.checked)} /><span>{task.text}</span></label> : <><span className="ur-task-icon">{task.done ? <Check size={15}/> : <Circle size={15}/>}</span><span>{task.text}</span></>}{task.done && <small>Resolved{task.resolvedAt ? ` · ${date(task.resolvedAt)}` : ''}</small>}</li>)}</ul>;
}
export function ReviewHistory({ review, staff = false }) {
  if (!review) return null;
  const entries = [...(review.history || [])].reverse();
  return <details className="ur-history"><summary><History size={17}/><span>History <small>Every upload, review and completion</small></span><b>{entries.length}</b></summary><ol>{entries.map(entry => { const round = review.rounds?.find(item => item.id === entry.roundId); return <li key={entry.id}><span className="ur-history-dot"/><div><header><strong>{({ uploaded: 'Client uploaded data', resubmitted: 'Client uploaded revised data', downloaded: 'Account team downloaded Excel', review_sent: 'Review shared with client', completed: 'Data review complete', reminder_sent: 'Review reminder sent' })[entry.type] || entry.type}</strong><time>{date(entry.at)}</time></header><p>{entry.actor?.name || 'Account team'}{entry.filename ? ` · ${entry.filename}` : ''}</p>{round && <><div className="ur-round-counts"><span>{round.tasks.filter(task => task.done).length} resolved</span><span>{round.tasks.filter(task => !task.done).length} pending</span>{staff && <span data-mail={round.emailStatus}>Email {round.emailStatus === 'sent' ? 'sent' : round.emailStatus === 'failed' ? 'pending retry' : 'queued'}</span>}</div><TaskItems tasks={round.tasks}/><blockquote>{round.remarks}</blockquote></>}</div></li>; })}</ol></details>;
}
export default function UploadReviewProgress({ review, uploadedAt, staff = false }) {
  const complete = review?.status === 'complete', hasReview = review?.rounds?.length > 0;
  const receivedAt = review?.uploadedAt || uploadedAt;
  const uploaded = Boolean(receivedAt || review?.latestUpload);
  const latest = review?.rounds?.at(-1);
  const currentRound = [...(review?.rounds || [])].reverse().find(round => String(round.uploadId) === String(review?.latestUpload));
  const verified = uploaded && Boolean(currentRound || ['partial', 'complete'].includes(review?.status));
  const steps = [
    { label: 'Uploaded', done: uploaded, at: receivedAt, waiting: 'Awaiting Excel upload' },
    { label: 'Verified', done: verified, at: currentRound?.at || (verified ? latest?.at : null), waiting: uploaded ? 'Awaiting staff verification' : 'Pending verification' },
    { label: 'Complete', done: complete, at: review?.completedAt, waiting: 'Pending completion' }
  ];
  const firstPending = steps.findIndex(step => !step.done);
  const pending = review?.tasks?.filter(task => !task.done) || [], resolved = review?.tasks?.filter(task => task.done) || [];
  return <section className="ur-progress-panel"><header><div><small>YOUR DATA JOURNEY</small><h3>Submission progress</h3><p>Uploaded by you, verified by your account team, then marked complete.</p></div><span className={`ur-status ${review?.status || 'received'}`}><FileCheck2 size={15}/>{reviewStatus[review?.status] || (uploaded ? 'File received' : 'Awaiting upload')}</span></header><ol className="ur-stepper ur-three-step" aria-label="Data upload progress">{steps.map((step, i) => <li key={step.label} aria-current={!step.done && i === firstPending ? 'step' : undefined} data-state={step.done ? 'done' : i === firstPending ? 'active' : 'pending'}><span>{step.done ? <Check size={15}/> : i + 1}</span><strong>{step.label}</strong><small>{step.at ? date(step.at) : step.done ? 'Completed' : step.waiting}</small></li>)}</ol>{review?.status === 'resubmitted' && <p className="ur-banner">Your revised Excel has been received. The account team will verify the changes against the checklist below.</p>}{review?.downloadedAt && staff && review.reminderAt && <p className="ur-deadline"><Clock3 size={14}/>Review due {date(review.reminderAt)} · 7 working days from the first download</p>}{hasReview && <><div className="ur-review-grid"><section><h4><Check size={16}/>Resolved <b>{resolved.length}</b></h4>{resolved.length ? <TaskItems tasks={resolved}/> : <p>No points resolved yet.</p>}</section><section><h4><Clock3 size={16}/>Pending <b>{pending.length}</b></h4>{pending.length ? <TaskItems tasks={pending}/> : <p>All requested points are complete.</p>}</section></div>{latest?.remarks && <div className="ur-remarks"><strong>Latest account team remarks</strong><p>{latest.remarks}</p></div>}</>}<ReviewHistory review={review} staff={staff}/></section>;
}
