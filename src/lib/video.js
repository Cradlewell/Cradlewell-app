// A nurse's intro video link (set in the dashboard) -> how the app plays it inside the app, never in YouTube or a browser.
// YouTube (watch, youtu.be, Shorts), Vimeo, Google Drive (a file shared with "Anyone with the link"), or a link straight
// to a video file (.mp4, .webm, .mov, .m4v). Used by the dashboard and the server to check the link, and by the app.
// Answers { kind: 'frame' | 'file', src, thumb?, tall?, drive? } (tall: a Shorts video, upright; drive: a Google Drive
// file, which the app plays through the server) or null when it cannot be played.
export function videoEmbed(url) {
  let u;
  try { u = new URL(String(url ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname;
  if (['youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
    const id = host === 'youtu.be' ? path.split('/')[1] : u.searchParams.get('v') || (path.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) ?? [])[1];
    if (!/^[\w-]{11}$/.test(id ?? '')) return null;
    return { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, tall: path.startsWith('/shorts/') };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = (path.match(/(?:^|\/)(\d{5,})(?:\/|$)/) ?? [])[1];
    return id ? { kind: 'frame', src: `https://player.vimeo.com/video/${id}?autoplay=1&playsinline=1` } : null;
  }
  if (host === 'drive.google.com') {
    const id = (path.match(/^\/file\/d\/([\w-]{10,})/) ?? [])[1] || u.searchParams.get('id');
    // Played as a video file in our own player (no Drive buttons over the video, which can hide a logo in the corner),
    // through our server: Drive refuses a website's video player, so the app asks /api/app/video/:id, which fetches src.
    return /^[\w-]{10,}$/.test(id ?? '') ? { kind: 'file', src: `https://drive.usercontent.google.com/download?id=${id}&export=download`,
      drive: true } : null;
  }
  return /\.(mp4|webm|mov|m4v)$/i.test(path) ? { kind: 'file', src: u.href } : null;
}
