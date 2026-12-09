// What the service worker, the toolbar popup and the viewer page agree on: the viewer's URL,
// which files count as PDFs, and the keys they share in chrome.storage.local.

export const STORAGE = {
  /** Open local PDFs in the viewer (true) or the browser's own viewer (false). */
  takeover: 'takeover',
  /** Recently opened PDFs, newest first: [{url, name, at}]. */
  recent: 'recent',
  /** Viewer preferences (see DEFAULT_PREFS in session.js). */
  prefs: 'prefs',
  /** Where you were reading in a PDF: {page, y, zoom}. */
  position: (fileUrl) => `pos:${fileUrl}`,
  /** Notes that couldn't be saved yet: {doc, base_mtime, at}. */
  buffer: (fileUrl) => `buffer:${fileUrl}`,
};

const RECENT_MAX = 20;

/** The viewer page itself, without a file. */
export function viewerBase() {
  return chrome.runtime.getURL('viewer.html');
}

export function viewerUrl(fileUrl) {
  return `${viewerBase()}?file=${encodeURIComponent(fileUrl)}`;
}

export function isPdfPath(pathname) {
  return /\.pdf$/i.test(pathname);
}

/**
 * A path typed by hand (or a file:// URL) → file:// URL, or null if it isn't an absolute path.
 * Surrounding quotes, as a file manager's "Copy path" adds them, are dropped.
 */
export function toFileUrl(input) {
  const s = input.trim().replace(/^['"]|['"]$/g, '');
  if (s.startsWith('file://')) return s;
  if (!s.startsWith('/')) return null; // includes ~/…: the browser doesn't know $HOME
  return 'file://' + s.split('/').map(encodeURIComponent).join('/');
}

export async function takeoverEnabled() {
  const { [STORAGE.takeover]: on = true } = await chrome.storage.local.get(STORAGE.takeover);
  return on;
}

export function setTakeover(on) {
  return chrome.storage.local.set({ [STORAGE.takeover]: on });
}

export async function recentFiles() {
  const { [STORAGE.recent]: recent = [] } = await chrome.storage.local.get(STORAGE.recent);
  return recent;
}

/** Moves `url` to the top of the recent list. */
export async function rememberRecent(url, name) {
  const recent = await recentFiles();
  const next = [{ url, name, at: Date.now() }, ...recent.filter((r) => r.url !== url)].slice(0, RECENT_MAX);
  await chrome.storage.local.set({ [STORAGE.recent]: next });
}
