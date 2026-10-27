import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight, ArrowRightLeft, CheckCircle2, FileText, ImageOff, Inbox, LoaderCircle,
  MapPin, Pencil, Plus, Search, Sparkles, TriangleAlert, X,
} from 'lucide-react';

async function api(path, options = {}) {
  const token = localStorage.getItem('ot-token');
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return body;
}

const shortDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleDateString();
};

function Notice({ children }) {
  return <div className="notice"><TriangleAlert size={17}/>{children}</div>;
}

function Status({ value }) {
  return <span className={`status status-${String(value).toLowerCase().replaceAll(' ', '-')}`}>{value}</span>;
}

export function ReportImage({ report, className = '', allowImage = true }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const source = allowImage ? report?.images?.[0] || report?.image : '';

  useEffect(() => {
    setPreviewOpen(false);
    setFailed(false);
    setLoaded(false);
  }, [source]);

  return <>
    <div className={`report-image ${className}`.trim()}>
      {source && !failed
        ? <button className="image-preview-trigger" type="button" onClick={() => setPreviewOpen(true)} aria-label={`Open larger photo of ${report?.item || 'report item'}`}><img src={source} alt="" onLoad={() => setLoaded(true)} onError={() => { setFailed(true); setLoaded(false); }}/>{!loaded && <span className="report-image-loading">Loading photo…</span>}</button>
        : <span className="report-image-unavailable"><ImageOff aria-label="No uploaded photo" size={20}/>{source ? 'Photo unavailable' : null}</span>}
    </div>
    {previewOpen && source && <ImagePreviewDialog src={source} alt={`Photo for ${report?.item || 'report item'}`} onClose={() => setPreviewOpen(false)}/>}
  </>;
}

export function ImagePreviewDialog({ src, alt, onClose }) {
  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return <div className="modal-shade image-preview-shade" role="presentation" onClick={onClose}>
    <section className="image-preview-modal" role="dialog" aria-modal="true" aria-label={alt} onClick={(event) => event.stopPropagation()}>
      <button className="modal-close" type="button" onClick={onClose} aria-label="Close image preview"><X size={18}/></button>
      <img src={src} alt={alt}/>
    </section>
  </div>;
}

function ReportSummary({ report, imageAllowed = Boolean(report.editable) }) {
  return <article className="operational-report-card">
    <ReportImage report={report} allowImage={imageAllowed}/>
    <div className="operational-report-copy">
      <div><span className="eyebrow">{report.type === 'lost' ? 'LOST' : 'FOUND'} · {report.category}</span><h3>{report.item}</h3></div>
      <p><MapPin size={14}/>{report.location}</p>
      <small>{report.ref} · {shortDate(report.date)}</small>
    </div>
    <Status value={report.status}/>
  </article>;
}

export function OperationalDashboard({ user }) {
  const [state, setState] = useState({ reports: [], matches: [], notifications: [], verifications: [] });
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setError('');
    try {
      const verificationRequest = user.role === 'user'
        ? api('/match-verifications')
        : Promise.resolve({ verifications: [] });
      const [reports, matches, notifications, verifications] = await Promise.all([
        api('/reports'), api('/matches'), api('/notifications'), verificationRequest,
      ]);
      setState({
        reports: reports.reports || [], matches: matches.matches || [],
        notifications: notifications.notifications || [], verifications: verifications.verifications || [],
      });
    } catch (requestError) {
      setError(requestError.message);
    }
  }, [user.role]);

  useEffect(() => { refresh(); }, [refresh]);
  const ownReports = user.role === 'user' ? state.reports.filter((report) => report.editable) : state.reports;
  const unread = state.notifications.filter((notification) => !notification.read).length;
  const pendingVerification = state.verifications.filter((entry) => entry.status === 'Pending customer confirmation').length;
  const recovered = ownReports.filter((report) => report.status === 'Recovered').length;

  return <>
    <header className="operational-heading">
      <div><span className="eyebrow">YOUR SPACE</span><h1>Welcome back, {user.name.split(' ')[0]}.</h1><p>Live updates from the reports and requests you can access.</p></div>
      <Link className="button button-dark" to="/report/lost"><Plus size={16}/> New report</Link>
    </header>
    {error && <Notice>{error}</Notice>}
    <section className="operational-metrics" aria-label="Current report statistics">
      <Metric label={user.role === 'user' ? 'My reports' : 'Accessible reports'} value={ownReports.length} text={user.role === 'user' ? 'Reported from your account' : 'Available to your role'}/>
      <Metric label="Potential matches" value={state.matches.length} text="Heuristic leads to review"/>
      <Metric label="Unread updates" value={unread} text="Notifications needing attention"/>
      <Metric label="Recovered" value={recovered} text="Reports marked recovered"/>
    </section>
    {pendingVerification > 0 && <section className="operational-callout panel"><Sparkles size={20}/><div><b>{pendingVerification} match confirmation request{pendingVerification === 1 ? '' : 's'} awaiting you</b><p>Your response only helps an administrator review a possible match; it never approves collection automatically.</p></div><Link className="button button-light button-small" to="/messages">Review requests <ArrowRight size={15}/></Link></section>}
    <section className="operational-grid">
      <div className="panel operational-panel"><div className="panel-head"><div><h2>Recent reports</h2><p>Reports available to your account.</p></div><Link className="text-link" to="/reports">View all <ArrowRight size={15}/></Link></div>
        {state.reports.length ? <div className="operational-list">{state.reports.slice(0, 4).map((report) => <ReportSummary key={report.id} report={report}/>)}</div> : <Empty title="No reports yet" text="Create a lost or found report to begin." action="/report/lost"/>}
      </div>
      <div className="panel operational-panel"><div className="panel-head"><div><h2>Possible matches</h2><p>Suggestions, never proof of ownership.</p></div><Link className="text-link" to="/matches">Review <ArrowRight size={15}/></Link></div>
        {state.matches.length ? <div className="operational-match-list">{state.matches.slice(0, 3).map((match) => <div key={match.id} className="operational-match-row"><ReportImage report={match.lost}/><div><b>{match.lost.item} ↔ {match.found.item}</b><p>{match.reasons.join(' · ') || 'Comparable report details'}</p></div><strong>{match.strength}</strong></div>)}</div> : <Empty title="No leads yet" text="Matching checks new active reports automatically." action="/reports"/>}
      </div>
    </section>
  </>;
}

