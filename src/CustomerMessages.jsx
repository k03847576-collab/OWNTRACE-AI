import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, LoaderCircle, MessageCircle, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { ConversationReportImage, ImageAttachmentPicker, SecureMessageAttachment } from './ConversationMedia.jsx';

async function customerApi(path, options = {}) {
  const token = localStorage.getItem('ot-token');
  const isFormData = options.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return body;
}

const readableDate = (value) => value ? new Date(value).toLocaleString() : '';

export default function CustomerMessages() {
  const [conversations, setConversations] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [attachments, setAttachments] = useState({});
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState('');
  const [deleting, setDeleting] = useState('');
  const [responding, setResponding] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const location = useLocation();
  const navigate = useNavigate();
  const focusedReportId = new URLSearchParams(location.search).get('report');
  const focusedVerificationId = new URLSearchParams(location.search).get('verification');

  const refresh = useCallback(async ({ background = false } = {}) => {
    if (!background) {
      setLoading(true);
      setError('');
    }
    try {
      const [messageData, verificationData] = await Promise.all([
        customerApi('/messages'),
        customerApi('/match-verifications'),
      ]);
      setConversations(messageData.conversations || []);
      setVerifications(verificationData.verifications || []);
    } catch (requestError) {
      if (!background) setError(requestError.message);
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const poll = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh({ background: true });
    }, 8_000);
    return () => window.clearInterval(poll);
  }, [refresh]);
  const visibleConversations = useMemo(() => focusedReportId
    ? conversations.filter((conversation) => conversation.report.id === focusedReportId)
    : conversations, [conversations, focusedReportId]);
  const visibleVerifications = useMemo(() => focusedVerificationId
    ? verifications.filter((verification) => verification.id === focusedVerificationId)
    : verifications, [focusedVerificationId, verifications]);
  const clearFocus = () => navigate('/messages');

  const sendMessage = async (reportId) => {
    const body = String(drafts[reportId] || '').trim();
    const attachment = attachments[reportId] || null;
    if (!body && !attachment) {
      setError('Write a message, attach an image, or both.');
      return;
    }
    setSending(reportId);
    setError('');
    try {
      const payload = attachment ? new FormData() : null;
      if (payload) {
        payload.append('body', body);
        payload.append('attachment', attachment);
      }
      await customerApi(`/reports/${reportId}/messages`, {
        method: 'POST',
        body: payload || JSON.stringify({ body }),
      });
      setDrafts((current) => ({ ...current, [reportId]: '' }));
      setAttachments((current) => ({ ...current, [reportId]: null }));
      setNotice(attachment ? 'Your message and private image were sent to an administrator.' : 'Your message was sent to an administrator.');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending('');
    }
  };

  const markRead = async (reportId) => {
    try {
      await customerApi(`/reports/${reportId}/messages/read`, { method: 'POST' });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const respond = async (verificationId, response) => {
    setResponding(verificationId);
    setError('');
    try {
      const result = await customerApi(`/match-verifications/${verificationId}/respond`, { method: 'POST', body: JSON.stringify({ response }) });
      setVerifications((current) => current.map((entry) => entry.id === verificationId ? result.verification : entry));
      setNotice('Your response was recorded for an administrator to review. It does not approve a claim or collection.');
      await refresh({ background: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setResponding('');
    }
  };

  const deleteMessage = async (message) => {
    if (message.senderRole !== 'user' || message.deleted || !window.confirm('Remove this message for both participants? The message content and attachment will no longer be available.')) return;
    setDeleting(message.id); setError('');
    try {
      const result = await customerApi(`/messages/${message.id}`, { method: 'DELETE' });
      setConversations((current) => current.map((conversation) => {
        if (conversation.report.id !== result.message.reportId) return conversation;
        const messages = conversation.messages.map((entry) => entry.id === result.message.id ? result.message : entry);
        return {
          ...conversation,
          messages,
          latestMessage: conversation.latestMessage?.id === result.message.id ? result.message : conversation.latestMessage,
        };
      }));
      setNotice('Your message was removed for both participants.');
      await refresh({ background: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDeleting('');
    }
  };

  const resizeComposer = (event) => {
    const textarea = event.currentTarget;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 208)}px`;
  };

  return <>
    <div className="form-heading">
      <span className="eyebrow">PRIVATE UPDATES</span>
      <h1>Messages & match checks</h1>
      <p>Contact an administrator about your reports and review possible matches. A match check never approves a claim or collection by itself.</p>
    </div>
    {(focusedReportId || focusedVerificationId) && <button type="button" className="text-link" onClick={clearFocus}>Show all messages and match checks</button>}
    {error && <div className="notice">{error}</div>}
    {notice && !error && <div className="success-inline"><CheckCircle2 size={18}/>{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
    {loading ? <div className="panel admin-loading"><LoaderCircle className="spin"/> Loading your messages…</div> : <>
      <section className="panel admin-panel" id={focusedVerificationId ? `verification-${focusedVerificationId}` : undefined}>
        <div className="panel-head"><div><h2>Possible-match confirmation</h2><p>Review only your own request. Another person’s item details stay protected.</p></div></div>
        {visibleVerifications.length ? <div className="admin-match-list">{visibleVerifications.map((verification) => {
          const pending = verification.status === 'Pending customer confirmation';
          return <article className="admin-match" key={verification.id} id={`verification-${verification.id}`}>
            <span className="match-chip"><Sparkles size={13}/>{verification.status}</span>
            <b>{verification.lost.item} · {verification.lost.ref}</b>
            <small>Requested for your account (ID: {verification.owner?.id || 'unavailable'})</small>
            <p>A possible community match is available for review. Item-identifying details remain with authorized reviewers.</p>
            <small>Requested {readableDate(verification.requestedAt)}</small>
            {verification.respondedAt && <small>Your response was recorded {readableDate(verification.respondedAt)}</small>}
            {pending ? <div className="split-actions"><button className="button button-dark button-small" type="button" disabled={responding === verification.id} onClick={() => respond(verification.id, 'yes')}>{responding === verification.id ? 'Saving…' : 'Yes, this may be my item'}</button><button className="button button-light button-small" type="button" disabled={responding === verification.id} onClick={() => respond(verification.id, 'no')}>No, this is not my item</button><button className="text-link" type="button" disabled={responding === verification.id} onClick={() => respond(verification.id, 'help')}>I need help from an admin</button></div> : <small>Next step: {verification.status === 'Admin reviewed' ? 'An administrator reviewed this response. It did not approve a claim or collection.' : 'An administrator must review your response before any next action.'}<br/>Response: {verification.response === 'yes' ? 'This may be my item' : verification.response === 'no' ? 'This is not my item' : verification.response === 'help' ? 'Help requested' : 'Awaiting review'}</small>}
          </article>;
        })}</div> : <div className="admin-empty"><Sparkles size={22}/><b>{focusedVerificationId ? 'That confirmation request is unavailable' : 'No match checks right now'}</b><p>{focusedVerificationId ? 'It may have been removed or is not available to your account.' : 'If an administrator needs your confirmation, it will appear here.'}</p></div>}
      </section>

      <section className="admin-match-list">
        {visibleConversations.map((conversation) => <article className="panel admin-panel" key={conversation.report.id} id={`conversation-${conversation.report.id}`}>
          <div className="panel-head"><div className="conversation-report-heading"><ConversationReportImage report={conversation.report}/><div><h2>{conversation.report.item}</h2><p>{conversation.report.ref} · {conversation.report.status}</p></div></div>{conversation.unreadCount > 0 && <button className="button button-light button-small" type="button" onClick={() => markRead(conversation.report.id)}>Mark {conversation.unreadCount} message{conversation.unreadCount === 1 ? '' : 's'} read</button>}</div>
          <div className="customer-message-history" aria-label={`Messages for ${conversation.report.ref}`}>
            {conversation.messages.length ? conversation.messages.map((message) => <div className={`customer-message ${message.senderRole === 'user' ? 'mine' : 'admin'}`} key={message.id}><b>{message.senderRole === 'user' ? 'You' : 'Administrator'}</b>{message.deleted ? <p className="message-deleted">Message removed by sender.</p> : <>{message.body && <p>{message.body}</p>}<SecureMessageAttachment message={message}/></>}<div className="message-meta"><small>{readableDate(message.createdAt)}{message.senderRole === 'user' && message.readAt ? ' · Read by an administrator' : ''}</small>{message.senderRole === 'user' && !message.deleted && <button className="text-link message-delete" type="button" disabled={deleting === message.id} onClick={() => deleteMessage(message)}>{deleting === message.id ? 'Removing…' : <><Trash2 size={13}/> Unsend</>}</button>}</div></div>) : <div className="admin-empty"><MessageCircle size={20}/><b>No messages yet</b><p>Send a concise question to the administrator handling this report.</p></div>}
          </div>
          <label>Message an administrator<textarea className="message-composer-input" maxLength="1500" rows="3" value={drafts[conversation.report.id] || ''} onChange={(event) => setDrafts((current) => ({ ...current, [conversation.report.id]: event.target.value }))} onInput={resizeComposer} placeholder="Ask about this report without sharing private identifiers in the message."/></label>
          <div className="message-compose-actions"><ImageAttachmentPicker file={attachments[conversation.report.id]} onSelect={(file) => setAttachments((current) => ({ ...current, [conversation.report.id]: file }))} onRemove={() => setAttachments((current) => ({ ...current, [conversation.report.id]: null }))} disabled={sending === conversation.report.id}/><button className="button button-dark button-small" type="button" disabled={sending === conversation.report.id || (!String(drafts[conversation.report.id] || '').trim() && !attachments[conversation.report.id])} onClick={() => sendMessage(conversation.report.id)}>{sending === conversation.report.id ? <LoaderCircle className="spin" size={15}/> : <Send size={15}/>} {sending === conversation.report.id ? 'Sending…' : 'Send message'}</button></div>
        </article>)}
        {visibleConversations.length === 0 && <div className="panel admin-empty"><ShieldCheck size={22}/><b>{focusedReportId ? 'That conversation is unavailable' : 'No reports yet'}</b><p>{focusedReportId ? 'The report may have been removed or is not available to your account.' : 'Create a report first, then you can contact an administrator here.'}</p></div>}
      </section>
    </>}
  </>;
}
