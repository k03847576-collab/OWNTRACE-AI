import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, CheckCircle2, ChevronRight, Inbox, LoaderCircle,
  MapPin, MessageCircle, Paperclip, Search, Send, ShieldCheck,
  Sparkles, Trash2, TriangleAlert, X,
} from 'lucide-react';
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

const readableDate = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
};

export default function CustomerMessages() {
  const [conversations, setConversations] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [drafts, setDrafts] = useState({});
  const [attachments, setAttachments] = useState({});
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState('');
  const [deleting, setDeleting] = useState('');
  const [responding, setResponding] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mobileChatOpen, setMobileChatOpen] = useState(false);

  const messagesEndRef = useRef(null);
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
      const fetchedConversations = messageData.conversations || [];
      setConversations(fetchedConversations);
      setVerifications(verificationData.verifications || []);
      return fetchedConversations;
    } catch (requestError) {
      if (!background) setError(requestError.message);
      return [];
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh().then((list) => {
      if (focusedReportId) {
        setSelectedReportId(focusedReportId);
        setMobileChatOpen(true);
      } else if (list.length > 0 && !selectedReportId) {
        setSelectedReportId(list[0].report.id);
      }
    });

    const poll = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh({ background: true });
    }, 8_000);
    return () => window.clearInterval(poll);
  }, [refresh, focusedReportId]);

  // Update selected report if query parameter changes
  useEffect(() => {
    if (focusedReportId) {
      setSelectedReportId(focusedReportId);
      setMobileChatOpen(true);
    }
  }, [focusedReportId]);

  const visibleConversations = useMemo(() => {
    const list = focusedReportId
      ? conversations.filter((c) => c.report.id === focusedReportId)
      : conversations;
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter((c) =>
      c.report.item.toLowerCase().includes(q) ||
      c.report.ref.toLowerCase().includes(q) ||
      (c.report.location && c.report.location.toLowerCase().includes(q))
    );
  }, [conversations, focusedReportId, searchQuery]);

  const visibleVerifications = useMemo(() => focusedVerificationId
    ? verifications.filter((v) => v.id === focusedVerificationId)
    : verifications, [focusedVerificationId, verifications]);

  const currentConversation = useMemo(() => {
    return conversations.find((c) => c.report.id === selectedReportId) || null;
  }, [conversations, selectedReportId]);

  // Scroll to bottom when messages change
  useEffect(() => {
    if (currentConversation?.messages) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [currentConversation?.messages?.length, selectedReportId]);

  const clearFocus = () => {
    navigate('/messages');
    setSearchQuery('');
  };

  const handleSelectConversation = (reportId) => {
    setSelectedReportId(reportId);
    setMobileChatOpen(true);
    const conv = conversations.find((c) => c.report.id === reportId);
    if (conv && conv.unreadCount > 0) {
      markRead(reportId);
    }
  };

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
      setNotice(attachment ? 'Your message and image were sent securely.' : 'Your message was sent to an administrator.');
      await refresh({ background: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending('');
    }
  };

  const markRead = async (reportId) => {
    try {
      await customerApi(`/reports/${reportId}/messages/read`, { method: 'POST' });
      await refresh({ background: true });
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const respond = async (verificationId, response) => {
    setResponding(verificationId);
    setError('');
    try {
      const result = await customerApi(`/match-verifications/${verificationId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ response }),
      });
      setVerifications((current) =>
        current.map((entry) => (entry.id === verificationId ? result.verification : entry))
      );
      setNotice('Your response was recorded for an administrator to review. It does not approve a claim or collection.');
      await refresh({ background: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setResponding('');
    }
  };

  const deleteMessage = async (message) => {
    if (
      message.senderRole !== 'user' ||
      message.deleted ||
      !window.confirm('Remove this message for both participants? The message content and attachment will no longer be available.')
    ) return;
    setDeleting(message.id);
    setError('');
    try {
      const result = await customerApi(`/messages/${message.id}`, { method: 'DELETE' });
      setConversations((current) =>
        current.map((conversation) => {
          if (conversation.report.id !== result.message.reportId) return conversation;
          const messages = conversation.messages.map((entry) =>
            entry.id === result.message.id ? result.message : entry
          );
          return {
            ...conversation,
            messages,
            latestMessage: conversation.latestMessage?.id === result.message.id ? result.message : conversation.latestMessage,
          };
        })
      );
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
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  };

  const activeReport = currentConversation?.report;
  const currentDraft = drafts[selectedReportId] || '';
  const currentAttachment = attachments[selectedReportId] || null;

  return (
    <div className="chat-page-container">
      <div className="page-intro" style={{ marginBottom: '18px' }}>
        <div>
          <div className="eyebrow">COMMUNICATION CENTER</div>
          <h1>Messages & inquiries</h1>
          <p>Coordinate with administrators regarding your reports, question details, and review possible match checks safely.</p>
        </div>
        {(focusedReportId || focusedVerificationId) && (
          <button type="button" className="button button-light button-small" onClick={clearFocus}>
            Show all conversations
          </button>
        )}
      </div>

      {error && <div className="notice" style={{ marginBottom: '16px' }}><TriangleAlert size={16}/>{error}</div>}
      {notice && !error && (
        <div className="success-inline" style={{ marginBottom: '16px' }}>
          <CheckCircle2 size={17}/>
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss message">×</button>
        </div>
      )}

      {/* Match Confirmation Banner (if any requests exist) */}
      {visibleVerifications.length > 0 && (
        <section className="panel match-verification-card" style={{ marginBottom: '20px', padding: '18px 22px' }}>
          <div className="match-verification-head">
            <span className="match-verification-icon"><Sparkles size={18}/></span>
            <div>
              <h2 style={{ fontSize: '15px', margin: 0, fontWeight: 700, color: 'var(--ot-brand-navy-900)' }}>
                Match Confirmation Requests ({visibleVerifications.length})
              </h2>
              <p style={{ fontSize: '12px', margin: '3px 0 0', color: 'var(--ot-neutral-500)' }}>
                An administrator found a possible match. Please review and confirm if it resembles your item.
              </p>
            </div>
          </div>
          <div className="match-verification-list" style={{ marginTop: '14px', display: 'grid', gap: '12px' }}>
            {visibleVerifications.map((verification) => {
              const pending = verification.status === 'Pending customer confirmation';
              return (
                <div key={verification.id} className="match-verification-item">
                  <div className="match-verification-item-copy">
                    <span className="ot-badge ot-badge-info">{verification.status}</span>
                    <strong style={{ display: 'block', fontSize: '13px', margin: '4px 0 2px', color: 'var(--ot-brand-navy-900)' }}>
                      {verification.lost?.item} <span style={{ fontWeight: 400, color: 'var(--ot-neutral-500)' }}>({verification.lost?.ref})</span>
                    </strong>
                    <span style={{ fontSize: '11px', color: 'var(--ot-neutral-500)' }}>
                      Requested {readableDate(verification.requestedAt)}
                      {verification.respondedAt && ` · Responded ${readableDate(verification.respondedAt)}`}
                    </span>
                  </div>
                  {pending ? (
                    <div className="match-verification-item-actions">
                      <button
                        className="button button-dark button-small"
                        type="button"
                        disabled={responding === verification.id}
                        onClick={() => respond(verification.id, 'yes')}
                      >
                        {responding === verification.id ? 'Saving…' : 'Yes, this may be mine'}
                      </button>
                      <button
                        className="button button-light button-small"
                        type="button"
                        disabled={responding === verification.id}
                        onClick={() => respond(verification.id, 'no')}
                      >
                        Not my item
                      </button>
                      <button
                        className="text-link"
                        type="button"
                        style={{ fontSize: '11px' }}
                        disabled={responding === verification.id}
                        onClick={() => respond(verification.id, 'help')}
                      >
                        Need assistance
                      </button>
                    </div>
                  ) : (
                    <div style={{ fontSize: '11px', color: 'var(--ot-neutral-600)', alignSelf: 'center' }}>
                      Status: <strong>{verification.response === 'yes' ? 'Confirmed by you' : verification.response === 'no' ? 'Declined by you' : 'Help requested'}</strong>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Two-Column Chat Workspace */}
      {loading && conversations.length === 0 ? (
        <div className="panel admin-loading" style={{ height: '360px' }}>
          <LoaderCircle className="spin" size={24}/>
          <span>Loading your conversations…</span>
        </div>
      ) : conversations.length === 0 ? (
        <div className="panel" style={{ padding: '48px 24px', textAlign: 'center' }}>
          <div className="empty">
            <span style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'var(--ot-brand-blue-50)', color: 'var(--ot-brand-blue-600)', display: 'grid', placeItems: 'center', margin: '0 auto 16px' }}>
              <MessageCircle size={24}/>
            </span>
            <b style={{ fontSize: '15px', color: 'var(--ot-brand-navy-900)' }}>No conversations yet</b>
            <p style={{ fontSize: '12px', color: 'var(--ot-neutral-500)', maxWidth: '400px', margin: '6px auto 18px' }}>
              Once you create a lost or found report, a secure communication channel with our administration team is established automatically.
            </p>
            <button className="button button-dark" type="button" onClick={() => navigate('/report/lost')}>
              Report a lost item
            </button>
          </div>
        </div>
      ) : (
        <div className={`chat-workspace ${mobileChatOpen ? 'mobile-chat-open' : ''}`}>
          {/* Left Column: Conversation Sidebar */}
          <aside className="chat-sidebar">
            <div className="chat-sidebar-header">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <span className="chat-sidebar-title">Reports & Channels</span>
                <span className="chat-sidebar-count">{conversations.length}</span>
              </div>
              <div className="chat-search-wrap">
                <Search size={14} className="chat-search-icon"/>
                <input
                  type="text"
                  className="chat-search-input"
                  placeholder="Filter reports..."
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
              {visibleConversations.map((c) => {
                const isSelected = c.report.id === selectedReportId;
                const snippet = c.latestMessage
                  ? (c.latestMessage.deleted
                      ? 'Message removed'
                      : (c.latestMessage.body || (c.latestMessage.attachment ? 'Photo attachment' : '')))
                  : 'No messages yet';
                const senderPrefix = c.latestMessage
                  ? (c.latestMessage.senderRole === 'user' ? 'You: ' : 'Admin: ')
                  : '';
                const displayTime = c.latestMessage?.createdAt
                  ? readableDate(c.latestMessage.createdAt)
                  : c.report.date;

                return (
                  <button
                    key={c.report.id}
                    type="button"
                    className={`chat-convo-item ${isSelected ? 'is-active' : ''} ${c.unreadCount > 0 ? 'has-unread' : ''}`}
                    onClick={() => handleSelectConversation(c.report.id)}
                  >
                    <div className="chat-convo-avatar">
                      <ConversationReportImage report={c.report}/>
                      {c.unreadCount > 0 && <span className="chat-unread-dot"/>}
                    </div>
                    <div className="chat-convo-content">
                      <div className="chat-convo-top">
                        <strong className="chat-convo-name">{c.report.item}</strong>
                        <span className="chat-convo-time">{displayTime}</span>
                      </div>
                      <div className="chat-convo-meta">
                        <span className="chat-convo-ref">{c.report.ref}</span>
                        <span className={`status status-${c.report.status.toLowerCase().replaceAll(' ', '-')}`} style={{ fontSize: '8px', padding: '2px 6px' }}>
                          {c.report.status}
                        </span>
                      </div>
                      <p className="chat-convo-snippet">
                        {senderPrefix && <span className="chat-snippet-sender">{senderPrefix}</span>}
                        {snippet}
                      </p>
                    </div>
                    {c.unreadCount > 0 && (
                      <span className="chat-unread-badge">{c.unreadCount}</span>
                    )}
                  </button>
                );
              })}
              {visibleConversations.length === 0 && (
                <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--ot-neutral-400)', fontSize: '12px' }}>
                  No matching reports found.
                </div>
              )}
            </div>
          </aside>

          {/* Right Column: Chat Main Area */}
          <main className="chat-main">
            {currentConversation ? (
              <>
                {/* Chat Header */}
                <header className="chat-header">
                  <div className="chat-header-info">
                    <button
                      type="button"
                      className="chat-back-mobile"
                      onClick={() => setMobileChatOpen(false)}
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft size={16}/>
                    </button>
                    <div className="chat-header-thumb">
                      <ConversationReportImage report={activeReport}/>
                    </div>
                    <div className="chat-header-text">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <h2>{activeReport?.item}</h2>
                        <span className="chat-header-ref">{activeReport?.ref}</span>
                      </div>
                      <div className="chat-header-sub">
                        <span className={`status status-${activeReport?.status.toLowerCase().replaceAll(' ', '-')}`} style={{ fontSize: '9px', padding: '2px 8px' }}>
                          {activeReport?.status}
                        </span>
                        {activeReport?.location && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--ot-neutral-500)' }}>
                            <MapPin size={11}/> {activeReport.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="chat-header-actions">
                    {currentConversation.unreadCount > 0 && (
                      <button
                        className="button button-light button-small"
                        type="button"
                        onClick={() => markRead(activeReport.id)}
                      >
                        Mark {currentConversation.unreadCount} read
                      </button>
                    )}
                  </div>
                </header>

                {/* Chat Messages Stream */}
                <div className="chat-messages-stream" aria-label={`Messages for ${activeReport?.item}`}>
                  <div className="chat-security-banner">
                    <ShieldCheck size={14}/>
                    <span>End-to-end audited communication. Official administrators verify reports before any handover.</span>
                  </div>

                  {currentConversation.messages.length > 0 ? (
                    currentConversation.messages.map((message) => {
                      const isMine = message.senderRole === 'user';
                      return (
                        <div
                          key={message.id}
                          className={`chat-bubble-row ${isMine ? 'chat-row-mine' : 'chat-row-other'}`}
                        >
                          <div className={`chat-bubble ${isMine ? 'bubble-mine' : 'bubble-other'}`}>
                            <div className="chat-bubble-sender">
                              {isMine ? 'You' : 'Administrator'}
                            </div>

                            {message.deleted ? (
                              <p className="chat-bubble-deleted">Message removed by sender.</p>
                            ) : (
                              <>
                                {message.body && (
                                  <p className="chat-bubble-text">{message.body}</p>
                                )}
                                <SecureMessageAttachment message={message}/>
                              </>
                            )}

                            <div className="chat-bubble-footer">
                              <span className="chat-bubble-time">
                                {readableDate(message.createdAt)}
                                {isMine && message.readAt ? ' · Read by admin' : ''}
                              </span>

                              {isMine && !message.deleted && (
                                <button
                                  type="button"
                                  className="chat-bubble-unsend"
                                  disabled={deleting === message.id}
                                  onClick={() => deleteMessage(message)}
                                  title="Unsend this message"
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
                      <div className="chat-empty-icon">
                        <MessageCircle size={28}/>
                      </div>
                      <h3>Start a conversation</h3>
                      <p>
                        Have a question regarding <b>{activeReport?.item}</b>? Send an inquiry directly to the administration staff. Sensitive ownership proof is handled through the dedicated verification process.
                      </p>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Chat Composer */}
                <footer className="chat-composer-wrap">
                  <div className="chat-composer-box">
                    <textarea
                      className="chat-composer-textarea"
                      placeholder={`Write a message regarding ${activeReport?.item}...`}
                      rows={2}
                      value={currentDraft}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [selectedReportId]: e.target.value }))}
                      onInput={resizeComposer}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                          e.preventDefault();
                          sendMessage(selectedReportId);
                        }
                      }}
                    />

                    <div className="chat-composer-toolbar">
                      <div className="chat-composer-attachment">
                        <ImageAttachmentPicker
                          file={currentAttachment}
                          onSelect={(file) => setAttachments((prev) => ({ ...prev, [selectedReportId]: file }))}
                          onRemove={() => setAttachments((prev) => ({ ...prev, [selectedReportId]: null }))}
                          disabled={sending === selectedReportId}
                        />
                      </div>

                      <div className="chat-composer-send">
                        <small className="chat-composer-hint">Ctrl + Enter to send</small>
                        <button
                          type="button"
                          className="button button-dark button-small"
                          disabled={sending === selectedReportId || (!currentDraft.trim() && !currentAttachment)}
                          onClick={() => sendMessage(selectedReportId)}
                        >
                          {sending === selectedReportId ? (
                            <LoaderCircle className="spin" size={14}/>
                          ) : (
                            <Send size={14}/>
                          )}
                          <span>{sending === selectedReportId ? 'Sending…' : 'Send'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </footer>
              </>
            ) : (
              <div className="chat-no-selection">
                <Inbox size={32}/>
                <h3>Select a conversation</h3>
                <p>Choose an item from the list on the left to view messages and contact administrators.</p>
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
