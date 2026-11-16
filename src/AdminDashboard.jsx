import React, { useCallback, useEffect, useState } from 'react';
import { useRef } from 'react';
import {
  Activity, Archive, ArrowRight, Building2, Check, ChevronRight, ClipboardList, Clock,
  Eye, FileCheck2, FileText, Handshake, Inbox, Info, LayoutDashboard, LoaderCircle,
  Flag, MapPinned, MessageCircle, Package, Plus, RefreshCw, Search, Send, ShieldCheck, Sparkles, Trash2, TriangleAlert, User, Users, X,
} from 'lucide-react';
import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { getAllowedClaimTransitions, getAllowedReportTransitions } from '../shared/workflow-transitions.js';
import { canApplyConversationResponse } from '../shared/conversation-selection.js';
import { ReportImage } from './OperationalWorkspace.jsx';
import { ConversationReportImage, ImageAttachmentPicker, SecureMessageAttachment } from './ConversationMedia.jsx';
import { newOwnershipVerification, OwnershipVerificationChecklist } from './OwnershipVerificationChecklist.jsx';

const sections = [
  ['overview', 'Overview', LayoutDashboard],
  ['users', 'User Management', Users],
  ['organizations', 'Organization Management', Building2],
  ['reports', 'Lost & Found Reports', FileText],
  ['assets', 'Asset Management', Package],
  ['matches', 'Possible Matches', Sparkles],
  ['confirmations', 'Customer Confirmations', MessageCircle],
  ['messages', 'Customer Messages', MessageCircle],
  ['claims', 'Ownership Verification', FileCheck2],
  ['deposits', 'Police / Authority Deposits', MapPinned],
  ['analytics', 'Analytics', Activity],
  ['audit', 'Audit Logs', ClipboardList],
];

async function adminApi(path, options = {}) {
  const token = localStorage.getItem('ot-token');
  const isFormData = options.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || `Request failed (${response.status}).`); error.status = response.status; throw error; }
  return body;
}

