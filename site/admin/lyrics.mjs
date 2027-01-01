// Lyrics helpers shared by the admin page and the build.
export const lyricKey = (title) => String(title || '').trim().replace(/\s+/g, ' ').toLowerCase();
export const tidy = (text) => String(text || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
