import { useEffect, useId, useRef, useState } from 'react';
import { ImageOff, Paperclip, X } from 'lucide-react';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function ConversationReportImage({ report }) {
  const [failed, setFailed] = useState(false);
  const source = report?.images?.[0] || report?.image || '';
  return <div className="conversation-report-image">
    {source && !failed
      ? <img src={source} alt="" onError={() => setFailed(true)}/>
      : <span className="conversation-image-placeholder"><ImageOff size={18}/>Report image unavailable</span>}
  </div>;
}

export function ImageAttachmentPicker({ file, onSelect, onRemove, disabled = false }) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) {
      setPreview('');
      return undefined;
    }
    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const choose = (event) => {
    const selected = event.target.files?.[0] || null;
    event.target.value = '';
    if (!selected) return;
    if (!supportedTypes.has(selected.type)) {
      setError('Choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (selected.size > MAX_IMAGE_BYTES) {
      setError('Images must be under 5 MB.');
      return;
    }
    setError('');
    onSelect(selected);
  };

  return <div className="message-attachment-picker">
    <input ref={inputRef} id={inputId} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} disabled={disabled}/>
    {!file ? <label className="button button-light button-small" htmlFor={inputId}><Paperclip size={15}/>Attach image</label> : <div className="message-attachment-preview"><img src={preview} alt="Selected image preview"/><div><small>{file.name || 'Selected image'}</small><button type="button" className="text-link" onClick={() => { setError(''); onRemove(); }} disabled={disabled}><X size={14}/>Remove</button></div></div>}
    {error && <small className="message-attachment-error">{error}</small>}
  </div>;
}

export function SecureMessageAttachment({ message }) {
  const [state, setState] = useState({ loading: true, url: '', error: '' });

  useEffect(() => {
    if (!message?.attachment || !message?.id) return undefined;
    const controller = new AbortController();
    let objectUrl = '';
    setState({ loading: true, url: '', error: '' });
    const token = localStorage.getItem('ot-token');
    fetch(`/api/messages/${encodeURIComponent(message.id)}/attachment`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Attachment unavailable');
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        setState({ loading: false, url: objectUrl, error: '' });
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setState({ loading: false, url: '', error: 'Image attachment is unavailable.' });
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [message?.attachment?.id, message?.id]);

  if (!message?.attachment) return null;
  if (state.loading) return <div className="message-attachment-loading">Loading image…</div>;
  if (state.error) return <div className="message-attachment-error"><ImageOff size={16}/>{state.error}</div>;
  return <img className="message-attachment-image" src={state.url} alt="Conversation image attachment"/>;
}
