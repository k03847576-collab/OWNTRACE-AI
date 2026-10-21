import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, ArrowRight, Building2, Check, ChevronRight, ClipboardList,
  FileCheck2, FileText, Handshake, LayoutDashboard, LoaderCircle,
  MapPinned, Plus, RefreshCw, ShieldCheck, Sparkles, TriangleAlert, Users,
} from 'lucide-react';

const sections = [
  ['overview', 'Overview', LayoutDashboard],
  ['users', 'User Management', Users],
  ['organizations', 'Organization Management', Building2],
  ['reports', 'Lost & Found Reports', FileText],
  ['matches', 'AI Match Review', Sparkles],
  ['claims', 'Ownership Verification', FileCheck2],
  ['deposits', 'Police / Authority Deposits', MapPinned],
  ['analytics', 'Analytics', Activity],
  ['audit', 'Audit Logs', ClipboardList],
];

async function adminApi(path, options = {}) {
  const token = localStorage.getItem('ot-token');
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

export default function AdminDashboard() {
  const [active, setActive] = useState('overview');
  const [data, setData] = useState(null);
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [overview, matchData] = await Promise.all([
        adminApi('/admin/overview'),
        adminApi('/matches'),
      ]);
      setData(overview);
      setMatches(matchData.matches || []);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const updateRole = async (user, role) => {
    try {
      await adminApi(`/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role,
          orgId: role === 'staff' ? user.orgId || data.organizations[0]?.id : null,
        }),
      });
      setNotice(`Updated access for ${user.name}.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const createOrganization = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    try {
      await adminApi('/admin/organizations', { method: 'POST', body: JSON.stringify(values) });
      form.reset();
      setNotice('Organization created.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const updateOrganization = async (event, organization) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    try {
      await adminApi(`/admin/organizations/${organization.id}`, { method: 'PATCH', body: JSON.stringify(values) });
      setNotice('Organization details updated.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const updateReport = async (report, status) => {
    try {
      await adminApi(`/reports/${report.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`${report.ref} moved to ${status}.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div>
          <div className="eyebrow">PLATFORM ADMINISTRATION</div>
          <h1>Admin dashboard</h1>
          <p>Manage access and review platform activity.</p>
        </div>
        <div className="admin-header-actions">
          {data?.mode === 'demo' && <span className="demo-pill">DEMO DATA</span>}
          <button className="button button-light button-small" onClick={refresh} disabled={loading}>
            {loading ? <LoaderCircle className="spin" size={15}/> : <RefreshCw size={15}/>} Refresh
          </button>
        </div>
      </header>

      {error && <div className="notice admin-notice"><TriangleAlert size={16}/>{error}</div>}
      {notice && !error && <div className="success-inline"><Check size={16}/>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss message">Ã—</button></div>}

      {loading && !data ? (
        <div className="panel admin-loading"><LoaderCircle className="spin"/> Loading administrator dataâ€¦</div>
      ) : error && !data ? (
        <div className="panel admin-empty"><ShieldCheck size={24}/><h2>Admin data is unavailable</h2><p>{error}</p></div>
      ) : data ? (
        <div className="admin-layout">
          <nav className="admin-nav" aria-label="Admin dashboard sections">
            {sections.map(([id, label, Icon]) => (
              <button key={id} className={active === id ? 'active' : ''} onClick={() => setActive(id)}>
                <Icon size={17}/><span>{label}</span><ChevronRight size={14}/>
              </button>
            ))}
          </nav>
          <main className="admin-main" aria-live="polite">
            {active === 'overview' && <Overview data={data} onSelect={setActive}/>}
            {active === 'users' && <UserManagement data={data} onRoleChange={updateRole}/>}
            {active === 'organizations' && <OrganizationManagement data={data} onCreate={createOrganization} onUpdate={updateOrganization}/>}
            {active === 'reports' && <ReportManagement reports={data.reports} onStatusChange={updateReport}/>}
            {active === 'matches' && <MatchReview matches={matches}/>}
            {active === 'claims' && <ClaimReview claims={data.claims} onRefresh={refresh}/>}
            {active === 'deposits' && <Deposits records={data.handover}/>}
            {active === 'analytics' && <Analytics data={data}/>}
            {active === 'audit' && <AuditLogs records={data.audits}/>}
          </main>
        </div>
      ) : null}
    </div>
  );
}

function SectionHeading({ title, description, count }) {
  return <div className="admin-section-heading"><div><h2>{title}</h2><p>{description}</p></div>{count !== undefined && <span>{count}</span>}</div>;
}

function Overview({ data, onSelect }) {
  const stats = [
    ['Users', data.users.length, Users, 'users'],
    ['Organizations', data.organizations.length, Building2, 'organizations'],
    ['Lost reports', data.analytics.lost, FileText, 'reports'],
    ['Found reports', data.analytics.found, MapPinned, 'reports'],
    ['Pending claims', data.analytics.pendingClaims, FileCheck2, 'claims'],
    ['Recovered', data.analytics.recovered, Handshake, 'analytics'],
  ];
  return <>
    <SectionHeading title="Overview" description="A current snapshot of OWNTRACE AI records."/>
    <div className="admin-stat-grid">{stats.map(([label, value, Icon, section]) => <button className="admin-stat" key={label} onClick={() => onSelect(section)}><span><Icon size={18}/></span><small>{label}</small><b>{value}</b></button>)}</div>
    <div className="admin-content-grid">
      <section className="panel admin-panel"><SectionHeading title="Recent activity" description="Latest recorded platform actions."/><AuditList records={data.audits.slice(0, 6)}/><button className="text-link" onClick={() => onSelect('audit')}>Open audit logs <ArrowRight size={14}/></button></section>
      <section className="panel admin-panel"><SectionHeading title="Review queue" description="Items requiring a staff decision."/><div className="admin-queue-row"><FileCheck2/><span><b>Ownership claims</b><small>Human review required</small></span><strong>{data.analytics.pendingClaims}</strong></div><div className="admin-queue-row"><Sparkles/><span><b>Potential matches</b><small>Heuristic leads, not proof</small></span><strong>{data.matches.length}</strong></div><button className="text-link" onClick={() => onSelect('claims')}>Review claims <ArrowRight size={14}/></button></section>
    </div>
    <p className="admin-data-note"><ShieldCheck size={14}/> {data.mode === 'demo' ? 'Demo mode is enabled. The report and user records shown here are local demonstration data.' : 'Showing records returned by the configured backend.'}</p>
  </>;
}

function UserManagement({ data, onRoleChange }) {
  const [resetInfo, setResetInfo] = useState(null);
  const [resetError, setResetError] = useState('');
  const [copied, setCopied] = useState(false);
  const issueReset = async (user) => {
    setResetInfo(null); setResetError(''); setCopied(false);
    try {
      const result = await adminApi(`/admin/users/${user.id}/password-reset`, { method: 'POST' });
      setResetInfo({ ...result, email: user.email });
    } catch (error) { setResetError(error.message); }
  };
  return <>
    <SectionHeading title="User Management" description="Review accounts, assign roles, and initiate secure password recovery." count={data.users.length}/>
    {resetError && <div className="notice">{resetError}</div>}
    {resetInfo && <div className="panel reset-code-panel"><b>One-time recovery code for {resetInfo.email}</b><p>Give this code to the verified account owner through a separate trusted channel. It expires at {new Date(resetInfo.expiresAt).toLocaleTimeString()} and is only shown now.</p><code>{resetInfo.resetToken}</code><button type="button" className="button button-light button-small" onClick={async()=>{try{await navigator.clipboard.writeText(resetInfo.resetToken);setCopied(true)}catch{setResetError('Clipboard access was denied. Select and copy the code manually.')}}}>{copied?'Copied':'Copy code'}</button></div>}
    <div className="panel admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Email</th><th>Organization</th><th>Role</th><th>Access</th><th>Password</th></tr></thead><tbody>{data.users.map((user) => <tr key={user.id}><td>{user.name}</td><td>{user.email}</td><td>{data.organizations.find((org) => org.id === user.orgId)?.name || '?'}</td><td><span className="role-label">{user.role}</span></td><td><select aria-label={`Change role for ${user.name}`} value={user.role} onChange={(event) => onRoleChange(user, event.target.value)}><option value="user">User</option><option value="staff">Organization Staff</option><option value="admin">Administrator</option></select></td><td><button type="button" className="button button-light button-small" onClick={() => issueReset(user)}>Issue code</button></td></tr>)}</tbody></table>{data.users.length === 0 && <EmptyState title="No user accounts" text="Accounts will appear when people register."/>}</div>
    <p className="admin-data-note"><ShieldCheck size={14}/> Staff assignments require an existing organization. Reset codes are stored as hashes and are never included in audit logs.</p>
  </>;
}

function OrganizationManagement({ data, onCreate, onUpdate }) {
  return <><SectionHeading title="Organization Management" description="Add organizations and update their directory details." count={data.organizations.length}/><form className="panel admin-create-form" onSubmit={onCreate}><h3>Add an organization</h3><label>Name<input name="name" minLength="2" maxLength="120" required placeholder="Organization name"/></label><label>Type<input name="type" minLength="2" maxLength="60" required placeholder="College, office, transit hubâ€¦"/></label><button className="button button-dark button-small"><Plus size={15}/> Add organization</button></form><div className="admin-org-list">{data.organizations.map((org) => <form className="panel admin-org-form" key={org.id} onSubmit={(event) => onUpdate(event, org)}><Building2 size={18}/><label>Name<input name="name" defaultValue={org.name} required minLength="2" maxLength="120"/></label><label>Type<input name="type" defaultValue={org.type} required minLength="2" maxLength="60"/></label><button className="button button-light button-small">Save</button></form>)}</div>{data.organizations.length === 0 && <EmptyState title="No organizations yet" text="Create the first organization above."/>}</>;
}

function ReportManagement({ reports, onStatusChange }) {
  const statuses = ['Submitted', 'Under Review', 'Potential Match', 'Verification Required', 'Approved for Collection', 'Recovered', 'Rejected', 'Closed', 'Disputed'];
  return <><SectionHeading title="Lost & Found Reports" description="Review report status and keep records moving." count={reports.length}/><div className="panel admin-report-list">{reports.map((report) => <div className="admin-report-row" key={report.id}><div className="admin-report-kind">{report.type === 'lost' ? 'LOST' : 'FOUND'}</div><div className="admin-report-copy"><b>{report.item}</b><small>{report.ref} Â· {report.category} Â· {report.location}</small></div><span className={`status status-${report.status.toLowerCase().replaceAll(' ', '-')}`}>{report.status}</span><select aria-label={`Update ${report.ref} status`} value={report.status} onChange={(event) => onStatusChange(report, event.target.value)}>{statuses.map((status) => <option key={status}>{status}</option>)}</select></div>)}{reports.length === 0 && <EmptyState title="No reports" text="There are no reports in the current data store."/>}</div></>;
}

function MatchReview({ matches }) {
  return <><SectionHeading title="AI Match Review" description="Candidate pairs from the configured heuristic matcher. Scores are not proof of ownership." count={matches.length}/><div className="admin-match-list">{matches.map((match) => <article className="panel admin-match" key={match.id}><div className="admin-match-score">{match.score}%<small>heuristic</small></div><div><b>{match.lost.item} â†” {match.found.item}</b><p>{match.reasons.join(' Â· ') || 'Limited matching details'}</p><small>{match.lost.ref} Â· {match.found.ref} Â· {match.found.location}</small></div></article>)}{matches.length === 0 && <EmptyState title="No candidate matches" text="Candidate pairs appear as compatible lost and found reports are submitted."/>}</div></>;
}

function ClaimReview({ claims, onRefresh }) {
  const [error, setError] = useState('');
  const review = async (claim, status) => {
    setError('');
    try {
      await adminApi(`/claims/${claim.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onRefresh();
    } catch (requestError) { setError(requestError.message); }
  };
  return <><SectionHeading title="Ownership Verification" description="Review private claimant notes and record a human decision." count={claims.length}/>{error && <div className="notice">{error}</div>}<div className="admin-claim-list">{claims.map((claim) => <article className="panel admin-claim" key={claim.id}><div><span className="eyebrow">{claim.status.toUpperCase()}</span><p>{claim.note || 'No private note was provided.'}</p><small>Submitted {new Date(claim.createdAt).toLocaleString()}</small></div><select aria-label="Record claim decision" value={claim.status} onChange={(event) => review(claim, event.target.value)}><option value="Pending human review">Pending human review</option><option value="Additional Evidence Requested">Request evidence</option><option value="Approved for Collection">Approve collection</option><option value="Rejected">Reject</option><option value="Disputed">Mark disputed</option></select></article>)}{claims.length === 0 && <EmptyState title="No ownership claims" text="Submitted review requests will appear here."/>}</div></>;
}

function Deposits({ records = [] }) {
  return <><SectionHeading title="Police / Authority Deposits" description="Custody records entered by authorized organization staff." count={records.length}/><div className="panel admin-table-wrap"><table className="admin-table"><thead><tr><th>Authority</th><th>Report</th><th>Receipt reference</th><th>Deposit date</th><th>Staff notes</th></tr></thead><tbody>{records.map((record) => <tr key={record.id}><td>{record.authority}</td><td>{record.reportId}</td><td>{record.reference || 'â€”'}</td><td>{new Date(record.date).toLocaleString()}</td><td>{record.notes || 'â€”'}</td></tr>)}</tbody></table>{records.length === 0 && <EmptyState title="No deposit records" text="Authority deposits are recorded from the organization dashboard."/>}</div><p className="admin-data-note"><ShieldCheck size={14}/> These are application records. No police database integration is configured.</p></>;
}

function Analytics({ data }) {
  const statuses = data.reports.reduce((counts, report) => { counts[report.status] = (counts[report.status] || 0) + 1; return counts; }, {});
  return <><SectionHeading title="Analytics" description="Counts computed from the current backend records."/><div className="admin-stat-grid"><Metric label="Lost reports" value={data.analytics.lost}/><Metric label="Found reports" value={data.analytics.found}/><Metric label="Recovered reports" value={data.analytics.recovered}/><Metric label="Pending ownership claims" value={data.analytics.pendingClaims}/></div><section className="panel admin-panel"><SectionHeading title="Reports by status" description="Current report lifecycle totals."/>{Object.entries(statuses).length ? Object.entries(statuses).map(([status, count]) => <div className="analytics-row" key={status}><span>{status}</span><div><i style={{ width: `${Math.max(3, count / Math.max(1, data.reports.length) * 100)}%` }}/></div><b>{count}</b></div>) : <EmptyState title="No analytics yet" text="Reports will be summarized here."/>}</section></>;
}

function Metric({ label, value }) { return <div className="admin-stat"><span><Activity size={18}/></span><small>{label}</small><b>{value}</b></div>; }
function AuditLogs({ records }) { return <><SectionHeading title="Audit Logs" description="Latest recorded account, report, claim, and custody actions." count={records.length}/><section className="panel admin-panel"><AuditList records={records}/>{records.length === 0 && <EmptyState title="No audit events" text="Recorded administrative activity will appear here."/>}</section></>; }
function AuditList({ records }) { return <div className="admin-audit-list">{records.map((record) => <div className="admin-audit-row" key={record.id}><span><Activity size={15}/></span><div><b>{record.action.replaceAll('.', ' ')}</b><small>{record.record || 'Platform'} Â· {new Date(record.date).toLocaleString()}</small></div></div>)}</div>; }
function EmptyState({ title, text }) { return <div className="admin-empty"><ShieldCheck size={22}/><b>{title}</b><p>{text}</p></div>; }
