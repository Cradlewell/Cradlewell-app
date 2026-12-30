// An expert's online booking link: Cal.com (cal.com/name/event) or Hashboard (cal.hashboard.in/name/event).
// null: neither, so the expert is booked from the Cradlewell calendar.
export function calLink(url) {
  const s = String(url ?? '').trim();
  let m = /^https:\/\/(?:app\.)?cal\.com\/([^/?#\s]+)\/([^/?#\s]+)/i.exec(s);
  if (m) return { kind: 'cal', name: 'Cal.com', username: m[1], slug: m[2] };
  m = /^https:\/\/cal\.hashboard\.in\/([^/?#\s]+)\/([^/?#\s]+)/i.exec(s);
  return m ? { kind: 'hb', name: 'Hashboard', username: m[1], slug: m[2] } : null;
}

// A booking made on Hashboard: its ID is kept as 'hb:<Hashboard ID>', so it is never sent to Cal.com.
export const isHashboardUid = (uid) => typeof uid === 'string' && uid.startsWith('hb:');
