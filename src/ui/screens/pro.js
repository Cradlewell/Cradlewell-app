import { html, useState, useEffect, useRef, Icon, Verified, navigate, useRoute, useBackClose } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Pills, Empty } from '../components.js';
import { getPerson, getService, isEligible, getNursingPackage } from '../../lib/catalog.js';
import { SUPPORT } from '../../config.js';
import { nursingDatesError } from './nursing.js';
import { videoEmbed } from '../../lib/video.js';

// Starts (or continues) a consultation booking with this professional.
// Experts with a Cal.com link are booked in the same screens, on their real Cal.com calendar.
export function useStartConsult() {
  const { db, draft, setDraft } = useStore();
  return (pro, preset = {}) => {
    const stage = draft.stage ?? db.customer.careStage;
    const open = pro.services.filter((id) => { const s = getService(id); return s && !s.removed && s.active !== false; }); // removed services are not booked on their own
    const kept = draft.serviceId && open.includes(draft.serviceId) ? draft.serviceId : null;
    const serviceId = preset.serviceId ?? kept
      ?? open.find((id) => stage && isEligible(id, stage))
      ?? open[0] ?? pro.services[0];
    // serviceFixed: the family already chose this service (no Prenatal / Postnatal switch on the options screen).
    const serviceFixed = !!preset.serviceId || (!!kept && !!draft.serviceFixed);
    setDraft({ kind: 'consult', serviceId, serviceFixed, proId: pro.id, optionId: null, date: preset.date ?? null, time: preset.time ?? null, sessions: [] });
    navigate('/book/options');
  };
}

export function ProProfile({ id }) {
  const profileOnly = useRoute().endsWith('/visit'); // opened from an existing booking or visit: no View Packages / Book Session
  const person = getPerson(id);
  if (!person) return html`<div><${TopBar} title="" /><div class="page"><${Empty} title="Profile not found." /></div></div>`;
  if (person.removed) return html`<div><${TopBar} title="" /><div class="page"><${Empty} title=${`${person.name} is no longer with Cradlewell.`} body="Your past sessions stay in My Bookings. For help, contact the care team." /></div></div>`;
  return html`<div>
    <${TopBar} title="" />
    <div class="page">
      <div class="stack pro-head" style="align-items:center;text-align:center;gap:8px">
        <${Avatar} person=${person} size=${112} />
        <h1 class="page-title" style="font-size:22px">${person.name}${person.verified && html`<${Verified} size=${22} />`}</h1>
        <div class="muted">${person.designation}</div>
      </div>
      ${person.role === 'nurse' ? (profileOnly ? html`<${InfoSections} p=${person} />` : html`<${NurseSections} nurse=${person} />`) : (profileOnly ? html`<${InfoSections} p=${person} />` : html`<${ExpertSections} pro=${person} />`)}
    </div>
  </div>`;
}

