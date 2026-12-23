import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { videoEmbed } from '../src/lib/video.js';

describe('nurse intro video links', () => {
  it('YouTube links of every kind play in the app', () => {
    const id = 'dQw4w9WgXcQ';
    for (const url of [`https://www.youtube.com/watch?v=${id}&t=10s`, `https://youtu.be/${id}?si=abc`, `https://m.youtube.com/watch?v=${id}`, `https://www.youtube.com/embed/${id}`])
      expect(videoEmbed(url)?.src).toBe(`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`);
    expect(videoEmbed(`https://youtube.com/shorts/${id}`)?.tall).toBe(true);
    expect(videoEmbed(`https://youtu.be/${id}`).thumb).toBe(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
  });
  it('Vimeo, Google Drive and video files', () => {
    expect(videoEmbed('https://vimeo.com/76979871')?.src).toBe('https://player.vimeo.com/video/76979871?autoplay=1&playsinline=1');
    // Drive: played in our own player (through the server), never in Drive's player.
    expect(videoEmbed('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')).toEqual({ kind: 'file',
      src: 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download',
      drive: true });
    expect(videoEmbed('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp')?.kind).toBe('file');
    expect(videoEmbed('https://example.com/videos/intro.MP4')).toEqual({ kind: 'file', src: 'https://example.com/videos/intro.MP4' });
  });
  it('anything else is refused', () => {
    for (const url of ['', 'not a link', 'http://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'https://example.com/page', 'javascript:alert(1)', 'https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ'])
      expect(videoEmbed(url)).toBe(null);
  });
});
