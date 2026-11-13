import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowDownRight, ArrowRight, ArrowRightLeft, ArrowUpLeft, Bell, BookOpen, Check,
  CheckCircle2, Clock, Eye, FileCheck2, FileText, HeartHandshake, ImageOff,
  Inbox, Key, LoaderCircle, MapPin, Package, Pencil, Plus, Search, Shield, ShieldCheck,
  ShoppingBag, Smartphone, Sparkles, TriangleAlert, Wallet, X,
} from 'lucide-react';
import { CATEGORY_ITEMS, COMMON_COLORS, getAppDateString, getAppMinLostDateString } from '../shared/item-categories.js';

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
  return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function Notice({ children }) {
  return <div className="notice"><TriangleAlert size={17}/><div>{children}</div></div>;
}

function Status({ value }) {
  const normalized = String(value || '').toLowerCase().replaceAll(' ', '-');
  return <span className={`status status-${normalized}`}>{value}</span>;
}

export function CategoryItemGlyph({ category = '', size = 20 }) {
  const cat = String(category || '').toLowerCase();
  if (cat.includes('elect') || cat.includes('phone') || cat.includes('laptop')) {
    return <Smartphone size={size} className="category-glyph" />;
  }
  if (cat.includes('bag') || cat.includes('pack')) {
    return <ShoppingBag size={size} className="category-glyph" />;
  }
  if (cat.includes('wallet') || cat.includes('purse')) {
    return <Wallet size={size} className="category-glyph" />;
  }
  if (cat.includes('key')) {
    return <Key size={size} className="category-glyph" />;
  }
  if (cat.includes('book') || cat.includes('document')) {
    return <BookOpen size={size} className="category-glyph" />;
  }
  return <Package size={size} className="category-glyph" />;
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
    <div className={`report-image ${className}`.trim()} title={report?.item || 'Report item'}>
      {source && !failed
        ? <button className="image-preview-trigger" type="button" onClick={() => setPreviewOpen(true)} aria-label={`Open larger photo of ${report?.item || 'report item'}`}><img src={source} alt={report?.item || 'Report photo'} loading="lazy" onLoad={() => setLoaded(true)} onError={() => { setFailed(true); setLoaded(false); }}/>{!loaded && <span className="report-image-loading"><LoaderCircle className="spin" size={14}/></span>}</button>
        : <div className="report-image-placeholder" title={source ? 'Photo could not be loaded' : 'No photo uploaded'}><CategoryItemGlyph category={report?.category} size={20}/><span className="report-image-caption">{source ? 'Unavailable' : 'No photo uploaded'}</span></div>}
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

function ReportSummary({ report, imageAllowed = true }) {
  return <article className="operational-report-card">
    <ReportImage report={report} allowImage={imageAllowed}/>
    <div className="operational-report-copy">
      <div className="report-meta-header">
        <span className={`eyebrow-pill ${report.type === 'lost' ? 'pill-lost' : 'pill-found'}`}>
          {report.type === 'lost' ? 'LOST' : 'FOUND'} · {report.category}
        </span>
        <span className="report-date-badge"><Clock size={12}/> {shortDate(report.date)}</span>
      </div>
      <h3>{report.item}</h3>
      <p className="report-location"><MapPin size={14}/> {report.location}</p>
      <small className="report-ref">Ref: <b>{report.ref}</b></small>
    </div>
    <div className="report-status-wrap">
      <Status value={report.status}/>
    </div>
  </article>;
}

function Metric({ label, value, text, icon: Icon, colorClass = '', pill = '' }) {
  return (
    <div className={`operational-metric ${colorClass}`.trim()}>
      <div className="operational-metric-top">
        <span className="metric-icon-wrap"><Icon size={20}/></span>
        {pill && <span className="metric-pill">{pill}</span>}
      </div>
      <div className="operational-metric-body">
        <strong>{value}</strong>
        <span className="metric-label">{label}</span>
        <small className="metric-text">{text}</small>
      </div>
    </div>
  );
}

function Empty({ title, text, action, actionText = 'Continue' }) {
  return <div className="operational-empty">
    <div className="empty-icon-wrap"><Inbox size={24}/></div>
    <b>{title}</b>
    <p>{text}</p>
    {action && <Link className="button button-dark button-small" to={action}>{actionText} <ArrowRight size={14}/></Link>}
  </div>;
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
      <div className="operational-heading-copy">
        <span className="eyebrow"><span className="eyebrow-dot"/> USER WORKSPACE</span>
        <h1>Welcome back, {user.name.split(' ')[0]}.</h1>
        <p>Live status of your reports, community leads, and verified recoveries.</p>
      </div>
      <div className="operational-heading-actions">
        <Link className="button button-light" to="/report/found"><ArrowDownRight size={16}/> Report found</Link>
        <Link className="button button-dark" to="/report/lost"><Plus size={16}/> Report lost item</Link>
      </div>
    </header>

    {error && <Notice>{error}</Notice>}

    <section className="operational-metrics" aria-label="Current report statistics">
      <Metric
        label={user.role === 'user' ? 'My reports' : 'Accessible reports'}
        value={ownReports.length}
        text={user.role === 'user' ? 'Active reports tracked' : 'Reports in your scope'}
        icon={FileText}
        colorClass="metric-blue"
        pill="Active"
      />
      <Metric
        label="Potential matches"
        value={state.matches.length}
        text="AI-assisted similarity leads"
        icon={Sparkles}
        colorClass="metric-cyan"
        pill={state.matches.length > 0 ? `${state.matches.length} Leads` : 'Monitoring'}
      />
      <Metric
        label="Unread updates"
        value={unread}
        text="Notifications needing review"
        icon={Bell}
        colorClass="metric-amber"
        pill={unread > 0 ? `${unread} New` : 'Caught up'}
      />
      <Metric
        label="Recovered"
        value={recovered}
        text="Safely returned belongings"
        icon={CheckCircle2}
        colorClass="metric-emerald"
        pill="Verified"
      />
    </section>

    {pendingVerification > 0 && (
      <section className="operational-callout panel">
        <div className="callout-icon-wrap"><Sparkles size={22}/></div>
        <div className="callout-body">
          <b>{pendingVerification} match confirmation request{pendingVerification === 1 ? '' : 's'} awaiting you</b>
          <p>An administrator found a promising lead. Confirming helps reviewers verify ownership; it never authorizes handover automatically.</p>
        </div>
        <Link className="button button-primary button-small" to="/messages">Review requests <ArrowRight size={15}/></Link>
      </section>
    )}

    <section className="operational-grid">
      <div className="panel operational-panel">
        <div className="panel-head">
          <div>
            <h2>Recent reports</h2>
            <p>Your latest lost and found submissions.</p>
          </div>
          <Link className="text-link" to="/reports">View all reports <ArrowRight size={14}/></Link>
        </div>
        {state.reports.length ? (
          <div className="operational-list">
            {state.reports.slice(0, 4).map((report) => <ReportSummary key={report.id} report={report}/>)}
          </div>
        ) : (
          <Empty title="No reports yet" text="Create a lost or found report to begin tracking." action="/report/lost" actionText="Report lost item"/>
        )}
      </div>

      <div className="panel operational-panel">
        <div className="panel-head">
          <div>
            <h2>Possible matches</h2>
            <p>Heuristic leads comparing item descriptions.</p>
          </div>
          <Link className="text-link" to="/matches">Review leads <ArrowRight size={14}/></Link>
        </div>
        {state.matches.length ? (
          <div className="operational-match-list">
            {state.matches.slice(0, 3).map((match) => (
              <div key={match.id} className="operational-match-row">
                <ReportImage report={match.lost}/>
                <div className="match-row-meta">
                  <b>{match.lost.item} ↔ {match.found.item}</b>
                  <p>{match.reasons.join(' · ') || 'Matching category and location lead'}</p>
                </div>
                <div className="match-row-tag">
                  <span className="mini-score">{match.strength || 'Possible lead'}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty title="No leads yet" text="When a community item matches your report, it will appear here." action="/reports" actionText="Check reports"/>
        )}
      </div>
    </section>

    <section className="panel timeline-panel">
      <div className="panel-head">
        <div>
          <h2>What happens next</h2>
          <p>Every claim is protected with authorized human review before handover.</p>
        </div>
      </div>
      <div className="timeline-steps">
        <div className="timeline-step active">
          <div className="timeline-icon"><FileText size={18}/></div>
          <i></i>
          <b>1. Report Logged</b>
          <span>Your item details and date are securely recorded.</span>
        </div>
        <div className="timeline-step">
          <div className="timeline-icon"><Sparkles size={18}/></div>
          <i></i>
          <b>2. AI Lead Detection</b>
          <span>Matching compares descriptions and locations.</span>
        </div>
        <div className="timeline-step">
          <div className="timeline-icon"><ShieldCheck size={18}/></div>
          <i></i>
          <b>3. Ownership Verification</b>
          <span>An authorized reviewer assesses private evidence.</span>
        </div>
        <div className="timeline-step">
          <div className="timeline-icon"><HeartHandshake size={18}/></div>
          <b>4. Safe Handover</b>
          <span>Coordinate supervised return and confirm recovery.</span>
        </div>
      </div>
    </section>
  </>;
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

  const lostCount = reports.filter((r) => r.type === 'lost').length;
  const foundCount = reports.filter((r) => r.type === 'found').length;

  return <>
    <header className="operational-heading">
      <div className="operational-heading-copy">
        <span className="eyebrow"><span className="eyebrow-dot"/> YOUR ACTIVITY</span>
        <h1>My reports</h1>
        <p>{focusedReportId ? 'The specific report linked from your notification is highlighted below.' : 'Search and manage all lost and found reports submitted from your account.'}</p>
      </div>
      <div className="operational-heading-actions">
        <Link className="button button-light" to="/report/found"><ArrowDownRight size={16}/> Report found</Link>
        <Link className="button button-dark" to="/report/lost"><Plus size={16}/> Report lost item</Link>
      </div>
    </header>

    {focusedReportId && (
      <div className="focused-banner">
        <span>Showing single linked report (<b>{focusedReportId}</b>)</span>
        <Link className="text-link" to="/reports">Show all reports <ArrowRight size={14}/></Link>
      </div>
    )}

    {error && <Notice>{error}</Notice>}

    <div className="operational-toolbar">
      <div className="filter-tabs" aria-label="Report type">
        <button type="button" className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>
          All reports <span className="tab-count">{reports.length}</span>
        </button>
        <button type="button" className={filter === 'lost' ? 'selected' : ''} onClick={() => setFilter('lost')}>
          Lost <span className="tab-count">{lostCount}</span>
        </button>
        <button type="button" className={filter === 'found' ? 'selected' : ''} onClick={() => setFilter('found')}>
          Found <span className="tab-count">{foundCount}</span>
        </button>
      </div>

      <label className="operational-search">
        <Search size={16}/>
        <span className="sr-only">Search reports</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by item, reference, category, or location..."
        />
        {query && <button type="button" className="search-clear" onClick={() => setQuery('')}><X size={14}/></button>}
      </label>
    </div>

    <section className="panel operational-panel">
      <div className="operational-list">
        {focusedVisible.map((report) => (
          <div key={report.id} className="operational-report-entry">
            <ReportSummary report={report}/>
            {report.editable && (
              <div className="report-entry-actions">
                <button className="button button-light button-small" type="button" onClick={() => setEditing(report)}>
                  <Pencil size={14}/> Edit details
                </button>
              </div>
            )}
          </div>
        ))}
        {focusedVisible.length === 0 && (
          <Empty
            title={focusedReportId ? 'That report is unavailable' : query ? 'No matching reports found' : 'No reports yet'}
            text={focusedReportId ? 'It may have been removed or belongs to another user.' : query ? 'Try searching for a different keyword or reference code.' : 'When you report an item, it will appear here.'}
            action={focusedReportId ? '/reports' : '/report/lost'}
            actionText={focusedReportId ? 'Show all reports' : 'Create a report'}
          />
        )}
      </div>
    </section>

    {editing && (
      <EditReport
        report={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => { setEditing(null); await refresh(); }}
      />
    )}
  </>;
}

function EditReport({ report, onClose, onSaved }) {
  const lost = report.type === 'lost';
  const todayStr = useMemo(() => getAppDateString(), []);
  const minLostStr = useMemo(() => getAppMinLostDateString(), []);

  const initialCat = CATEGORY_ITEMS[report.category] ? report.category : 'Electronics';
  const catOptions = CATEGORY_ITEMS[initialCat] || ['Other'];
  const itemInCat = catOptions.includes(report.item);
  const colorInList = COMMON_COLORS.includes(report.color);

  const [category, setCategory] = useState(initialCat);
  const [selectedItem, setSelectedItem] = useState(itemInCat ? report.item : 'Other');
  const [customItem, setCustomItem] = useState(itemInCat ? '' : (report.item || ''));
  const [selectedColor, setSelectedColor] = useState(colorInList ? report.color : (report.color ? 'Other' : 'Black'));
  const [customColor, setCustomColor] = useState(colorInList ? '' : (report.color || ''));
  const [description, setDescription] = useState(report.description || '');
  const [location, setLocation] = useState(report.location || '');
  const [date, setDate] = useState(report.date || todayStr);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCategoryChange = (newCat) => {
    setCategory(newCat);
    const options = CATEGORY_ITEMS[newCat] || ['Other'];
    if (!options.includes(selectedItem)) {
      setSelectedItem(options[0]);
      setCustomItem('');
    }
  };

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');

    if (lost) {
      if (date > todayStr) {
        setError('Report date cannot be in the future.');
        setBusy(false);
        return;
      }
      if (date < minLostStr) {
        setError('For lost items, please select a date from the previous 7 days up to today.');
        setBusy(false);
        return;
      }
    } else {
      if (date > todayStr) {
        setError('Report date cannot be in the future.');
        setBusy(false);
        return;
      }
    }

    const finalItem = (selectedItem === 'Other' ? customItem.trim() : selectedItem).trim();
    if (!finalItem || finalItem.length < 2) {
      setError('Please specify an item name (at least 2 characters).');
      setBusy(false);
      return;
    }

    const finalColor = (selectedColor === 'Other' ? customColor.trim() : selectedColor).trim();

    try {
      await api(`/reports/${report.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          item: finalItem,
          category,
          color: finalColor,
          description: description.trim(),
          location: location.trim(),
          date,
        }),
      });
      await onSaved();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  };

  return <div className="modal-shade" role="presentation" onClick={onClose}>
    <form className="modal operational-edit-modal" onSubmit={save} onClick={(event) => event.stopPropagation()}>
      <button className="modal-close" type="button" onClick={onClose} aria-label="Close edit form"><X size={18}/></button>
      <div className="modal-header">
        <span className="modal-icon"><Pencil size={20}/></span>
        <div>
          <span className="eyebrow">EDIT REPORT</span>
          <h2>Reference: {report.ref}</h2>
        </div>
      </div>
      <p className="modal-sub">You can update visible details while this report remains eligible. Ownership evidence is evaluated separately.</p>

      {error && <Notice>{error}</Notice>}

      <div className="form-row">
        <label>
          Category *
          <select value={category} onChange={(e) => handleCategoryChange(e.target.value)}>
            {Object.keys(CATEGORY_ITEMS).map((x) => (
              <option key={x} value={x}>{x}</option>
            ))}
          </select>
        </label>
        <div>
          <label>
            Item name *
            <select
              value={selectedItem}
              onChange={(e) => {
                setSelectedItem(e.target.value);
                if (e.target.value !== 'Other') setCustomItem('');
              }}
            >
              {(CATEGORY_ITEMS[category] || ['Other']).map((itemOpt) => (
                <option key={itemOpt} value={itemOpt}>{itemOpt}</option>
              ))}
            </select>
          </label>
          {selectedItem === 'Other' && (
            <label style={{ marginTop: '8px' }}>
              Custom item name *
              <input
                required
                minLength="2"
                maxLength="120"
                placeholder="Specific item name"
                value={customItem}
                onChange={(e) => setCustomItem(e.target.value)}
              />
            </label>
          )}
        </div>
      </div>

      <div className="form-row">
        <div>
          <label>
            Color
            <select
              value={selectedColor}
              onChange={(e) => {
                setSelectedColor(e.target.value);
                if (e.target.value !== 'Other') setCustomColor('');
              }}
            >
              {COMMON_COLORS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          {selectedColor === 'Other' && (
            <label style={{ marginTop: '8px' }}>
              Custom color
              <input
                maxLength="60"
                placeholder="Custom color description"
                value={customColor}
                onChange={(e) => setCustomColor(e.target.value)}
              />
            </label>
          )}
        </div>
        <label>
          Date *
          <input
            required
            type="date"
            min={lost ? minLostStr : undefined}
            max={todayStr}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <small className="form-helper">
            {lost ? `Past 7 days (${minLostStr} to ${todayStr})` : `Max date: today (${todayStr})`}
          </small>
        </label>
      </div>

      <label>Location *
        <input required minLength="2" maxLength="180" value={location} onChange={(event) => setLocation(event.target.value)}/>
      </label>

      <label>Description *
        <textarea required minLength="8" maxLength="1500" rows="4" value={description} onChange={(event) => setDescription(event.target.value)}/>
      </label>

      <div className="modal-actions">
        <button type="button" className="button button-light" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-dark" disabled={busy}>
          {busy && <LoaderCircle className="spin" size={15}/>} Save report details
        </button>
      </div>
    </form>
  </div>;
}

export function OperationalMatches() {
  const [matches, setMatches] = useState([]);
  const [claim, setClaim] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const result = await api('/matches');
    setMatches(result.matches || []);
  }, []);

  useEffect(() => {
    refresh().catch((requestError) => setError(requestError.message));
  }, [refresh]);

  const submitClaim = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/matches/${claim.id}/claim`, { method: 'POST', body: JSON.stringify({ note }) });
      setClaim(null);
      setNote('');
      setSuccess('Your request was recorded for authorized human review.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) {
        setClaim(null);
        await refresh().catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  };

  return <>
    <header className="operational-heading">
      <div className="operational-heading-copy">
        <span className="eyebrow"><span className="eyebrow-dot"/> A POSSIBLE CONNECTION</span>
        <h1>Potential matches</h1>
        <p>AI-assisted similarity leads comparing report descriptions and locations. Leads never automatically approve a claim.</p>
      </div>
    </header>

    <section className="operational-callout panel">
      <div className="callout-icon-wrap"><ShieldCheck size={22}/></div>
      <div className="callout-body">
        <b>Human review stays in control</b>
        <p>Found-item descriptions and photos remain redacted in community listings to prevent fraudulent claims. Share distinctive private proof only in your verified review request.</p>
      </div>
    </section>

    {error && <Notice>{error}</Notice>}
    {success && <div className="success-inline"><CheckCircle2 size={18}/>{success}</div>}

    <section className="operational-match-cards">
      {matches.map((match) => (
        <article key={match.id} className="panel operational-match-card">
          <header className="match-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="match-chip"><Sparkles size={14}/> {match.label}</span>
              {match.aiVisionBadge && (
                <span className="match-chip" style={{ background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' }}>
                  <Eye size={13}/> {match.aiVisionBadge}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {match.score ? <span className="match-id" style={{ fontWeight: 600 }}>{match.score}% MATCH</span> : null}
              {typeof match.physicalIdentityConfidence === 'number' ? (
                <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', background: match.physicalIdentityConfidence >= 75 ? '#ecfdf5' : '#f8fafc', color: match.physicalIdentityConfidence >= 75 ? '#047857' : '#64748b', fontWeight: 600, border: '1px solid #e2e8f0' }}>
                  Identity: {match.physicalIdentityConfidence}%
                </span>
              ) : null}
              <strong className="match-strength" title="Match lead strength">{match.strength || 'Possible lead'}</strong>
            </div>
          </header>

          <div className="operational-pair">
            <div className="pair-side lost-side">
              <span className="eyebrow">{match.lost.ref ? `${match.lost.ref} · LOST REPORT` : 'LOST REPORT'}</span>
              <div className="pair-photo-wrap"><ReportImage report={match.lost} allowImage={true}/></div>
              <b>{match.lost.item}</b>
              <p>{match.lost.category}{match.lost.color ? ` · ${match.lost.color}` : ''}</p>
              <small><MapPin size={12}/> {String(match.lost.location || '').replace(/Â·/g, '·')} · {shortDate(match.lost.date)}</small>
              {match.lost.status && <span className={`status status-${match.lost.status.toLowerCase().replaceAll(' ', '-')}`} style={{ marginTop: '4px', display: 'inline-block' }}>{match.lost.status}</span>}
            </div>

            <div className="pair-connector">
              <span className="connector-circle"><ArrowRightLeft size={16}/></span>
              <small>COMPARED</small>
            </div>

            <div className="pair-side found-side">
              <span className="eyebrow">{match.found.ref ? `${match.found.ref} · FOUND ITEM` : 'FOUND ITEM'}</span>
              <div className="pair-photo-wrap"><ReportImage report={match.found} allowImage={true}/></div>
              <b>{match.found.item}</b>
              <p>{match.found.category}{match.found.color ? ` · ${match.found.color}` : ''}</p>
              <small><MapPin size={12}/> {String(match.found.location || '').replace(/Â·/g, '·')} · {shortDate(match.found.date)}</small>
              {match.found.status && <span className={`status status-${match.found.status.toLowerCase().replaceAll(' ', '-')}`} style={{ marginTop: '4px', display: 'inline-block' }}>{match.found.status}</span>}
            </div>
          </div>

          {match.isExactImageDuplicate && (
            <div style={{ margin: '6px 0', padding: '5px 10px', background: '#ecfdf5', borderRadius: '6px', border: '1px solid #a7f3d0', color: '#065f46', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Sparkles size={13} style={{ color: '#059669' }} />
              <span>Exact image duplicate detected: 100% duplicate file match</span>
            </div>
          )}

          {/* Multi-Stage Metrics Breakdown */}
          {match.attributeSimilarity !== undefined && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(95px, 1fr))', gap: '6px', margin: '8px 0', padding: '8px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '10px' }}>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>CATEGORY</span>
                <strong style={{ color: match.categoryCompatibility === 'Incompatible' ? '#b91c1c' : '#047857' }}>
                  {match.categoryCompatibility || 'Compatible'}
                </strong>
              </div>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>ATTRIBUTES</span>
                <strong>{typeof match.attributeSimilarity === 'number' ? `${match.attributeSimilarity}%` : 'N/A'}</strong>
              </div>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>APPEARANCE</span>
                <strong>{typeof match.visualAppearanceSimilarity === 'number' ? `${match.visualAppearanceSimilarity}%` : 'No photo'}</strong>
              </div>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>PHYSICAL IDENTITY</span>
                <strong style={{ color: match.physicalIdentityConfidence >= 75 ? '#047857' : (match.physicalIdentityConfidence >= 50 ? '#d97706' : '#64748b') }}>
                  {typeof match.physicalIdentityConfidence === 'number' ? `${match.physicalIdentityConfidence}%` : 'Uncertain'}
                </strong>
              </div>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>LOCATION</span>
                <strong>{typeof match.locationCompatibility === 'number' ? `${match.locationCompatibility}%` : 'Unspecified'}</strong>
              </div>
              <div>
                <span style={{ color: '#64748b', display: 'block', fontWeight: 600 }}>DATE</span>
                <strong>{typeof match.dateCompatibility === 'number' ? `${match.dateCompatibility}%` : 'Unspecified'}</strong>
              </div>
            </div>
          )}

          <div className="match-reasons-wrap">
            <span className="reasons-heading">What may align:</span>
            <div className="reasons-pills">
              {(match.reasons || []).map((r, i) => {
                const isVision = r.includes('AI Vision') || r.includes('AI Visual') || r.includes('Visual');
                return (
                  <span
                    key={i}
                    className="reason-pill"
                    style={isVision ? { background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' } : {}}
                  >
                    {isVision ? <Eye size={12}/> : <Check size={12}/>} {r}
                  </span>
                );
              })}
            </div>
          </div>

          {match.aiRecommendation && (
            <div style={{ margin: '8px 0', padding: '6px 10px', background: '#eff6ff', borderRadius: '6px', borderLeft: '3px solid #3b82f6', color: '#1e40af', fontSize: '11px' }}>
              <strong>AI Assessment:</strong> {match.aiRecommendation}
            </div>
          )}

          {match.cautions?.length > 0 && (
            <p className="operational-cautions"><TriangleAlert size={14}/> Review notes: {match.cautions.join(' ')}</p>
          )}

          <p className="operational-limitations">{match.limitations}</p>

          <footer className="match-card-footer">
            <span className="found-meta"><MapPin size={14}/> Found in {String(match.found.location || '').replace(/Â·/g, '·')} · {shortDate(match.found.date)}</span>
            <button className="button button-dark button-small" type="button" onClick={() => { setClaim(match); setNote(''); }}>
              Request review <ArrowRight size={15}/>
            </button>
          </footer>
        </article>
      ))}

      {matches.length === 0 && (
        <div className="panel">
          <Empty
            title="No possible matches yet"
            text="As new lost and found reports arrive, our heuristic matcher compares items and surfaces promising leads here."
            action="/reports"
            actionText="View your reports"
          />
        </div>
      )}
    </section>

    {claim && (
      <div className="modal-shade" role="presentation" onClick={() => !busy && setClaim(null)}>
        <section className="modal" onClick={(event) => event.stopPropagation()}>
          <button className="modal-close" type="button" onClick={() => setClaim(null)} disabled={busy} aria-label="Close review request"><X size={18}/></button>
          <div className="modal-header">
            <span className="modal-icon"><FileCheck2 size={22}/></span>
            <div>
              <span className="eyebrow">HUMAN REVIEW</span>
              <h2>Request an ownership review</h2>
            </div>
          </div>
          <p className="modal-sub">
            Share a private identifying detail only with the authorized reviewer (e.g. unique scratch, wallpaper description, original receipt, or engraving).
            This request does not approve collection or confirm handover automatically.
          </p>
          <label>
            Private verification note *
            <textarea
              rows="4"
              maxLength="1000"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Describe a private mark, original photo, or serial detail known only to the rightful owner..."
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="button button-light" onClick={() => setClaim(null)} disabled={busy}>Cancel</button>
            <button className="button button-dark" type="button" onClick={submitClaim} disabled={busy}>
              {busy && <LoaderCircle className="spin" size={15}/>} Send for review <ArrowRight size={15}/>
            </button>
          </div>
        </section>
      </div>
    )}
  </>;
}
