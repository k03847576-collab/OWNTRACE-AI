import { useCallback, useEffect, useState } from 'react';
import { Bell, LoaderCircle, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { notificationDestination } from '../shared/notification-navigation.js';

async function notificationApi(path, options = {}) {
  const token = localStorage.getItem('ot-token');
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Notification request could not be completed.');
  return body;
}

export default function NotificationCenter({ user }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const navigate = useNavigate();
  const refresh = useCallback(async () => {
    try {
      setError('');
      const result = await notificationApi('/notifications');
      setItems(result.notifications || []);
    } catch (requestError) {
      setError(requestError.message);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  const markRead = async (notification) => {
    if (notification.read) return true;
    await notificationApi(`/notifications/${notification.id}/read`, { method: 'POST' });
    setItems((current) => current.map((item) => item.id === notification.id ? { ...item, read: true } : item));
    window.dispatchEvent(new Event('owntrace-notifications-updated'));
    return true;
  };
  const open = async (notification) => {
    setBusy(notification.id);
    setError('');
    try {
      await markRead(notification);
      const destination = notificationDestination(notification, user.role);
      if (destination) navigate(destination);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy('');
    }
  };
  const markAll = async () => {
    setBusy('all');
    setError('');
    try {
      for (const notification of items.filter((item) => !item.read)) await markRead(notification);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy('');
    }
  };

  return <>
    <div className="form-heading"><span className="eyebrow">UPDATES</span><h1>Notifications</h1><p>Open the report, conversation, or confirmation request that needs your attention.</p></div>
    {error && <div className="notice">{error}</div>}
    <div className="panel notification-panel"><div className="panel-head"><div><h2>Recent updates</h2></div><button className="text-link" type="button" onClick={markAll} disabled={busy === 'all'}>{busy === 'all' ? 'Marking…' : 'Mark all as read'}</button></div>{items.length ? items.map((notification) => {
      const destination = notificationDestination(notification, user.role);
      return <button className={`notification-row ${notification.read ? 'read' : ''}`} type="button" key={notification.id} onClick={() => open(notification)} disabled={busy === notification.id}><span className="notif-icon"><Sparkles size={18}/></span><span className="notification-copy"><b>{notification.title}</b><span>{notification.body}</span><small>{new Date(notification.date).toLocaleDateString()}{destination ? ' · Open update' : ' · Mark as read'}</small></span>{busy === notification.id ? <LoaderCircle className="spin" size={16}/> : !notification.read && <i/>}</button>;
    }) : <div className="admin-empty"><Bell size={22}/><b>You’re all caught up</b><p>New report, message, and review updates will appear here.</p></div>}</div>
  </>;
}