export default function AdminDashboard() {
  const location = useLocation();
  const [active, setActive] = useState('overview');
  const [data, setData] = useState(null);
  const [matches, setMatches] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [messageReportId, setMessageReportId] = useState('');
  const [focusedVerificationId, setFocusedVerificationId] = useState('');
  const [focusedClaimId, setFocusedClaimId] = useState('');
  const [focusedReportIds, setFocusedReportIds] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [overview, matchData, verificationData] = await Promise.all([
        adminApi('/admin/overview'),
        adminApi('/matches'),
        adminApi('/match-verifications'),
      ]);
      setData(overview);
      setMatches(matchData.matches || []);
      setVerifications(verificationData.verifications || []);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const section = params.get('section');
    if (section && sections.some(([id]) => id === section)) setActive(section);
    if (section === 'messages') setMessageReportId(params.get('report') || '');
    if (section === 'confirmations') setFocusedVerificationId(params.get('verification') || '');
  }, [location.search]);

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
      if (requestError.status === 409) await refresh();
    }
  };

  const moderateReport = async (report, action, reason) => {
    try {
      await adminApi(`/admin/reports/${report.id}/moderation`, {
        method: 'PATCH',
        body: JSON.stringify({ action, reason }),
      });
      setNotice(action === 'flag' ? `${report.ref} was marked for additional review.` : `${report.ref} is no longer marked for additional review.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await refresh();
      throw requestError;
    }
  };

  const archiveAsset = async (asset, reason) => {
    try {
      await adminApi(`/admin/assets/${asset.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setNotice(`${asset.item} was archived. Its record and linked reports were preserved.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await refresh();
      throw requestError;
    }
  };

  const openMatchReports = (match) => {
    setFocusedReportIds([match.lost.id, match.found.id]);
    setActive('reports');
  };

  const openCustomerMessage = (report) => {
    setMessageReportId(report.id);
    setActive('messages');
  };
  const openClaimReview = (claim) => {
    if (!claim?.id) return;
    setFocusedClaimId(claim.id);
    setActive('claims');
  };

  const requestMatchConfirmation = async (match, reRequest = false) => {
    try {
      await adminApi('/admin/match-verifications', {
        method: 'POST',
        body: JSON.stringify({ lostId: match.lost.id, foundId: match.found.id, reRequest }),
      });
      setNotice(reRequest ? 'A new customer-confirmation request was sent.' : 'Customer confirmation was requested.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await refresh();
    }
  };

  const reviewMatchConfirmation = async (verification) => {
    try {
      await adminApi(`/admin/match-verifications/${verification.id}/review`, { method: 'POST' });
      setNotice('Customer confirmation was marked as reviewed. No claim or report status was changed.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await refresh();
    }
  };

  const updateMatchStatus = async (match, status) => {
    try {
      await adminApi(`/admin/matches/${match.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(`Match status updated to ${status}.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await refresh();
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
      {notice && !error && <div className="success-inline"><Check size={16}/>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}

      {loading && !data ? (
        <div className="panel admin-loading"><LoaderCircle className="spin"/> Loading administrator data...</div>
      ) : error && !data ? (
        <div className="panel admin-empty"><ShieldCheck size={24}/><h2>Admin data is unavailable</h2><p>{error}</p></div>
      ) : data ? (
        <div className="admin-layout">
          <nav className="admin-nav" aria-label="Admin dashboard sections">
            {sections.map(([id, label, Icon]) => (
              <button key={id} className={active === id ? 'active' : ''} onClick={() => { setActive(id); if (id === 'reports') setFocusedReportIds(null); }}>
                <Icon size={17}/><span>{label}</span><ChevronRight size={14}/>
              </button>
            ))}
          </nav>
          <main className="admin-main" aria-live="polite">
            {active === 'overview' && <Overview data={data} onSelect={setActive}/>}
            {active === 'users' && <UserManagement data={data} onRoleChange={updateRole}/>}
            {active === 'organizations' && <OrganizationManagement data={data} onCreate={createOrganization} onUpdate={updateOrganization}/>}
            {active === 'reports' && <><EnhancedReportManagement reports={data.reports} onStatusChange={updateReport} onModerate={moderateReport} focusedReportIds={focusedReportIds} onClearFocus={() => setFocusedReportIds(null)}/><CustomerContactShortcut reports={data.reports} onContact={openCustomerMessage}/></>}
            {active === 'assets' && <AssetManagement assets={data.assets || []} onArchive={archiveAsset}/>}
            {active === 'matches' && <EnhancedMatchReview matches={matches} onOpenReports={openMatchReports} onStatusChange={updateMatchStatus}/>}
            {active === 'confirmations' && <><MatchConfirmationCenter matches={matches} verifications={verifications} onRequest={requestMatchConfirmation} onReview={reviewMatchConfirmation} onOpenReports={openMatchReports} onOpenClaim={openClaimReview}/><MatchConfirmationHistory verifications={verifications} focusedVerificationId={focusedVerificationId} onOpenReports={openMatchReports} onOpenClaim={openClaimReview}/></>}
            {active === 'messages' && <AdminMessageCenter reports={data.reports} initialReportId={messageReportId}/>}
            {active === 'claims' && <ClaimReview claims={data.claims} focusedClaimId={focusedClaimId} onRefresh={refresh} onClearFocus={() => setFocusedClaimId('')}/>}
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
    <div className="admin-table-container">
      <div className="admin-table-scroll">
        <table className="admin-table admin-users-table">
          <thead>
            <tr>
              <th scope="col" className="col-user-name">NAME</th>
              <th scope="col" className="col-user-email">EMAIL</th>
              <th scope="col" className="col-user-org">ORGANIZATION</th>
              <th scope="col" className="col-user-role">ROLE</th>
              <th scope="col" className="col-user-access">ACCESS</th>
              <th scope="col" className="col-user-action">PASSWORD</th>
            </tr>
          </thead>
          <tbody>
            {data.users.map((user) => {
              const orgName = data.organizations.find((org) => org.id === user.orgId)?.name || 'Platform';
              return (
                <tr key={user.id} className="admin-user-row">
                  <td className="col-user-name">
                    <div className="user-profile-badge">
                      <span className="user-avatar-dot">{(user.name || 'U').charAt(0).toUpperCase()}</span>
                      <span className="user-name-text" title={user.name}>{user.name}</span>
                    </div>
                  </td>
                  <td className="col-user-email">
                    <span className="user-email-text" title={user.email}>{user.email}</span>
                  </td>
                  <td className="col-user-org">
                    <span className="user-org-text" title={orgName}>{orgName}</span>
                  </td>
                  <td className="col-user-role">
                    <span className={`role-badge role-${user.role}`}>{user.role}</span>
                  </td>
                  <td className="col-user-access">
                    <select
                      className="admin-role-select"
                      aria-label={`Change role for ${user.name}`}
                      value={user.role}
                      onChange={(event) => onRoleChange(user, event.target.value)}
                    >
                      <option value="user">User</option>
                      <option value="staff">Organization Staff</option>
                      <option value="admin">Administrator</option>
                    </select>
                  </td>
                  <td className="col-user-action">
                    <button
                      type="button"
                      className="button button-light button-small admin-reset-btn"
                      onClick={() => issueReset(user)}
                    >
                      Issue code
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.users.length === 0 && <EmptyState title="No user accounts" text="Accounts will appear when people register."/>}
    </div>
    <p className="admin-data-note"><ShieldCheck size={14}/> Staff assignments require an existing organization. Reset codes are stored as hashes and are never included in audit logs.</p>
  </>;
}

function OrganizationManagement({ data, onCreate, onUpdate }) {
  return <><SectionHeading title="Organization Management" description="Add organizations and update their directory details." count={data.organizations.length}/><form className="panel admin-create-form" onSubmit={onCreate}><h3>Add an organization</h3><label>Name<input name="name" minLength="2" maxLength="120" required placeholder="Organization name"/></label><label>Type<input name="type" minLength="2" maxLength="60" required placeholder="College, office, transit hub..."/></label><button className="button button-dark button-small"><Plus size={15}/> Add organization</button></form><div className="admin-org-list">{data.organizations.map((org) => <form className="panel admin-org-form" key={org.id} onSubmit={(event) => onUpdate(event, org)}><Building2 size={18}/><label>Name<input name="name" defaultValue={org.name} required minLength="2" maxLength="120"/></label><label>Type<input name="type" defaultValue={org.type} required minLength="2" maxLength="60"/></label><button className="button button-light button-small">Save</button></form>)}</div>{data.organizations.length === 0 && <EmptyState title="No organizations yet" text="Create the first organization above."/>}</>;
}

function ReportManagement({ reports, onStatusChange, focusedReportIds, onClearFocus }) {
  const focused = Array.isArray(focusedReportIds) && focusedReportIds.length > 0;
  const visibleReports = focused ? reports.filter((report) => focusedReportIds.includes(report.id)) : reports;
  return <><SectionHeading title="Lost & Found Reports" description="Review report status and keep records moving." count={visibleReports.length}/>{focused && <div className="notice admin-notice"><span>Reviewing the selected possible-match pair.</span><button className="text-link" type="button" onClick={onClearFocus}>Show all reports</button></div>}<div className="panel admin-report-list">{visibleReports.map((report) => { const transitions = getAllowedReportTransitions(report.status); return <div className="admin-report-row" key={report.id}><div className="admin-report-kind">{report.type === 'lost' ? 'LOST' : 'FOUND'}</div><div className="admin-report-copy"><b>{report.item}</b><small>{report.ref} · {report.category} · {report.location}</small></div><span className={`status status-${report.status.toLowerCase().replaceAll(' ', '-')}`}>{report.status}</span><select aria-label={`Update ${report.ref} status`} value={report.status} disabled={transitions.length === 0} onChange={(event) => onStatusChange(report, event.target.value)}><option value={report.status} disabled>{report.status}</option>{transitions.map((status) => <option key={status} value={status}>{status}</option>)}</select></div>; })}{visibleReports.length === 0 && <EmptyState title={focused ? "Selected reports are unavailable" : "No reports"} text={focused ? "Refresh the dashboard and review the available report records." : "There are no reports in the current data store."}/>}</div></>;
}

function CustomerContactShortcut({ reports, onContact }) {
  const contactable = reports.filter((report) => report.contactable);
  if (contactable.length === 0) return null;
  return <section className="panel admin-panel"><div className="panel-head"><div><h3>Contact a customer</h3><p>Open a customer-owned report conversation without exposing claim notes or staff-only records.</p></div></div><div className="split-actions">{contactable.slice(0, 6).map((report) => <button className="button button-light button-small" type="button" key={report.id} onClick={() => onContact(report)}><MessageCircle size={15}/> {report.ref}</button>)}</div></section>;
}

function AssetManagement({ assets, onArchive }) {
  const [archiving, setArchiving] = useState(null);
  const activeAssets = assets.filter((asset) => !asset.archived);
  return <>
    <SectionHeading title="Asset Management" description="Archive an item profile without deleting it or its linked report history." count={activeAssets.length}/>
    <p className="admin-data-note"><ShieldCheck size={14}/> Private asset photos and ownership identifiers are not shown here. Archiving blocks new report links but preserves existing records.</p>
    <div className="admin-asset-grid">{assets.map((asset) => <article className={`panel admin-asset-card ${asset.archived ? 'is-archived' : ''}`} key={asset.id}><span className="admin-asset-icon"><Package size={19}/></span><div><span className="eyebrow">{asset.archived ? 'ARCHIVED' : asset.category}</span><h3>{asset.item}</h3><p>{asset.brand || asset.color || 'No public item detail recorded'}</p><small>Owner: {asset.owner?.name || 'Unavailable'}</small><small>{asset.linkedReports.length ? `${asset.linkedReports.length} linked report${asset.linkedReports.length === 1 ? '' : 's'} preserved` : 'No linked reports'}</small></div>{asset.archived ? <span className="status">Archived</span> : <button className="button button-light button-small" type="button" onClick={() => setArchiving(asset)}><Archive size={14}/>Archive</button>}</article>)}{assets.length === 0 && <EmptyState title="No item profiles" text="Asset records will appear here when customers create them."/>}</div>
    {archiving && <ArchiveAssetModal asset={archiving} onClose={() => setArchiving(null)} onArchive={onArchive}/>}
  </>;
}

function ArchiveAssetModal({ asset, onClose, onArchive }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (reason.trim().length < 8) { setError('Enter an archive reason of at least 8 characters.'); return; }
    if (!window.confirm(`Archive “${asset.item}”? The profile and any linked reports will remain preserved.`)) return;
    setSaving(true); setError('');
    try { await onArchive(asset, reason.trim()); onClose(); }
    catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <div className="modal-shade" role="presentation" onClick={() => !saving && onClose()}><form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={submit}><button className="modal-close" type="button" onClick={onClose} disabled={saving} aria-label="Close archive form"><X size={18}/></button><span className="modal-icon"><Archive/></span><span className="eyebrow">ADMIN ASSET ARCHIVE</span><h2>Archive {asset.item}</h2><p>This is reversible at the data level: no file, report, claim, message, or audit record will be deleted. The owner will receive a neutral notification.</p>{error && <div className="notice">{error}</div>}<label>Private archive reason<textarea required minLength="8" maxLength="1000" rows="4" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record the factual reason for archiving this profile."/></label><button className="button button-dark full" disabled={saving}>{saving && <LoaderCircle className="spin" size={15}/>}Archive item profile</button></form></div>;
}

function MatchReview({ matches, onOpenReports }) {
  return <><SectionHeading title="Possible Matches" description="Possible Match — Admin Verification Required. A candidate is never proof of ownership or approval." count={matches.length}/><div className="admin-match-list">{matches.map((match) => <article className="panel admin-match" key={match.id}><div className="admin-match-score">{match.strength}<small>rule-based lead</small></div><div><span className="eyebrow">{match.label}</span><b>{match.lost.item} ↔ {match.found.item}</b><p>{match.reasons.join(' · ') || 'Limited matching details'}</p><small>Lost: {match.lost.ref} ({match.lost.id}) · {match.lost.category} · {match.lost.location} · {match.lost.date}</small><small>Found: {match.found.ref} ({match.found.id}) · {match.found.category} · {match.found.location} · {match.found.date}</small><button className="button button-light button-small" type="button" onClick={() => onOpenReports(match)}><FileText size={15}/> Open both reports</button></div></article>)}{matches.length === 0 && <EmptyState title="No possible matches" text="Candidate pairs appear only when active lost and found reports have strong, explainable similarities."/>}</div></>;
}

function EnhancedReportManagement({ reports, onStatusChange, onModerate, focusedReportIds, onClearFocus }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');
  const [moderating, setModerating] = useState(null);
  const focused = Array.isArray(focusedReportIds) && focusedReportIds.length > 0;
  const scope = focused ? reports.filter((report) => focusedReportIds.includes(report.id)) : reports;
  const visible = scope.filter((report) => {
    const haystack = `${report.item} ${report.ref} ${report.category} ${report.location} ${report.status}`.toLowerCase();
    return (type === 'all' || report.type === type) && haystack.includes(query.trim().toLowerCase());
  });
  return <>
    <SectionHeading title="Lost & Found Reports" description="Search live report records, review their images, and use only valid status transitions." count={visible.length}/>
    <div className="operational-toolbar"><div className="admin-report-filters"><label className="admin-report-filter">Report type<select value={type} onChange={(event) => setType(event.target.value)}><option value="all">All reports</option><option value="lost">Lost reports</option><option value="found">Found reports</option></select></label><label className="operational-search"><span className="sr-only">Search reports</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search reports"/></label></div>{focused && <div className="notice admin-notice"><span>Reviewing the selected possible-match pair.</span><button className="text-link" type="button" onClick={onClearFocus}>Show all reports</button></div>}</div>
    <div className="panel admin-report-list">{visible.map((report) => {
      const transitions = getAllowedReportTransitions(report.status);
      const flagged = report.moderation?.state === 'suspicious';
      return <div className="admin-report-row admin-report-row-rich" key={report.id}><ReportImage report={report}/><div className="admin-report-kind">{report.type === 'lost' ? 'LOST' : 'FOUND'}</div><div className="admin-report-copy"><b>{report.item}</b><small>{report.ref} · {report.category} · {report.location} · {report.date}</small>{flagged && <small className="admin-moderation-flag"><Flag size={12}/>Additional review</small>}</div><span className={`status status-${report.status.toLowerCase().replaceAll(' ', '-')}`}>{report.status}</span><select aria-label={`Update ${report.ref} status`} value={report.status} disabled={transitions.length === 0} onChange={(event) => onStatusChange(report, event.target.value)}><option value={report.status} disabled>{report.status}</option>{transitions.map((status) => <option key={status} value={status}>{status}</option>)}</select><button className="button button-light button-small" type="button" onClick={() => setModerating(report)}><Flag size={14}/>{flagged ? 'Review flag' : 'Mark suspicious'}</button></div>;
    })}{visible.length === 0 && <EmptyState title={query ? 'No matching reports' : focused ? 'Selected reports are unavailable' : 'No reports'} text={query ? 'Try a different report reference, item, location, or status.' : 'Refresh the dashboard and review the available report records.'}/>}</div>
    {moderating && <ReportModerationModal report={moderating} onClose={() => setModerating(null)} onSave={onModerate}/>}
  </>;
}

function ReportModerationModal({ report, onClose, onSave }) {
  const flagged = report.moderation?.state === 'suspicious';
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (reason.trim().length < 8) { setError('Enter a review reason of at least 8 characters.'); return; }
    if (!flagged && !window.confirm('Mark this report for additional review? This pauses new matching and claim requests without deleting the report.')) return;
    setSaving(true); setError('');
    try { await onSave(report, flagged ? 'clear' : 'flag', reason.trim()); onClose(); }
    catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <div className="modal-shade" role="presentation" onClick={() => !saving && onClose()}><form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={submit}><button className="modal-close" type="button" onClick={onClose} disabled={saving} aria-label="Close moderation form"><X size={18}/></button><span className="modal-icon"><Flag/></span><span className="eyebrow">ADMIN MODERATION</span><h2>{flagged ? 'Clear additional review flag' : 'Mark report for additional review'}</h2><p>{flagged ? 'Clear the flag only after resolving the concern. The reason stays in the private administrator audit trail.' : 'This is reversible and preserves the report, its messages, and any existing claim history. New matching and claim requests are paused.'}</p>{flagged && report.moderation?.reason && <p className="admin-private-reason">Current private reason: {report.moderation.reason}</p>}{error && <div className="notice">{error}</div>}<label>Private review reason<textarea required minLength="8" maxLength="1000" rows="4" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record the factual reason for this moderation action."/></label><button className="button button-dark full" disabled={saving}>{saving && <LoaderCircle className="spin" size={15}/>} {flagged ? 'Clear flag' : 'Mark for review'}</button></form></div>;
}

function EnhancedMatchReview({ matches, onOpenReports, onStatusChange }) {
  const [updating, setUpdating] = useState('');
  const sortedMatches = useMemo(() => {
    const getMatchTime = (m) => Math.max(
      Date.parse(m.createdAt || 0) || 0,
      Date.parse(m.lost?.createdAt || m.lost?.date || 0) || 0,
      Date.parse(m.found?.createdAt || m.found?.date || 0) || 0
    );
    return [...matches].sort((a, b) => getMatchTime(b) - getMatchTime(a) || b.score - a.score);
  }, [matches]);

  return <>
    <SectionHeading title="Possible Matches" description="Review both reports before requesting customer confirmation. A candidate is never proof of ownership or approval." count={sortedMatches.length}/>
    <div className="admin-match-list">{sortedMatches.map((match) => {
      const isUpdating = updating === match.id;
      const currentStatus = match.status || match.lost.status;
      return (
        <article className="admin-match-card-horizontal" key={match.id}>
          {match.isExactImageDuplicate && (
            <div className="match-duplicate-banner-full">
              <Sparkles size={16} />
              <span>Exact image duplicate detected: Identical image file uploaded to both reports (100% duplicate match)</span>
            </div>
          )}

          <div className="match-three-sections-row match-horizontal-row">
            {/* 1. LEFT SECTION: MATCH SCORE (12-15%) */}
            <div className={`match-card-col match-section-score match-col-score ${match.physicalIdentityConfidence >= 75 ? 'score-high' : match.score < 50 ? 'score-low' : 'score-med'}`}>
              <span className="match-score-eyebrow">CONFIDENCE</span>
              <div className="match-score-main">
                <Sparkles size={20} className="score-icon" />
                {match.score ? (
                  <span className="score-num">{match.score}%</span>
                ) : null}
              </div>
              <strong className="score-label">{match.strength || 'Candidate Lead'}</strong>
              <span className={`status status-${currentStatus?.toLowerCase().replaceAll(' ', '-')}`}>
                {currentStatus}
              </span>
            </div>

            {/* 2. CENTER SECTION: LOST & FOUND REPORTS (50-55%) */}
            <div className="match-section-reports">
              {/* Lost Report Card */}
              <div className="match-card-col match-report-card match-col-report match-col-lost match-report-lost">
                <div className="match-report-badge-row">
                  <span className="eyebrow eyebrow-pill pill-lost">LOST REPORT</span>
                  <code className="match-ref-code">{match.lost.ref || 'No ref'}</code>
                </div>
                <div className="match-report-img-wrap">
                  <ReportImage report={match.lost}/>
                </div>
                <b className="match-item-title">{match.lost.item}</b>
                <div className="match-report-meta">
                  <span className="match-meta-pill">{match.lost.category}</span>
                  <span className="match-meta-loc" title={match.lost.location}><MapPinned size={12}/> {String(match.lost.location || 'Unspecified').replace(/Â·/g, '·')}</span>
                  <span className="match-meta-date"><Clock size={12}/> {match.lost.date}</span>
                </div>
                <span className={`status status-${match.lost.status?.toLowerCase().replaceAll(' ', '-')}`}>
                  {match.lost.status}
                </span>
              </div>

              {/* Comparison Arrow */}
              <div className="match-reports-arrow match-col-arrow" aria-hidden="true">
                <div className="arrow-circle">
                  <ArrowRight size={18}/>
                </div>
              </div>

              {/* Found Report Card */}
              <div className="match-card-col match-report-card match-col-report match-col-found match-report-found">
                <div className="match-report-badge-row">
                  <span className="eyebrow eyebrow-pill pill-found">FOUND REPORT</span>
                  <code className="match-ref-code">{match.found.ref || 'No ref'}</code>
                </div>
                <div className="match-report-img-wrap">
                  <ReportImage report={match.found}/>
                </div>
                <b className="match-item-title">{match.found.item}</b>
                <div className="match-report-meta">
                  <span className="match-meta-pill">{match.found.category}</span>
                  <span className="match-meta-loc" title={match.found.location}><MapPinned size={12}/> {String(match.found.location || 'Unspecified').replace(/Â·/g, '·')}</span>
                  <span className="match-meta-date"><Clock size={12}/> {match.found.date}</span>
                </div>
                <span className={`status status-${match.found.status?.toLowerCase().replaceAll(' ', '-')}`}>
                  {match.found.status}
                </span>
              </div>
            </div>

            {/* 3. RIGHT SECTION: MATCH ANALYSIS (32-38%) */}
            <div className="match-card-col match-section-analysis match-col-analysis">
              <div className="analysis-header-row">
                <span className="analysis-heading-title"><Sparkles size={14}/> MULTI-STAGE MATCH ANALYSIS</span>
              </div>

              {/* 6 Metrics Grid */}
              <div className="match-metrics-grid-pro">
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Category Compatibility">CATEGORY</span>
                  <strong className={`metric-chip-value ${match.categoryCompatibility === 'Incompatible' ? 'val-danger' : 'val-success'}`}>
                    {match.categoryCompatibility || 'Compatible'}
                  </strong>
                </div>
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Attribute Similarity">ATTRIBUTES</span>
                  <strong className="metric-chip-value">
                    {typeof match.attributeSimilarity === 'number' ? `${match.attributeSimilarity}%` : '—'}
                  </strong>
                </div>
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Visual Appearance Similarity">VISUAL APPEARANCE</span>
                  <strong className="metric-chip-value">
                    {typeof match.visualAppearanceSimilarity === 'number' ? `${match.visualAppearanceSimilarity}%` : '—'}
                  </strong>
                </div>
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Physical Identity Confidence">PHYSICAL IDENTITY</span>
                  <strong className={`metric-chip-value ${match.physicalIdentityConfidence >= 75 ? 'val-success' : match.physicalIdentityConfidence >= 50 ? 'val-warning' : 'val-muted'}`}>
                    {typeof match.physicalIdentityConfidence === 'number' ? `${match.physicalIdentityConfidence}%` : '—'}
                  </strong>
                </div>
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Location Similarity">LOCATION</span>
                  <strong className="metric-chip-value">
                    {typeof match.locationCompatibility === 'number' ? `${match.locationCompatibility}%` : 'Unspecified'}
                  </strong>
                </div>
                <div className="metric-chip">
                  <span className="metric-chip-label" title="Date Similarity">DATE</span>
                  <strong className="metric-chip-value">
                    {typeof match.dateCompatibility === 'number' ? `${match.dateCompatibility}%` : 'Unspecified'}
                  </strong>
                </div>
              </div>

              {/* Evidence & Assessment */}
              <div className="match-evidence-container">
                {match.positiveEvidence?.length > 0 && (
                  <div className="evidence-pill-row positive-evidence">
                    <span className="evidence-badge val-success"><Check size={12}/> Evidence:</span>
                    <span className="evidence-text">{match.positiveEvidence.join(' · ')}</span>
                  </div>
                )}
                {match.contradictoryEvidence?.length > 0 && (
                  <div className="evidence-pill-row contradictory-evidence">
                    <span className="evidence-badge val-danger"><TriangleAlert size={12}/> Contradictions:</span>
                    <span className="evidence-text">{match.contradictoryEvidence.join(' · ')}</span>
                  </div>
                )}
                {match.missingEvidence?.length > 0 && (
                  <div className="evidence-pill-row missing-evidence">
                    <span className="evidence-badge val-warning"><Info size={12}/> Missing:</span>
                    <span className="evidence-text">{match.missingEvidence.join(' · ')}</span>
                  </div>
                )}
                {match.aiRecommendation && (
                  <div className="analysis-recommendation-note">
                    <b>AI Assessment:</b> {match.aiRecommendation}
                  </div>
                )}
                {match.cautions?.length > 0 && (
                  <div className="analysis-cautions-note">
                    <b>Notes:</b> {match.cautions.join(' ')}
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="match-actions-row">
                <button className="button button-light button-small" type="button" onClick={() => onOpenReports(match)}>
                  <FileText size={14}/> Open both reports
                </button>
                {onStatusChange && (
                  <>
                    <button
                      className="button button-dark button-small"
                      type="button"
                      disabled={isUpdating || currentStatus === 'Potential Match'}
                      onClick={async () => {
                        setUpdating(match.id);
                        try { await onStatusChange(match, 'Potential Match'); } finally { setUpdating(''); }
                      }}
                    >
                      Move to Potential Match
                    </button>
                    <button
                      className="button button-dark button-small"
                      type="button"
                      disabled={isUpdating || currentStatus === 'Verification Required'}
                      onClick={async () => {
                        setUpdating(match.id);
                        try { await onStatusChange(match, 'Verification Required'); } finally { setUpdating(''); }
                      }}
                    >
                      Move to Verification Required
                    </button>
                    <button
                      className="button button-light button-small"
                      type="button"
                      disabled={isUpdating || currentStatus === 'Rejected'}
                      onClick={async () => {
                        setUpdating(match.id);
                        try { await onStatusChange(match, 'Rejected'); } finally { setUpdating(''); }
                      }}
                    >
                      Reject Match
                    </button>
                    <button
                      className="button button-light button-small"
                      type="button"
                      disabled={isUpdating || currentStatus === 'Closed'}
                      onClick={async () => {
                        setUpdating(match.id);
                        try { await onStatusChange(match, 'Closed'); } finally { setUpdating(''); }
                      }}
                    >
                      Close Match
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </article>
      );
    })}{sortedMatches.length === 0 && <EmptyState title="No possible matches" text="Candidate pairs appear only when active lost and found reports have strong, explainable similarities."/>}</div>
  </>;
}

function MatchConfirmationCenter({ matches, verifications, onRequest, onReview, onOpenReports, onOpenClaim }) {
  const newestFor = (match) => verifications.filter((verification) => verification.lost?.id === match.lost.id && verification.found?.id === match.found.id).sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt))[0];
  return <><SectionHeading title="Customer confirmations" description="Request confirmation only from the lost-report owner. A response is a lead for review, never a claim approval." count={matches.length}/><div className="admin-match-list">{matches.map((match) => {
    const verification = newestFor(match);
    const pending = verification?.status === 'Pending customer confirmation';
    const readyForReview = ['Confirmed by customer', 'Rejected by customer', 'Help requested by customer'].includes(verification?.status);
    return <article className="panel admin-match" key={match.id}><div className="admin-match-score"><Sparkles size={20}/><small>customer check</small></div><div><span className="eyebrow">{verification?.status || 'NOT REQUESTED'}</span><b>{match.lost.item} ↔ {match.found.item}</b><p>{verification ? `Request sent ${new Date(verification.requestedAt).toLocaleString()} to ${verification.owner?.name || 'the lost-report owner'} (user ID ${verification.owner?.id || 'unavailable'}).` : 'Ask the owner of the lost report to review this possible match without revealing found-item identifiers.'}</p><small>Lost report: {match.lost.ref} · {match.lost.item} · ID {match.lost.id}</small><small>Found report: {match.found.ref} · {match.found.item} · ID {match.found.id}</small>{verification && <><small>Customer response: {verification.response === 'yes' ? 'This may be my item' : verification.response === 'no' ? 'This is not my item' : verification.response === 'help' ? 'Help requested' : 'Awaiting customer response'}.</small><small>Next action: {pending ? 'Wait for the customer response.' : readyForReview ? 'Review the response; it does not approve a claim.' : verification.status === 'Admin reviewed' ? 'A further request requires an intentional re-request.' : 'Review the request history.'}</small>{verification.claim && <small>Related claim: {verification.claim.id} · {verification.claim.status}</small>}</>}<div className="split-actions"><button className="button button-light button-small" type="button" onClick={() => onOpenReports(match)}><FileText size={15}/> Open reports</button>{verification?.claim && <button className="button button-light button-small" type="button" onClick={() => onOpenClaim(verification.claim)}><FileCheck2 size={15}/> Open ownership review</button>}{!verification && <button className="button button-dark button-small" type="button" onClick={() => onRequest(match)}><MessageCircle size={15}/> Request customer confirmation</button>}{pending && <button className="button button-light button-small" type="button" disabled>Customer response pending</button>}{readyForReview && <button className="button button-dark button-small" type="button" onClick={() => onReview(verification)}><Check size={15}/> Mark response reviewed</button>}{verification?.status === 'Admin reviewed' && <button className="button button-light button-small" type="button" onClick={() => onRequest(match, true)}><RefreshCw size={15}/> Send a new request</button>}</div></div></article>;
  })}{matches.length === 0 && <EmptyState title="No eligible possible matches" text="Only currently eligible, explainable matching pairs can be sent for customer confirmation."/>}</div></>;
}

function MatchConfirmationHistory({ verifications, focusedVerificationId = '', onOpenReports, onOpenClaim }) {
  const visible = focusedVerificationId ? verifications.filter((verification) => verification.id === focusedVerificationId) : verifications;
  return <section className="panel admin-panel"><SectionHeading title="Confirmation request history" description="A customer response remains a review lead; it does not change claim or collection status." count={visible.length}/><div className="admin-audit-list">{visible.map((verification) => <div className="admin-audit-row" key={verification.id} id={`verification-${verification.id}`}><span><MessageCircle size={15}/></span><div><b>{verification.lost?.ref || 'Lost report'} · {verification.status}</b><small>Customer: {verification.owner?.name || 'Unavailable'} · user ID {verification.owner?.id || 'Unavailable'}</small><small>Item: {verification.lost?.item || 'Lost item'} ({verification.lost?.id || 'Unavailable'}) ↔ {verification.found?.item || 'Found item'} ({verification.found?.id || 'Unavailable'})</small><small>{verification.history.map((entry) => `${entry.status} (${new Date(entry.at).toLocaleDateString()})`).join(' → ')}</small>{verification.claim && <small>Related claim: {verification.claim.id} · {verification.claim.status}</small>}<div className="split-actions"><button className="text-link" type="button" onClick={() => onOpenReports({ lost: verification.lost, found: verification.found })}>Open reports</button>{verification.claim && <button className="text-link" type="button" onClick={() => onOpenClaim(verification.claim)}>Open ownership review</button>}</div></div></div>)}{visible.length === 0 && <EmptyState title={focusedVerificationId ? 'That confirmation request is unavailable' : 'No requests sent'} text={focusedVerificationId ? 'It may have been removed or is not available to your account.' : 'Request history will appear after an eligible possible match is sent for the lost-report owner.'}/>}</div></section>;
}

function AdminMessageCenter({ reports, initialReportId = '' }) {
  const selectedReportIdRef = useRef('');
  const messagesEndRef = useRef(null);
  const [conversation, setConversation] = useState(null);
  const [conversations, setConversations] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [loading, setLoading] = useState('');
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState('');
  const [error, setError] = useState('');

  const refreshConversations = useCallback(async ({ background = false } = {}) => {
    try {
      const result = await adminApi('/admin/messages');
      setConversations(result.conversations || []);
      return result.conversations || [];
    } catch (requestError) {
      if (!background) setError(requestError.message);
      return null;
    }
  }, []);

  const conversationEntries = useMemo(() => conversations ?? reports
    .filter((report) => report.contactable)
    .map((report) => ({ report, latestMessage: null, unreadCount: 0 })), [conversations, reports]);

  const contactableReports = useMemo(() => conversationEntries.map((entry) => entry.report), [conversationEntries]);

  const filteredEntries = useMemo(() => {
    if (!searchQuery.trim()) return conversationEntries;
    const q = searchQuery.toLowerCase();
    return conversationEntries.filter((entry) =>
      (entry.report.owner?.name && entry.report.owner.name.toLowerCase().includes(q)) ||
      entry.report.item.toLowerCase().includes(q) ||
      entry.report.ref.toLowerCase().includes(q)
    );
  }, [conversationEntries, searchQuery]);

  const loadConversation = useCallback(async (reportId, { markRead = false, background = false } = {}) => {
    if (!background) {
      setLoading(reportId);
      setError('');
    }
    try {
      if (markRead) await adminApi(`/reports/${reportId}/messages/read`, { method: 'POST' });
      const nextConversation = await adminApi(`/reports/${reportId}/messages`);
      if (canApplyConversationResponse(selectedReportIdRef.current, reportId)) setConversation(nextConversation);
      return nextConversation;
    } catch (requestError) {
      if (!background && selectedReportIdRef.current === reportId) setError(requestError.message);
      return null;
    } finally {
      if (!background && selectedReportIdRef.current === reportId) setLoading('');
    }
  }, []);

  const openConversation = useCallback(async (report) => {
    selectedReportIdRef.current = report.id;
    setError(''); setConversation(null); setDraft(''); setAttachment(null);
    try {
      await loadConversation(report.id, { markRead: true });
      await refreshConversations({ background: true });
    } catch (requestError) {
      if (selectedReportIdRef.current === report.id) setError(requestError.message);
    }
  }, [loadConversation, refreshConversations]);

  useEffect(() => { refreshConversations(); }, [refreshConversations]);

  useEffect(() => {
    if (!initialReportId || selectedReportIdRef.current === initialReportId) return;
    const report = contactableReports.find((entry) => entry.id === initialReportId);
    if (report) openConversation(report);
    else setError('That conversation is unavailable.');
  }, [contactableReports, conversation?.report?.id, initialReportId, openConversation]);

  useEffect(() => {
    const reportId = conversation?.report?.id;
    const poll = () => {
      if (document.visibilityState === 'hidden') return;
      refreshConversations({ background: true });
      if (reportId) loadConversation(reportId, { background: true });
    };
    const timer = window.setInterval(poll, 8_000);
    return () => window.clearInterval(timer);
  }, [conversation?.report?.id, loadConversation, refreshConversations]);

  useEffect(() => {
    if (conversation?.messages) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [conversation?.messages?.length, conversation?.report?.id]);

  const send = async () => {
    const body = draft.trim();
    if ((!body && !attachment) || !conversation) return;
    const reportId = conversation.report.id;
    setSending(true); setError('');
    try {
      const payload = attachment ? new FormData() : null;
      if (payload) {
        payload.append('body', body);
        payload.append('attachment', attachment);
      }
      await adminApi(`/reports/${reportId}/messages`, { method: 'POST', body: payload || JSON.stringify({ body }) });
      if (selectedReportIdRef.current === reportId) {
        setDraft(''); setAttachment(null);
        await loadConversation(reportId, { background: true });
      }
      await refreshConversations({ background: true });
    } catch (requestError) {
      if (selectedReportIdRef.current === reportId) setError(requestError.message);
    }
    finally { setSending(false); }
  };

  const deleteMessage = async (message) => {
    if (!conversation || message.senderRole !== 'admin' || message.deleted || !window.confirm('Remove this message for both participants? The message content and attachment will no longer be available.')) return;
    setDeleting(message.id); setError('');
    try {
      const result = await adminApi(`/messages/${message.id}`, { method: 'DELETE' });
      if (selectedReportIdRef.current === message.reportId) {
        setConversation((current) => current?.report?.id === message.reportId
          ? { ...current, messages: current.messages.map((entry) => entry.id === message.id ? result.message : entry) }
          : current);
      }
      await refreshConversations({ background: true });
    } catch (requestError) { setError(requestError.message); }
    finally { setDeleting(''); }
  };

  const resizeComposer = (event) => {
    const textarea = event.currentTarget;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  };

  return <>
    <SectionHeading title="Customer messages" description="Contact the verified owner of a report. Messages refresh automatically while this page is visible. Keep internal claim notes and operational details out of messages." count={contactableReports.length}/>
    {error && <div className="notice">{error}</div>}
    <div className="chat-workspace admin-chat-workspace">
      <aside className="chat-sidebar">
        <div className="chat-sidebar-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span className="chat-sidebar-title">Customer Channels</span>
            <span className="chat-sidebar-count">{contactableReports.length}</span>
          </div>
          <div className="chat-search-wrap">
            <Search size={14} className="chat-search-icon"/>
            <input
              type="text"
              className="chat-search-input"
              placeholder="Filter customer reports..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button type="button" className="chat-search-clear" onClick={() => setSearchQuery('')}>
                <X size={12}/>
              </button>
            )}
          </div>
        </div>

        <div className="chat-sidebar-list" role="list">
          {filteredEntries.map((entry) => {
            const isSelected = conversation?.report?.id === entry.report.id;
            const snippet = entry.latestMessage
              ? `${entry.latestMessage.senderRole === 'admin' ? 'You: ' : 'Customer: '}${entry.latestMessage.deleted ? 'Message removed' : (entry.latestMessage.body || 'Image attachment')}`
              : 'No messages yet';
            return (
              <button
                key={entry.report.id}
                type="button"
                className={`chat-convo-item ${isSelected ? 'is-active' : ''} ${entry.unreadCount > 0 ? 'has-unread' : ''}`}
                onClick={() => openConversation(entry.report)}
                disabled={loading === entry.report.id}
              >
                <div className="chat-convo-avatar">
                  <ConversationReportImage report={entry.report}/>
                  {entry.unreadCount > 0 && <span className="chat-unread-dot"/>}
                </div>
                <div className="chat-convo-content">
                  <div className="chat-convo-top">
                    <strong className="chat-convo-name">{entry.report.owner?.name || 'Customer'}</strong>
                    <span className="chat-convo-time">{entry.report.ref}</span>
                  </div>
                  <div className="chat-convo-meta">
                    <span className="chat-convo-ref">{entry.report.item}</span>
                  </div>
                  <p className="chat-convo-snippet">{snippet}</p>
                </div>
                {entry.unreadCount > 0 && (
                  <span className="chat-unread-badge">{entry.unreadCount}</span>
                )}
              </button>
            );
          })}
          {contactableReports.length === 0 && (
            <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--ot-neutral-400)', fontSize: '11px' }}>
              No customer reports available.
            </div>
          )}
        </div>
      </aside>

      <main className="chat-main">
        {loading && !conversation ? (
          <div className="admin-loading" style={{ height: '360px' }}>
            <LoaderCircle className="spin" size={24}/>
            <span>Loading customer conversation…</span>
          </div>
        ) : conversation ? (
          <>
            <header className="chat-header">
              <div className="chat-header-info">
                <div className="chat-header-thumb">
                  <ConversationReportImage report={conversation.report}/>
                </div>
                <div className="chat-header-text">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <h2>{conversation.report.owner?.name || 'Customer'}</h2>
                    <span className="chat-header-ref">{conversation.report.ref}</span>
                  </div>
                  <div className="chat-header-sub">
                    <span>{conversation.report.item} · {conversation.report.category}</span>
                    <span className={`status status-${conversation.report.status.toLowerCase().replaceAll(' ', '-')}`} style={{ fontSize: '8px', padding: '1px 6px' }}>
                      {conversation.report.status}
                    </span>
                  </div>
                </div>
              </div>
            </header>

            <div className="chat-messages-stream" aria-label={`Messages for ${conversation.report.ref}`}>
              <div className="chat-security-banner">
                <ShieldCheck size={14}/>
                <span>Audited administrative channel. Keep internal claims notes and verification secrets out of this thread.</span>
              </div>

              {conversation.messages.length > 0 ? (
                conversation.messages.map((message) => {
                  const isMine = message.senderRole === 'admin';
                  return (
                    <div
                      key={message.id}
                      className={`chat-bubble-row ${isMine ? 'chat-row-mine' : 'chat-row-other'}`}
                    >
                      <div className={`chat-bubble ${isMine ? 'bubble-mine' : 'bubble-other'}`}>
                        <div className="chat-bubble-sender">
                          {isMine ? 'Administrator (You)' : (conversation.report.owner?.name || 'Customer')}
                        </div>

                        {message.deleted ? (
                          <p className="chat-bubble-deleted">Message removed by sender.</p>
                        ) : (
                          <>
                            {message.body && <p className="chat-bubble-text">{message.body}</p>}
                            <SecureMessageAttachment message={message}/>
                          </>
                        )}

                        <div className="chat-bubble-footer">
                          <span className="chat-bubble-time">
                            {new Date(message.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                            {isMine && message.readAt ? ' · Read by customer' : ''}
                          </span>
                          {isMine && !message.deleted && (
                            <button
                              type="button"
                              className="chat-bubble-unsend"
                              disabled={deleting === message.id}
                              onClick={() => deleteMessage(message)}
                            >
                              {deleting === message.id ? 'Removing…' : <><Trash2 size={11}/> Unsend</>}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="chat-empty-thread">
                  <MessageCircle size={28}/>
                  <h3>No messages yet</h3>
                  <p>Send an update to the customer regarding their report.</p>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <footer className="chat-composer-wrap">
              <div className="chat-composer-box">
                <textarea
                  className="chat-composer-textarea"
                  maxLength={1500}
                  rows={2}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onInput={resizeComposer}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Write a clear customer-facing update. Do not include private claim notes."
                />
                <div className="chat-composer-toolbar">
                  <div className="chat-composer-attachment">
                    <ImageAttachmentPicker
                      file={attachment}
                      onSelect={setAttachment}
                      onRemove={() => setAttachment(null)}
                      disabled={sending}
                    />
                  </div>
                  <div className="chat-composer-send">
                    <small className="chat-composer-hint">Ctrl + Enter to send</small>
                    <button
                      type="button"
                      className="button button-dark button-small"
                      disabled={sending || (!draft.trim() && !attachment)}
                      onClick={send}
                    >
                      {sending ? <LoaderCircle className="spin" size={14}/> : <Send size={14}/>}
                      <span>{sending ? 'Sending…' : 'Send'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </footer>
          </>
        ) : (
          <div className="chat-no-selection">
            <Inbox size={32}/>
            <h3>Select a customer conversation</h3>
            <p>Select a customer-owned report from the list on the left to begin.</p>
          </div>
        )}
      </main>
    </div>
  </>;
}

/* Legacy duplicate retained only in the working-tree history; the active
   AdminMessageCenter above is the reviewed attachment-enabled implementation. */
/*
function EnhancedAdminMessageCenter({ reports, initialReportId = '' }) {
  const [conversation, setConversation] = useState(null);
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [loading, setLoading] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const contactableReports = reports.filter((report) => report.contactable);
  const openConversation = async (report) => {
    setLoading(report.id); setError(''); setConversation(null); setDraft(''); setAttachment(null);
    try {
      await adminApi(`/reports/${report.id}/messages/read`, { method: 'POST' });
      setConversation(await adminApi(`/reports/${report.id}/messages`));
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(''); }
  };
  useEffect(() => {
    if (!initialReportId || conversation?.report?.id === initialReportId || loading) return;
    const report = contactableReports.find((entry) => entry.id === initialReportId);
    if (report) openConversation(report);
    else setError('That conversation is unavailable.');
  }, [initialReportId, reports]);
  const send = async () => {
    const body = draft.trim();
    if ((!body && !attachment) || !conversation) return;
    setSending(true); setError('');
    try {
      const payload = attachment ? new FormData() : null;
      if (payload) {
        payload.append('body', body);
        payload.append('attachment', attachment);
      }
      await adminApi(`/reports/${conversation.report.id}/messages`, { method: 'POST', body: payload || JSON.stringify({ body }) });
      setDraft(''); setAttachment(null);
      setConversation(await adminApi(`/reports/${conversation.report.id}/messages`));
    } catch (requestError) { setError(requestError.message); }
    finally { setSending(false); }
  };
  return <><SectionHeading title="Customer messages" description="Contact the verified owner of a report. Keep internal claim notes and operational details out of messages." count={contactableReports.length}/>{error && <div className="notice">{error}</div>}<div className="admin-content-grid"><section className="panel admin-panel"><h3>Contact a customer</h3><p>Select a customer-owned report to view its conversation.</p><div className="admin-audit-list">{contactableReports.map((report) => <button className="admin-audit-row" type="button" key={report.id} onClick={() => openConversation(report)} disabled={loading === report.id}><span><MessageCircle size={15}/></span><div><b>{report.item}</b><small>{report.ref} · {report.status}</small></div><ChevronRight size={15}/></button>)}</div>{contactableReports.length === 0 && <EmptyState title="No customer-owned reports" text="Customer conversations become available for reports owned by a customer account."/></section>{conversation && <section className="panel admin-panel"><div className="panel-head"><div className="conversation-report-heading"><ConversationReportImage report={conversation.report}/><div><h3>Message customer</h3><p>{conversation.report.ref} · {conversation.report.item} · {conversation.report.owner?.name || 'Customer'}</p></div></div></div><div className="customer-message-history">{conversation.messages.length ? conversation.messages.map((message) => <div className={`customer-message ${message.senderRole === 'admin' ? 'mine' : 'admin'}`} key={message.id}><b>{message.senderRole === 'admin' ? 'You' : 'Customer'}</b>{message.body && <p>{message.body}</p>}<SecureMessageAttachment message={message}/><small>{new Date(message.createdAt).toLocaleString()}{message.senderRole === 'admin' && message.readAt ? ' · Read' : ''}</small></div>) : <EmptyState title="No messages yet" text="Start with a clear update about this report."/>}</div><label>Message<textarea maxLength="1500" rows="4" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a customer-facing update. Do not include private claim notes."/></label><div className="message-compose-actions"><ImageAttachmentPicker file={attachment} onSelect={setAttachment} onRemove={() => setAttachment(null)} disabled={sending}/><button className="button button-dark button-small" type="button" disabled={sending || (!draft.trim() && !attachment)} onClick={send}>{sending ? <LoaderCircle className="spin" size={15}/> : <MessageCircle size={15}/>} {sending ? 'Sending…' : 'Send message'}</button></div></section>}</div></>;
}
*/

function ClaimReviewReportMedia({ lostReport, foundReport }) {
  return (
    <div className="claim-review-media" aria-label="Report images for ownership review">
      <figure className="claim-media-figure">
        <div className="claim-media-thumb">
          <ReportImage report={lostReport}/>
        </div>
        <figcaption className="claim-media-caption">
          <span className="claim-media-tag lost-tag">LOST REPORT PHOTO</span>
          <strong className="claim-media-title">{lostReport?.item || 'Lost Item'}</strong>
          <small className="claim-media-sub">{lostReport?.ref || 'No ref'}</small>
        </figcaption>
      </figure>
      <figure className="claim-media-figure">
        <div className="claim-media-thumb">
          <ReportImage report={foundReport}/>
        </div>
        <figcaption className="claim-media-caption">
          <span className="claim-media-tag found-tag">FOUND REPORT PHOTO</span>
          <strong className="claim-media-title">{foundReport?.item || 'Found Item'}</strong>
          <small className="claim-media-sub">{foundReport?.ref || 'No ref'}</small>
        </figcaption>
      </figure>
    </div>
  );
}

function ClaimReview({ claims, focusedClaimId = '', onRefresh, onClearFocus }) {
  const [error, setError] = useState('');
  const [notes, setNotes] = useState({});
  const [loadingNote, setLoadingNote] = useState('');
  const [verificationByClaim, setVerificationByClaim] = useState({});
  const [reviewing, setReviewing] = useState('');
  const verificationFor = (claimId) => verificationByClaim[claimId] || newOwnershipVerification();
  const updateVerification = (claimId, verification) => setVerificationByClaim((current) => ({ ...current, [claimId]: verification }));
  const review = async (claim, status) => {
    const verification = verificationFor(claim.id);
    if (status === 'Approved for Collection' && !window.confirm('Confirm that you personally completed the ownership checklist. This will approve collection, but will not mark the item recovered.')) return;
    setError('');
    setReviewing(claim.id);
    try {
      await adminApi(`/claims/${claim.id}`, { method: 'PATCH', body: JSON.stringify({ status, verification }) });
      setVerificationByClaim((current) => { const next = { ...current }; delete next[claim.id]; return next; });
      await onRefresh();
    } catch (requestError) { setError(requestError.message); if (requestError.status === 409) await onRefresh(); }
    finally { setReviewing(''); }
  };
  const viewNote = async (claim) => {
    setError(''); setLoadingNote(claim.id);
    try {
      const result = await adminApi(`/admin/claims/${claim.id}/private-note`);
      setNotes((current) => ({ ...current, [claim.id]: result.note }));
    } catch (requestError) { setError(requestError.message); }
    finally { setLoadingNote(''); }
  };
  const visibleClaims = focusedClaimId ? claims.filter((claim) => claim.id === focusedClaimId) : claims;
  return (
    <>
      <SectionHeading
        title="Ownership Verification"
        description="Only an authorized reviewer can decide a claim after recording a genuine ownership check. Match, chat, and photo activity never approve collection."
        count={visibleClaims.length}
      />
      {focusedClaimId && (
        <div className="notice admin-notice">
          <span>Reviewing the claim linked to a customer-confirmation request.</span>
          <button className="text-link" type="button" onClick={onClearFocus}>Show all claims</button>
        </div>
      )}
      {error && <div className="notice">{error}</div>}
      <div className="admin-claim-list">
        {visibleClaims.map((claim) => {
          const transitions = getAllowedClaimTransitions(claim.status);
          const hasNote = Object.prototype.hasOwnProperty.call(notes, claim.id);
          const verification = verificationFor(claim.id);
          const latestActivity = claim.activity?.at(-1);
          return (
            <article className="panel admin-claim admin-claim-card" key={claim.id} id={`claim-${claim.id}`}>
              <div className="claim-card-header">
                <div className="claim-header-left">
                  <span className={`status status-${claim.status.toLowerCase().replaceAll(' ', '-')}`}>{claim.status}</span>
                  <h3 className="claim-card-title">Claim <code className="claim-id-code">{claim.id}</code></h3>
                </div>
                <div className="claim-header-right">
                  <span className="claim-date-badge"><Clock size={12}/> Submitted {new Date(claim.createdAt).toLocaleString()}</span>
                </div>
              </div>

              <div className="claim-info-grid">
                <div className="claim-info-card">
                  <span className="claim-info-label"><User size={13}/> Claimant</span>
                  <strong className="claim-info-value">{claim.claimant?.name || 'Unavailable'}</strong>
                  <span className="claim-info-sub">User ID: <code>{claim.claimant?.id || 'Unavailable'}</code></span>
                </div>
                <div className="claim-info-card lost-border">
                  <span className="claim-info-label"><FileText size={13}/> Lost Report</span>
                  <strong className="claim-info-value">{claim.lostReport?.item || 'Unavailable'}</strong>
                  <span className="claim-info-sub">{claim.lostReport?.ref || claim.lostId} · {claim.lostReport?.category || ''}</span>
                  {claim.lostReport?.location && <span className="claim-info-loc"><MapPinned size={11}/> {String(claim.lostReport.location).replace(/Â·/g, '·')}</span>}
                </div>
                <div className="claim-info-card found-border">
                  <span className="claim-info-label"><Package size={13}/> Found Report</span>
                  <strong className="claim-info-value">{claim.foundReport?.item || 'Unavailable'}</strong>
                  <span className="claim-info-sub">{claim.foundReport?.ref || claim.foundId} · {claim.foundReport?.category || ''}</span>
                  {claim.foundReport?.location && <span className="claim-info-loc"><MapPinned size={11}/> {String(claim.foundReport.location).replace(/Â·/g, '·')}</span>}
                </div>
              </div>

              {latestActivity?.at && (
                <div className="claim-activity-pill">
                  <Activity size={12}/> Latest Activity: <b>{latestActivity.status}</b> on {new Date(latestActivity.at).toLocaleString()}
                </div>
              )}

              <ClaimReviewReportMedia lostReport={claim.lostReport} foundReport={claim.foundReport}/>

              <div className="claim-note-section">
                {hasNote ? (
                  <div className="claim-note-box">
                    <span className="claim-note-title"><ShieldCheck size={14}/> Private Reviewer Note</span>
                    <p>{notes[claim.id] || 'No private note was provided.'}</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="text-link claim-note-trigger"
                    onClick={() => viewNote(claim)}
                    disabled={loadingNote === claim.id}
                  >
                    <ShieldCheck size={14}/> {loadingNote === claim.id ? 'Opening note…' : 'View private note'}
                  </button>
                )}
              </div>

              {transitions.length > 0 && (
                <div className="claim-verification-section">
                  <OwnershipVerificationChecklist
                    value={verification}
                    onChange={(next) => updateVerification(claim.id, next)}
                    approving={transitions.includes('Approved for Collection')}
                    disabled={reviewing === claim.id}
                  />
                  <div className="split-actions claim-action-buttons">
                    {transitions.map((status) => (
                      <button
                        type="button"
                        className={status === 'Approved for Collection' ? 'button button-dark button-small' : 'button button-light button-small'}
                        key={status}
                        onClick={() => review(claim, status)}
                        disabled={reviewing === claim.id}
                      >
                        {reviewing === claim.id ? 'Saving…' : status === 'Approved for Collection' ? 'Approve for collection' : status === 'Rejected' ? 'Reject claim' : 'Mark disputed'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {visibleClaims.length === 0 && (
          <EmptyState
            title={focusedClaimId ? 'That claim is unavailable' : 'No ownership claims'}
            text={focusedClaimId ? 'Refresh and return to the confirmation request.' : 'Submitted review requests will appear here.'}
          />
        )}
      </div>
    </>
  );
}

function Deposits({ records = [] }) {
  return (
    <>
      <SectionHeading title="Police / Authority Deposits" description="Custody records entered by authorized organization staff." count={records.length}/>
      <div className="admin-table-container">
        <div className="admin-table-scroll">
          <table className="admin-table admin-deposits-table">
            <thead>
              <tr>
                <th scope="col" className="col-dep-auth">AUTHORITY</th>
                <th scope="col" className="col-dep-report">REPORT</th>
                <th scope="col" className="col-dep-ref">RECEIPT REFERENCE</th>
                <th scope="col" className="col-dep-date">DEPOSIT DATE</th>
                <th scope="col" className="col-dep-notes">STAFF NOTES</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id} className="admin-deposit-row">
                  <td className="col-dep-auth"><strong className="dep-auth-name">{record.authority}</strong></td>
                  <td className="col-dep-report"><span className="dep-report-id">{record.reportId}</span></td>
                  <td className="col-dep-ref"><code className="dep-ref-code">{record.reference || '—'}</code></td>
                  <td className="col-dep-date"><span className="dep-date-text">{new Date(record.date).toLocaleString()}</span></td>
                  <td className="col-dep-notes"><span className="dep-notes-text">{record.notes || '—'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {records.length === 0 && <EmptyState title="No deposit records" text="Authority deposits are recorded from the organization dashboard."/>}
      </div>
      <p className="admin-data-note"><ShieldCheck size={14}/> These are application records. No police database integration is configured.</p>
    </>
  );
}

function Analytics({ data }) {
  const statuses = data.reports.reduce((counts, report) => { counts[report.status] = (counts[report.status] || 0) + 1; return counts; }, {});
  return <><SectionHeading title="Analytics" description="Counts computed from the current backend records."/><div className="admin-stat-grid"><Metric label="Lost reports" value={data.analytics.lost}/><Metric label="Found reports" value={data.analytics.found}/><Metric label="Recovered reports" value={data.analytics.recovered}/><Metric label="Pending ownership claims" value={data.analytics.pendingClaims}/></div><section className="panel admin-panel"><SectionHeading title="Reports by status" description="Current report lifecycle totals."/>{Object.entries(statuses).length ? Object.entries(statuses).map(([status, count]) => <div className="analytics-row" key={status}><span>{status}</span><div><i style={{ width: `${Math.max(3, count / Math.max(1, data.reports.length) * 100)}%` }}/></div><b>{count}</b></div>) : <EmptyState title="No analytics yet" text="Reports will be summarized here."/>}</section></>;
}

function Metric({ label, value }) { return <div className="admin-stat"><span><Activity size={18}/></span><small>{label}</small><b>{value}</b></div>; }
function AuditLogs({ records }) { return <><SectionHeading title="Audit Logs" description="Latest recorded account, report, claim, and custody actions." count={records.length}/><section className="panel admin-panel"><AuditList records={records}/>{records.length === 0 && <EmptyState title="No audit events" text="Recorded administrative activity will appear here."/>}</section></>; }
function AuditList({ records }) { return <div className="admin-audit-list">{records.map((record) => <div className="admin-audit-row" key={record.id}><span><Activity size={15}/></span><div><b>{record.action.replaceAll('.', ' ')}</b><small>{record.record || 'Platform'} · {new Date(record.date).toLocaleString()}</small></div></div>)}</div>; }
function EmptyState({ title, text }) { return <div className="admin-empty"><ShieldCheck size={22}/><b>{title}</b><p>{text}</p></div>; }