// A nurse's or expert's profile in the middle of the current screen (Choose your nurse): photo, name, then the same
// sections as the profile page, and nothing to book. Closes with X, a tap outside it, Escape or the phone's Back.
export function ProfileSheet({ person, onClose }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, []);
  useBackClose(onClose);
  return html`<div class="chat-sheet-back profile-back" onClick=${onClose}>
    <div class="chat-sheet profile-sheet" role="dialog" aria-modal="true" aria-label=${`${person.name}'s profile`} onClick=${(e) => e.stopPropagation()}>
      <button class="icon-btn profile-sheet-x" aria-label="Close" onClick=${onClose} autofocus><${Icon} name="x" /></button>
      <div class="stack" style="align-items:center;text-align:center;gap:6px">
        <${Avatar} person=${person} size=${96} />
        <h2 class="page-title" style="font-size:20px;margin:0">${person.name}${person.verified && html`<${Verified} size=${20} />`}</h2>
      </div>
      <${InfoSections} p=${person} />
    </div>
  </div>`;
}

// How a profile's intro video plays here. Google Drive: through our server, in our own player (Drive does not let a
// website stream it, and its own player puts its buttons over the video). With no server (offline demo): not shown.
const playable = (p, apiBase) => {
  const v = videoEmbed(p.videoUrl);
  if (!v?.drive) return v;
  return apiBase == null ? null : { ...v, src: `${apiBase}/api/app/video/${encodeURIComponent(p.id)}` };
};

// The intro video set in the dashboard: a picture with a play button (nothing loads until the family taps it).
// Tapped, the video plays right here in the card (the viewer below).
function IntroVideo({ p }) {
  const { apiBase } = useStore();
  const v = playable(p, apiBase);
  const [open, setOpen] = useState(false);
  if (!v) return null;
  return html`<section class="card stack">
    <div class="row"><${Icon} name="video" /><span class="section-title">Meet ${p.name}</span></div>
    ${open ? html`<${VideoViewer} person=${p} onClose=${() => setOpen(false)} />`
    : html`<div class=${`video-box${v.tall ? ' tall' : ''}`}>
      <button class="video-poster" style=${v.thumb ? `background-image:url(${v.thumb})` : ''} aria-label=${`Play ${p.name}'s video`} onClick=${() => setOpen(true)}>
        ${v.kind === 'file' && !v.thumb && html`<video src=${`${v.src}#t=0.5`} preload="metadata" muted playsinline aria-hidden="true" tabindex="-1"></video>`}
        <span class="video-play">${SVG.play}</span></button>
    </div>`}
  </section>`;
}

const svg = (d, size = 28) => html`<svg viewBox="0 0 24 24" width=${size} height=${size} aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SVG = {
  play: html`<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>`,
  pause: html`<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor" /></svg>`,
  back: svg(html`<path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><text x="12" y="15.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>`),
  fwd: svg(html`<path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /><text x="12" y="15.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>`),
};
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// The nurse's intro video, small, where it was tapped: in the profile card, or (popup) in a pop-up over the list
// (Watch video). Our own buttons: play / pause, 10 seconds back and forward and a progress bar below the video, close
// above it (never over it: a logo in the video's corner stays visible). No full screen. The box takes the video's own
// shape, so no black bars. YouTube is driven through its player's message API (its own small buttons are hidden); a
// video file (and a Google Drive one) through <video>. Vimeo keeps its own buttons. If YouTube does not answer, its own
// buttons come back. Closes with X, Escape (pop-up) or the phone's Back.
export function VideoViewer({ person, onClose, popup = false }) {
  const { apiBase } = useStore();
  const v = playable(person, apiBase);
  const via = v?.kind === 'file' ? 'file' : v?.src.includes('youtube') ? 'yt' : 'other';
  const frame = useRef(null), media = useRef(null);
  const [st, setSt] = useState({ ready: via === 'file', playing: false, started: false, time: 0, dur: 0 });
  const now = useRef(st); now.current = st;
  const [plain, setPlain] = useState(false); // YouTube did not answer: its own buttons instead of ours
  const [ar, setAr] = useState(null); // the video's own shape (width / height) once known: its box fits it
  const [failed, setFailed] = useState(false); // the file would not play (e.g. a Drive file not shared, or too big)
  const ours = (via === 'file' && !failed) || (via === 'yt' && !plain);
  const cmd = (func, args = []) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), '*');

  useBackClose(onClose);
  useEffect(() => {
    if (!popup) return undefined; // in the card: Escape is the profile popup's
    const esc = (e) => { if (e.key !== 'Escape') return; e.stopImmediatePropagation(); onClose(); };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [popup]);

  // YouTube: say hello until the player answers, then follow its time and play state.
  useEffect(() => {
    if (via !== 'yt' || plain) return;
    let heard = false;
    const hello = setInterval(() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'), 300);
    const giveUp = setTimeout(() => { if (!heard) setPlain(true); }, 8000);
    const onMsg = (e) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      if (!heard) { heard = true; clearInterval(hello); clearTimeout(giveUp); cmd('addEventListener', ['onStateChange']); }
      const i = d?.info;
      if (d?.event === 'onStateChange') setSt((s) => ({ ...s, ready: true, playing: i === 1 || i === 3, started: s.started || i === 1 }));
      else if (i && typeof i === 'object') setSt((s) => ({ ...s, ready: true,
        ...(typeof i.currentTime === 'number' && { time: i.currentTime }), ...(i.duration > 0 && { dur: i.duration }),
        ...(typeof i.playerState === 'number' && { playing: i.playerState === 1 || i.playerState === 3, started: s.started || i.playerState === 1 }) }));
      else setSt((s) => ({ ...s, ready: true }));
    };
    addEventListener('message', onMsg);
    return () => { clearInterval(hello); clearTimeout(giveUp); removeEventListener('message', onMsg); };
  }, [plain]);

  if (!v) return null;
  const toggle = () => {
    if (via === 'file') { if (media.current.paused) media.current.play().catch(() => {}); else media.current.pause(); return; }
    cmd(st.playing ? 'pauseVideo' : 'playVideo'); setSt((s) => ({ ...s, playing: !s.playing }));
    // A phone that only lets a tap on the video itself start it: YouTube's own play button comes back.
    if (!st.started) setTimeout(() => { if (!now.current.started) setPlain(true); }, 2500);
  };
  const seek = (t) => {
    t = Math.max(0, st.dur ? Math.min(t, st.dur) : t);
    if (via === 'file') media.current.currentTime = t; else cmd('seekTo', [t, true]);
    setSt((s) => ({ ...s, time: t }));
  };
  const fromFile = (e) => { const m = e.currentTarget; if (m.videoWidth && m.videoHeight) setAr(m.videoWidth / m.videoHeight); setSt({ ready: true, playing: !m.paused && !m.ended, started: true, time: m.currentTime, dur: m.duration || 0 }); };
  const src = via === 'yt' ? `${v.src}&enablejsapi=1&iv_load_policy=3&fs=0${plain ? '' : '&controls=0'}` : v.src;

  // own: Vimeo, which draws its own play / settings buttons (it needs the room to show them).
  const player = html`<div class=${`vv mini${v.tall ? ' tall' : ''}${via === 'other' ? ' own' : ''}`} role="group" aria-label=${`${person.name}'s video`}>
    <div class="vv-in">
      <div class="vv-top">
        <span class="vv-title">Meet ${person.name}</span>
        <button class="vv-btn" aria-label="Close video" onClick=${onClose}><${Icon} name="x" size=${26} stroke=${2} /></button>
      </div>
      <div class="vv-stage" style=${ar && !failed ? `aspect-ratio:${ar}` : ''}>
        ${failed ? html`<p class="vv-fail">This video can't be played right now. Please try again later.</p>`
        : via === 'file'
          ? html`<video ref=${media} src=${v.src} poster=${v.thumb} playsinline autoplay preload="auto" onClick=${toggle} onError=${() => setFailed(true)}
              onPlay=${fromFile} onPause=${fromFile} onEnded=${fromFile} onTimeUpdate=${fromFile} onLoadedMetadata=${fromFile}></video>`
          : html`<iframe key=${plain} ref=${frame} src=${src} title=${`${person.name}'s video`} allow="autoplay; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>`}
      </div>
      <div class="vv-bar">
        ${ours && html`<div class="vv-time">
          <span>${mmss(st.time)}</span>
          <input type="range" class="vv-seek" min="0" max=${Math.floor(st.dur) || 1} step="1" value=${Math.floor(st.time)} disabled=${!st.dur}
            aria-label="Video position" aria-valuetext=${`${mmss(st.time)} of ${mmss(st.dur)}`} onInput=${(e) => seek(Number(e.currentTarget.value))} />
          <span>${mmss(st.dur)}</span>
        </div>`}
        ${ours && html`<div class="vv-keys">
          <button class="vv-btn" aria-label="Back 10 seconds" disabled=${!st.ready} onClick=${() => seek(st.time - 10)}>${SVG.back}</button>
          <button class="vv-btn vv-play" aria-label=${st.playing ? 'Pause' : 'Play'} disabled=${!st.ready} onClick=${toggle}>${st.playing ? SVG.pause : SVG.play}</button>
          <button class="vv-btn" aria-label="Forward 10 seconds" disabled=${!st.ready} onClick=${() => seek(st.time + 10)}>${SVG.fwd}</button>
        </div>`}
      </div>
    </div>
  </div>`;
  return popup ? html`<div class="vv-pop" onClick=${onClose}><div class="vv-pop-in" style=${ar ? `width:min(100%, 560px, calc(62vh * ${ar.toFixed(3)}))` : ''} onClick=${(e) => e.stopPropagation()}>${player}</div></div>` : player;
}

// The intro video (when set), About (when written), then one card: experience, qualifications, languages. Same for experts and nurses.
function InfoSections({ p }) {
  return html`<div class="info-grid">
    <${IntroVideo} p=${p} />
    ${p.about && html`<section class="card stack">
      <div class="section-title">About</div>
      <p>${p.about}</p>
    </section>`}
    <section class="card stack">
      <div class="row"><${Icon} name="award" /><span class="section-title">Experience</span></div>
      <${Pills} items=${[`${p.experience} years`]} />
      <div class="row" style="margin-top:4px"><${Icon} name="graduation-cap" /><span class="section-title">Qualifications</span></div>
      <${Pills} items=${[p.qualification, ...p.education.filter((e) => e !== p.qualification)]} />
      <div class="row" style="margin-top:4px"><${Icon} name="languages" /><span class="section-title">Languages</span></div>
      <${Pills} items=${p.languages} />
    </section></div>`;
}

function ExpertSections({ pro }) {
  const startConsult = useStartConsult();
  return html`
    <${InfoSections} p=${pro} />
    <div class="sticky-cta stack-sm">
      ${pro.role === 'coordinator'
        ? html`<a class="btn primary block" href=${SUPPORT.url}>Contact Care Team</a>
               <button class="btn secondary block" onClick=${() => startConsult(pro, { serviceId: 'free-consult' })}>Book free care consultation</button>`
        : html`<div class="btn-row">
            <button class="btn secondary" onClick=${() => startConsult(pro)}>View Packages</button>
            <button class="btn primary" onClick=${() => startConsult(pro)}>Book Session</button>
          </div>`}
    </div>`;
}

function NurseSections({ nurse }) {
  const { now, draft, setDraft, reserve, toast } = useStore();
  const n = draft.nursing;
  const pkg = n?.packageId && getNursingPackage(n.packageId);
  const hasDates = draft.kind === 'nursing' && pkg && !nursingDatesError(pkg, n, now);

  const viewPackages = () => { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', preferredNurseId: nurse.id }); navigate('/book/nurse-type'); };
  // Book Session: with a package and dates already chosen, reserve this nurse; otherwise choose them first.
  const book = () => {
    if (!hasDates) { viewPackages(); toast(`Choose a package and dates to book ${nurse.name}.`); return; }
    const out = reserve(nurse.id);
    if (out.error) toast(out.error);
    else navigate('/book/review');
  };

  return html`
    <${InfoSections} p=${nurse} />
    <div class="sticky-cta stack-sm">
      <div class="btn-row">
        <button class="btn secondary" onClick=${viewPackages}>View Packages</button>
        <button class="btn primary" onClick=${book}>Book Session</button>
      </div>
    </div>`;
}
