// Chat between a family and a nurse who visits them, open any time (server/api.mjs, chat_messages).
// Family: /chat/:nurseId (from Visit Details, or Appointment details for an expert). Nurses chat from the nurse app,
// experts from the experts dashboard's Messages tab (same tables).
// The family can send a photo, PDF or Word file (after choosing it: Delete or Send), and tap a message to edit or delete
// it (their own) or pin it (any; one pinned message, shown at the top). A deleted message stays as "This message was deleted".
// The latest messages are read again every 4 seconds while the chat is open, so the nurse's edits and deletes show too.
// Messages and files are deleted by the server 48 hours after they were sent. Needs the server.
import { html, useState, useEffect, useRef, Icon } from '../core.js';
import { useStore } from '../../store.js';
import { TopBar, Empty, Avatar } from '../components.js';
import { getPerson } from '../../lib/catalog.js';
import { chatContact, chatRead, chatSend, chatFile, chatEdit, chatDelete, chatPin } from '../../lib/sync.js';
import { fmtDate } from '../../lib/dates.js';

export const telLink = (phone) => {
  const d = String(phone ?? '').replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `tel:+91${d}` : null;
};

const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const dayOf = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); // India date
const sizeLabel = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const isImage = (type) => /^image\//.test(type ?? '');
const preview = (m) => (m.file ? `${isImage(m.file.type) ? 'Photo' : 'File'}: ${m.file.name}` : m.text);
const MAX_FILE = 10 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.pdf,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const toBase64 = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] ?? '');
  r.onerror = () => rej(new Error('Could not read the file.'));
  r.readAsDataURL(file);
});

// A file in a message: a photo shows small; anything else as its name and size. Both open in a new tab.
function FileLink({ file, fileUrl }) {
  const href = fileUrl(file.url);
  const stop = (e) => e.stopPropagation(); // opening the file, not the message menu
  return isImage(file.type)
    ? html`<a class="chat-photo" href=${href} target="_blank" rel="noopener" aria-label=${`Open photo ${file.name}`} onClick=${stop}><img src=${href} alt=${file.name} loading="lazy" /></a>`
    : html`<a class="chat-file" href=${href} target="_blank" rel="noopener" onClick=${stop}><${Icon} name="file-text" size=${22} /><span><b>${file.name}</b><small>${sizeLabel(file.size)}</small></span></a>`;
}

