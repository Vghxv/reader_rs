// What the viewer remembers in the browser (chrome.storage.local), apart from the notes:
// preferences shared by all PDFs, and where you were reading in each PDF.
import { STORAGE } from './shared.js';
import { DEFAULT_COLOR } from './tags.js';
import { WPM_DEFAULT } from './rsvp_text.js';
import { defaultState, migrate, DEFAULT_HEIGHT } from './dock_model.js';

export const DEFAULT_PREFS = {
  notesHidden: false,
  color: DEFAULT_COLOR, // for new highlights
  docks: defaultState(), // which panel is in which dock, and which are open (dock_model.js)
  panelWidths: {}, // px per panel when in the left or right dock
  bottomHeight: DEFAULT_HEIGHT, // px of the bottom dock
  rsvpWpm: WPM_DEFAULT, // speed reading, words per minute
};

export async function loadPrefs() {
  const { [STORAGE.prefs]: saved } = await chrome.storage.local.get(STORAGE.prefs);
  return { ...DEFAULT_PREFS, ...migrate(saved) };
}

export function savePrefs(prefs) {
  chrome.storage.local.set({ [STORAGE.prefs]: prefs });
}

const POSITION_DELAY = 400; // ms of no scrolling/zooming before the position is written

/** The page, spot on it and zoom you were at in one PDF. */
export class ReadingPosition {
  #timer = 0;

  constructor(pdfView, fileUrl) {
    this.pdf = pdfView;
    this.key = STORAGE.position(fileUrl);
  }

  async restore() {
    const pos = (await chrome.storage.local.get(this.key))[this.key];
    if (!pos) return;
    this.pdf.setZoom(pos.zoom);
    this.pdf.scrollToPos(pos.page, pos.y, 0);
  }

  /** Call on every scroll or zoom; writes once things settle. */
  save() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const [page, y] = this.pdf.visibleTopPos(0);
      chrome.storage.local.set({ [this.key]: { page, y, zoom: this.pdf.zoom } });
    }, POSITION_DELAY);
  }
}