function Metric({ label, value, text }) {
  return <div className="operational-metric"><small>{label}</small><strong>{value}</strong><span>{text}</span></div>;
}

function Empty({ title, text, action }) {
  return <div className="operational-empty"><Inbox size={22}/><b>{title}</b><p>{text}</p>{action && <Link className="text-link" to={action}>Continue <ArrowRight size={14}/></Link>}</div>;
}

export function OperationalReports() {
  const location = useLocation();
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const focusedReportId = new URLSearchParams(location.search).get('report');

  const refresh = useCallback(async () => {
    try {
      setError('');
      const result = await api('/reports');
      setReports(result.reports || []);
    } catch (requestError) { setError(requestError.message); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const visible = useMemo(() => reports.filter((report) => {
    const matchesFilter = filter === 'all' || report.type === filter;
    const haystack = `${report.item} ${report.ref} ${report.category} ${report.location} ${report.status}`.toLowerCase();
    return matchesFilter && haystack.includes(query.trim().toLowerCase());
  }), [filter, query, reports]);
  const focusedVisible = focusedReportId ? visible.filter((report) => report.id === focusedReportId) : visible;

  return <>
    <header className="operational-heading"><div><span className="eyebrow">YOUR ACTIVITY</span><h1>My reports</h1><p>{focusedReportId ? 'The report linked from your notification is shown below.' : 'Search the actual report records available to your account.'}</p></div><div className="split-actions"><Link className="button button-light" to="/report/found">Found item</Link><Link className="button button-dark" to="/report/lost"><Plus size={16}/> Lost item</Link></div></header>
    {focusedReportId && <Link className="text-link" to="/reports">Show all reports</Link>}
    {error && <Notice>{error}</Notice>}
    <div className="operational-toolbar"><div className="filter-tabs" aria-label="Report type"><button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All · {reports.length}</button><button className={filter === 'lost' ? 'selected' : ''} onClick={() => setFilter('lost')}>Lost</button><button className={filter === 'found' ? 'selected' : ''} onClick={() => setFilter('found')}>Found</button></div><label className="operational-search"><Search size={16}/><span className="sr-only">Search reports</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search reports"/></label></div>
    <section className="panel operational-panel"><div className="operational-list">{focusedVisible.map((report) => <div key={report.id} className="operational-report-entry"><ReportSummary report={report}/>{report.editable && <button className="button button-light button-small" type="button" onClick={() => setEditing(report)}><Pencil size={14}/> Edit details</button>}</div>)}{focusedVisible.length === 0 && <Empty title={focusedReportId ? 'That report is unavailable' : 'No matching reports'} text={focusedReportId ? 'It may have been removed or is not available to your account.' : query ? 'Try a different search term.' : 'Create a report to begin.'} action={focusedReportId ? '/reports' : '/report/lost'}/>}</div></section>
    {editing && <EditReport report={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); }}/>}
  </>;
}

function EditReport({ report, onClose, onSaved }) {
  const [form, setForm] = useState({ item: report.item || '', category: report.category || '', color: report.color || '', description: report.description || '', location: report.location || '', date: report.date || '', custody: report.custody || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const save = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await api(`/reports/${report.id}`, { method: 'PATCH', body: JSON.stringify(form) }); await onSaved(); }
    catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  return <div className="modal-shade" role="presentation" onClick={onClose}><form className="modal operational-edit-modal" onSubmit={save} onClick={(event) => event.stopPropagation()}><button className="modal-close" type="button" onClick={onClose} aria-label="Close edit form"><X size={18}/></button><span className="modal-icon"><Pencil/></span><span className="eyebrow">EDIT REPORT</span><h2>{report.ref}</h2><p>You can update report details only while this report remains eligible. Status and ownership evidence are reviewed separately.</p>{error && <Notice>{error}</Notice>}<label>Item name<input required minLength="2" maxLength="120" value={form.item} onChange={(event) => set('item', event.target.value)}/></label><div className="form-row"><label>Category<input required minLength="2" maxLength="40" value={form.category} onChange={(event) => set('category', event.target.value)}/></label><label>Color<input maxLength="60" value={form.color} onChange={(event) => set('color', event.target.value)}/></label></div><label>Location<input required minLength="2" maxLength="180" value={form.location} onChange={(event) => set('location', event.target.value)}/></label><label>Date<input required type="date" value={form.date} onChange={(event) => set('date', event.target.value)}/></label><label>Description<textarea required minLength="8" maxLength="1500" rows="4" value={form.description} onChange={(event) => set('description', event.target.value)}/></label><button className="button button-dark full" disabled={busy}>{busy && <LoaderCircle className="spin" size={15}/>}Save report details</button></form></div>;
}

export function OperationalMatches() {
  const [matches, setMatches] = useState([]);
  const [claim, setClaim] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => { const result = await api('/matches'); setMatches(result.matches || []); }, []);
  useEffect(() => { refresh().catch((requestError) => setError(requestError.message)); }, [refresh]);
  const submitClaim = async () => {
    setBusy(true); setError('');
    try {
      await api(`/matches/${claim.id}/claim`, { method: 'POST', body: JSON.stringify({ note }) });
      setClaim(null); setNote(''); setSuccess('Your request was recorded for authorized human review.'); await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) { setClaim(null); await refresh().catch(() => {}); }
    } finally { setBusy(false); }
  };
  return <>
    <header className="operational-heading"><div><span className="eyebrow">A POSSIBLE CONNECTION</span><h1>Potential matches</h1><p>Each lead is based on matching text and report metadata. It never proves ownership.</p></div></header>
    <section className="operational-callout panel"><Sparkles size={20}/><div><b>Human review stays in control</b><p>Found-item descriptions and images remain redacted here. Share distinctive proof only in the private review request.</p></div></section>
    {error && <Notice>{error}</Notice>}{success && <div className="success-inline"><CheckCircle2 size={18}/>{success}</div>}
    <section className="operational-match-cards">{matches.map((match) => <article key={match.id} className="panel operational-match-card"><header><span className="match-chip"><Sparkles size={13}/>{match.label}</span><strong className="match-strength" title="Rule-based lead strength, not a probability">{match.strength}</strong></header><div className="operational-pair"><div><span className="eyebrow">YOUR LOST REPORT</span><ReportImage report={match.lost}/><b>{match.lost.item}</b><p>{match.lost.category}{match.lost.color ? ` · ${match.lost.color}` : ''}</p></div><ArrowRightLeft aria-hidden="true"/><div><span className="eyebrow">COMMUNITY FOUND ITEM</span><ReportImage report={match.found} allowImage={false}/><b>{match.found.item}</b><p>{match.found.category}{match.found.color ? ` · ${match.found.color}` : ''}</p></div></div><p className="operational-reasons">{match.reasons.join(' · ') || 'Comparable report details'}</p>{match.cautions?.length > 0 && <p className="operational-cautions">Review notes: {match.cautions.join(' ')}</p>}<p className="operational-limitations">{match.limitations}</p><footer><span><MapPin size={14}/>{match.found.location} · {shortDate(match.found.date)}</span><button className="button button-dark button-small" type="button" onClick={() => { setClaim(match); setNote(''); }}>Request review <ArrowRight size={15}/></button></footer></article>)}{matches.length === 0 && <div className="panel"><Empty title="No possible matches yet" text="New active reports are compared automatically." action="/reports"/></div>}</section>
    {claim && <div className="modal-shade" role="presentation" onClick={() => !busy && setClaim(null)}><section className="modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" type="button" onClick={() => setClaim(null)} disabled={busy} aria-label="Close review request"><X size={18}/></button><span className="modal-icon"><FileText/></span><span className="eyebrow">HUMAN REVIEW</span><h2>Request a review</h2><p>Share a private identifying detail only with the authorized reviewer. This does not approve collection or confirm ownership.</p><label>Private note<textarea rows="4" maxLength="1000" value={note} onChange={(event) => setNote(event.target.value)} placeholder="A distinctive mark, original photo, or other ownership evidence"/></label><button className="button button-dark full" type="button" onClick={submitClaim} disabled={busy}>{busy && <LoaderCircle className="spin" size={15}/>}Send for review</button></section></div>}
  </>;
}