// me: 'family' | 'nurse'. api: { read(), send(text), file({name,data}), edit(id,text), remove(id), pin(id,on), fileUrl(path) }.
function ChatView({ title, person, phone, me, api }) {
  const [msgs, setMsgs] = useState(null);
  const [pinned, setPinned] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [menu, setMenu] = useState(null); // { m, confirm }
  const [editing, setEditing] = useState(null); // the message being edited
  const [pick, setPick] = useState(null); // { file, url }: chosen, not sent yet
  const fileInput = useRef(null);
  const box = useRef(null);

  const load = () => api.read().then((r) => { setMsgs(r.messages); setPinned(r.pinned ?? null); setErr(''); },
    (e) => setErr(e.status === 404 ? e.message : 'Could not reach Cradlewell. Trying again…'));
  useEffect(() => {
    let alive = true;
    const tick = () => alive && load();
    tick();
    const t = setInterval(tick, 4000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  useEffect(() => { window.scrollTo(0, document.documentElement.scrollHeight); }, [msgs?.length]);
  useEffect(() => () => pick && URL.revokeObjectURL(pick.url), [pick]);

  const run = async (fn, fail) => {
    setBusy(true);
    try { await fn(); } catch (x) { setErr(x.status ? x.message : fail); }
    setBusy(false);
  };

  const submit = (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    run(async () => {
      if (editing) {
        const { message } = await api.edit(editing.id, t);
        setMsgs((l) => (l ?? []).map((x) => (x.id === message.id ? message : x)));
        setEditing(null);
      } else {
        const { message } = await api.send(t);
        setMsgs((l) => ((l ?? []).some((x) => x.id === message.id) ? l : [...(l ?? []), message]));
      }
      setText('');
    }, editing ? 'Not saved. Check the internet connection.' : 'Not sent. Check the internet connection.');
  };

  const choose = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE) { setErr('Files can be up to 10 MB.'); return; }
    setErr('');
    setPick({ file, url: URL.createObjectURL(file) });
  };
  const sendFile = () => run(async () => {
    const { message } = await api.file({ name: pick.file.name, data: await toBase64(pick.file) });
    setMsgs((l) => [...(l ?? []), message]);
    setPick(null);
  }, 'File not sent. Check the internet connection.');

  const startEdit = (m) => { setMenu(null); setPick(null); setEditing(m); setText(m.text); setTimeout(() => box.current?.focus(), 0); };
  const cancelEdit = () => { setEditing(null); setText(''); };
  const remove = (m) => run(async () => {
    setMenu(null);
    await api.remove(m.id);
    if (editing?.id === m.id) cancelEdit();
    await load();
  }, 'Not deleted. Check the internet connection.');
  const togglePin = (m) => run(async () => { setMenu(null); await api.pin(m.id, !m.pinned); await load(); }, 'Not changed. Check the internet connection.');

  const tel = telLink(phone);
  const toPinned = () => document.getElementById(`msg-${pinned.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const mine = (m) => m.from === me;
  const open = (m) => setMenu({ m });
  let day = '';
  return html`<div class="chat-page">
    <${TopBar} title=${html`<span class="chat-who"><${Avatar} person=${person} name=${title} size=${36} /><span>${title}</span></span>`} right=${tel && html`<a class="icon-btn" href=${tel} aria-label=${`Call ${title}`}><${Icon} name="phone" size=${20} /></a>`} />
    ${pinned && html`<button type="button" class="chat-pin" onClick=${toPinned}>
      <${Icon} name="pin" size=${18} /><span><small>Pinned message</small><b>${preview(pinned)}</b></span></button>`}
    <div class="chat-list" aria-live="polite">
      ${msgs === null && html`<p class="small muted chat-empty">Loading…</p>`}
      ${msgs?.length === 0 && html`<p class="small muted chat-empty">No messages yet. Say hello. Messages are deleted after 2 days.</p>`}
      ${(msgs ?? []).map((m) => {
        const d = dayOf(m.atMs); const head = d !== day; day = d;
        const cls = `chat-msg ${mine(m) ? 'mine' : 'theirs'}${m.deleted ? ' deleted' : ''}${editing?.id === m.id ? ' editing' : ''}`;
        return html`${head && html`<p class="chat-day tiny muted">${fmtDate(d)}</p>`}
          ${m.deleted
            ? html`<div class=${cls} key=${m.id} id=${`msg-${m.id}`}><span><${Icon} name="circle-x" size=${14} /> ${mine(m) ? 'You deleted this message' : 'This message was deleted'}</span><time class="tiny">${hhmm(m.atMs)}</time></div>`
            : html`<div class=${cls} key=${m.id} id=${`msg-${m.id}`} role="button" tabindex="0" aria-haspopup="dialog" aria-label=${`Message options: ${preview(m)}`}
                onClick=${() => open(m)} onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(m); } }}>
              ${m.file ? html`<${FileLink} file=${m.file} fileUrl=${api.fileUrl} />` : html`<span>${m.text}</span>`}
              <span class="chat-meta"><time class="tiny">${m.pinned && html`<${Icon} name="pin" size=${12} label="Pinned" /> `}${m.edited ? 'Edited · ' : ''}${hhmm(m.atMs)}</time>${mine(m) && html`<${Ticks} status=${m.status} />`}</span>
            </div>`}`;
      })}
    </div>
    ${err && html`<div class="alert warn small chat-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${err}</span></div>`}
    ${pick ? html`<div class="chat-input chat-pick">
        <div class="chat-pick-file">
          ${isImage(pick.file.type) ? html`<img src=${pick.url} alt="" />` : html`<span class="chat-pick-icon"><${Icon} name="file-text" size=${24} /></span>`}
          <span><b>${pick.file.name}</b><small>${sizeLabel(pick.file.size)}</small></span>
        </div>
        <div class="chat-pick-actions">
          <button type="button" class="btn" disabled=${busy} onClick=${() => setPick(null)}><${Icon} name="trash-2" size=${18} />Delete</button>
          <button type="button" class="btn primary" disabled=${busy} onClick=${sendFile}><${Icon} name="send" size=${18} />${busy ? 'Sending…' : 'Send'}</button>
        </div>
      </div>`
    : html`<div class="chat-input">
      ${editing && html`<div class="chat-editing"><${Icon} name="pencil" size=${16} /><span><small>Editing message</small><b>${editing.text}</b></span>
        <button type="button" class="icon-btn" aria-label="Cancel editing" onClick=${cancelEdit}><${Icon} name="x" size=${18} /></button></div>`}
      <form class="chat-row" onSubmit=${submit}>
        ${!editing && html`<button type="button" class="icon-btn chat-attach" aria-label="Attach a photo or file" disabled=${busy} onClick=${() => fileInput.current?.click()}><${Icon} name="paperclip" size=${22} /></button>`}
        <input ref=${fileInput} type="file" accept=${ACCEPT} hidden onChange=${choose} />
        <textarea ref=${box} class="input" rows="1" maxlength="1000" placeholder="Message" aria-label="Message" value=${text}
          onInput=${(e) => setText(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); if (e.key === 'Escape' && editing) cancelEdit(); }}></textarea>
        <button class="btn primary chat-send" disabled=${busy || !text.trim() || (editing && text.trim() === editing.text)} aria-label=${editing ? 'Save' : 'Send'}><${Icon} name=${editing ? 'check' : 'send'} size=${20} /></button>
      </form>
    </div>`}
    ${menu && html`<div class="chat-sheet-back" onClick=${() => setMenu(null)}>
      <div class="chat-sheet" role="dialog" aria-modal="true" aria-label="Message options" onClick=${(e) => e.stopPropagation()}>
        <p class="chat-sheet-preview small muted">${preview(menu.m)}</p>
        ${menu.confirm ? html`
          <p class="strong">Delete this message?</p>
          <p class="small muted">${title} will see "This message was deleted".</p>
          <button type="button" class="chat-sheet-row danger" disabled=${busy} onClick=${() => remove(menu.m)}><${Icon} name="trash-2" size=${20} />Delete</button>
          <button type="button" class="chat-sheet-row" onClick=${() => setMenu(null)}><${Icon} name="x" size=${20} />Cancel</button>`
        : html`
          ${mine(menu.m) && !menu.m.file && html`<button type="button" class="chat-sheet-row" onClick=${() => startEdit(menu.m)}><${Icon} name="pencil" size=${20} />Edit</button>`}
          <button type="button" class="chat-sheet-row" disabled=${busy} onClick=${() => togglePin(menu.m)}><${Icon} name=${menu.m.pinned ? 'pin-off' : 'pin'} size=${20} />${menu.m.pinned ? 'Unpin' : 'Pin'}</button>
          ${mine(menu.m) && html`<button type="button" class="chat-sheet-row danger" onClick=${() => setMenu({ m: menu.m, confirm: true })}><${Icon} name="trash-2" size=${20} />Delete</button>`}
          <button type="button" class="chat-sheet-row" onClick=${() => setMenu(null)}><${Icon} name="x" size=${20} />Cancel</button>`}
      </div>
    </div>`}
  </div>`;
}

// The ticks on the family's own messages: one tick sent (the nurse is offline), two ticks delivered (her app is online),
// two green ticks seen (she opened the chat).
const TICKS = { sent: ['check', 'Sent'], delivered: ['check-check', 'Delivered'], read: ['check-check', 'Seen'] };
function Ticks({ status = 'sent' }) {
  const [name, label] = TICKS[status] ?? TICKS.sent;
  return html`<span class=${`chat-tick ${status}`}><${Icon} name=${name} size=${15} stroke=${2.25} label=${label} /></span>`;
}

export function FamilyChat({ nurseId }) {
  const { db, apiBase } = useStore();
  const [phone, setPhone] = useState('');
  const nurse = getPerson(nurseId);
  const name = nurse?.name ?? (nurse?.kind === 'expert' ? 'Your expert' : 'Your nurse');
  const q = { customer: db.customer.id, nurse: nurseId };
  useEffect(() => { if (apiBase != null) chatContact(apiBase, q).then((c) => setPhone(c.phone), () => {}); }, [nurseId]);
  if (apiBase == null) return html`<div><${TopBar} title=${name} /><div class="page"><${Empty} title="Chat works when the app is connected to Cradlewell." /></div></div>`;
  const api = {
    read: () => chatRead(apiBase, { ...q, after: 0 }),
    send: (text) => chatSend(apiBase, { ...q, text }),
    file: (f) => chatFile(apiBase, { ...q, ...f }),
    edit: (id, text) => chatEdit(apiBase, { ...q, id, text }),
    remove: (id) => chatDelete(apiBase, { ...q, id }),
    pin: (id, pin) => chatPin(apiBase, { ...q, id, pin }),
    fileUrl: (path) => `${apiBase}${path}`,
  };
  return html`<${ChatView} title=${name} person=${nurse} phone=${phone} me="family" api=${api} />`;
}
