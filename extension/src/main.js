// Viewer entry point: opens the PDF and its notes, then wires the views, toolbar, sidebar and
// keyboard together. The pieces themselves live in their own modules.
import { Host } from './host.js';
import { Store } from './store.js';
import { PdfView } from './pdf_view.js';
import { Highlights } from './highlights.js';
import { linking } from './linking.js';
import { firstAtOrAfter, compareKeys, sortKey } from './order.js';
import { MarginView } from './views/margin.js';
import { DocumentView } from './views/document.js';
import { showBanner, hideBanner, toast, wireSplitter } from './ui.js';
import { filter } from './filter.js';
import { COLORS, groupLabel } from './tags.js';
import { Sidebar } from './sidebar.js';
import { Outline } from './outline.js';
import { GroupsPanel } from './groups_panel.js';
import { AiPanel } from './ai_panel.js';
import { RsvpPlayer } from './rsvp.js';
import { initTheme, toggleTheme } from './theme.js';
import { PageNav } from './page_nav.js';
import { SelectionBar, selectedText } from './selection_bar.js';
import { installShortcuts, ZOOM_STEP } from './shortcuts.js';
import { DEFAULT_PREFS, loadPrefs, savePrefs, ReadingPosition } from './session.js';
import { loadPdfBytes } from './loader.js';
import { rememberRecent } from './shared.js';
import { clamp } from './util.js';

const $ = (id) => document.getElementById(id);
const STATUS_TEXT = {
  saved: 'Saved',
  unsaved: 'Unsaved',
  saving: 'Saving',
  offline: 'Not saved: helper unavailable',
  conflict: 'Not saved: file changed elsewhere',
};
const WHEEL_ZOOM_STEP = 1.1;
const MIN_DOC_WIDTH = 300;
const MIN_PDF_WIDTH = 360; // what the Document view pane always leaves for the PDF

const fileUrl = new URLSearchParams(location.search).get('file');

const host = new Host();
const store = new Store(host);
filter.useStore(store);
const pdfView = new PdfView($('viewerContainer'), $('viewer'));
const highlights = new Highlights(pdfView, store);
const pageNav = new PageNav(pdfView, { form: $('pageNav'), input: $('pageInput'), total: $('pageTotal') });
const position = new ReadingPosition(pdfView, fileUrl);
const views = {
  margin: new MarginView({ pdfView, store, onKey: editorKeys }),
  document: new DocumentView({ pdfView, store, onKey: editorKeys }),
};
let prefs = { ...DEFAULT_PREFS };
let view = null; // the mounted notes view, or null while notes are hidden
let selBar = null;
let sidebar = null;
let outline = null;
let ai = null;
let rsvp = null;
let myTabId = null;

// ---------------------------------------------------------------- startup
main().catch((e) => {
  console.error(e);
  showBanner('fatal', `Couldn't open this PDF: ${e.message}`, [], 'error');
});

async function main() {
  prefs = await loadPrefs();
  initTheme($('themeBtn'));
  if (!fileUrl) {
    $('landing').hidden = false;
    $('main').hidden = true;
    return;
  }
  const path = decodeURIComponent(new URL(fileUrl).pathname);
  const name = path.split('/').pop();
  document.title = name;
  $('docTitle').textContent = name;
  $('docTitle').title = path;

  const hostOk = host
    .call('hello')
    .then(() => true)
    .catch((e) => {
      showBanner(
        'host',
        `Notes can't be saved yet: the reader_rs helper isn't reachable (${e.message}). Run "reader_rs install" in a terminal, then reload this tab.`,
        [{ label: 'Reload', run: () => location.reload() }],
        'error',
      );
      return false;
    });

  await pdfView.open(await loadPdfBytes(fileUrl, host, hostOk));
  await pageNav.load();

  let loaded = null;
  if (await hostOk) {
    try {
      loaded = await host.call('load_notes', { pdf: fileUrl, fingerprint: pdfView.fingerprint });
    } catch (e) {
      showBanner('load', `Couldn't read the notes file: ${e.message}`, [], 'error');
    }
  }
  store.init({
    pdfUrl: fileUrl,
    pdfInfo: { file_name: name, fingerprint: pdfView.fingerprint, num_pages: pdfView.pageCount },
    loaded,
  });
  await checkLoaded(loaded);
  await position.restore();
  applyView();
  wireUi();
  wireSidebar();
  rememberRecent(fileUrl, name);
}

/** Replaces the notes in memory with what `load_notes` / `adopt_notes` returned. */
function reloadFrom(loaded) {
  store.init({ pdfUrl: fileUrl, pdfInfo: store.doc.pdf, loaded });
}

/** Banners for: renamed PDF (orphaned notes), changed PDF, unsaved leftovers. */
async function checkLoaded(loaded) {
  if (loaded && !loaded.notes && loaded.orphans?.length) {
    const o = loaded.orphans[0];
    showBanner(
      'orphan',
      `Found ${o.notes_count} notes saved for "${o.pdf_name}", which looks like this same PDF under an old name.`,
      [
        {
          label: 'Use those notes',
          primary: true,
          run: async () => {
            reloadFrom(await host.call('adopt_notes', { pdf: fileUrl, from: o.path }));
            toast(`Moved notes to ${store.doc.pdf.file_name}.notes.json`);
          },
        },
      ],
    );
  }
  const fp = loaded?.notes?.pdf?.fingerprint;
  if (fp && fp !== pdfView.fingerprint) {
    showBanner(
      'fingerprint',
      'This PDF has changed since these notes were written. Some highlights may be in the wrong place.',
      [],
      'warn',
    );
  }
  const buf = await store.takeBuffer();
  if (!buf) return;
  if ((buf.base_mtime ?? null) === (store.mtime ?? null)) {
    store.useDoc(buf.doc);
    toast('Restored changes that were not saved last time');
  } else {
    showBanner(
      'buffer',
      `You have changes from ${new Date(buf.at).toLocaleString()} that were never saved, and the notes file has changed since.`,
      [
        { label: 'Keep my unsaved version', primary: true, run: () => (store.useDoc(buf.doc), store.forceSave()) },
        { label: 'Discard them', run: () => store.dropBuffer() },
      ],
      'warn',
    );
  }
}

// ---------------------------------------------------------------- views
function applyView() {
  view?.unmount();
  view = null;
  document.body.dataset.notesHidden = String(prefs.notesHidden);
  for (const b of $('viewToggle').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.view === prefs.view));
  }
  if (prefs.notesHidden) {
    document.body.dataset.view = prefs.view;
    pdfView.setReservedRight(0);
    return;
  }
  view = views[prefs.view] ?? views.margin;
  view.mount(clampDocWidth(prefs.docWidth));
  highlights.updateMarker();
}

function setView(name) {
  if (prefs.view === name && !prefs.notesHidden) return;
  const active = document.activeElement;
  if (active?.tagName === 'TEXTAREA') active.blur();
  prefs.view = name;
  prefs.notesHidden = false;
  savePrefs(prefs);
  applyView();
  if (linking.active) linking.setActive(linking.active, 'keys');
}

function toggleNotes() {
  prefs.notesHidden = !prefs.notesHidden;
  savePrefs(prefs);
  applyView();
}

function clampDocWidth(w) {
  const max = Math.max(MIN_DOC_WIDTH, $('main').clientWidth - (sidebar?.width ?? 0) - MIN_PDF_WIDTH);
  return clamp(w, MIN_DOC_WIDTH, max);
}

function setDocWidth(w) {
  prefs.docWidth = clampDocWidth(w);
  views.document.setWidth(prefs.docWidth);
}

// ---------------------------------------------------------------- notes actions
/** Highlights the selected text (and opens a note on it if `edit`). False if nothing is selected. */
function createFromSelection(edit) {
  const cap = highlights.captureSelection();
  if (!cap) return false;
  getSelection().removeAllRanges();
  selBar.hide();
  if (prefs.notesHidden) toggleNotes();
  const note = store.add({ color: prefs.color, anchors: cap.anchors }, { edit });
  linking.setActive(note.id, 'keys');
  if (!edit) toast('Highlighted. Press Enter to add a note.');
  return true;
}

function deleteNote(id) {
  // Step to a neighbour first, so D can be pressed again to keep deleting.
  const visible = navigableNotes();
  const i = visible.findIndex((n) => n.id === id);
  const next = visible[i + 1] ?? visible[i - 1] ?? null;
  const note = store.remove(id);
  if (!note) return;
  if (linking.hovered === id) linking.setHovered(null, 'keys');
  if (linking.active === id) linking.setActive(next?.id ?? null, 'keys');
  toast('Note deleted. Press U to undo.');
}

/** Undo (dir -1) or redo (dir 1) the last change to the notes. */
function undoRedo(dir) {
  const r = dir < 0 ? store.undo() : store.redo();
  if (!r) return toast(dir < 0 ? 'Nothing to undo' : 'Nothing to redo');
  if (linking.active && !store.get(linking.active)) linking.setActive(null, 'keys');
  if (linking.hovered && !store.get(linking.hovered)) linking.setHovered(null, 'keys');
  const changed = r.ids.map((id) => store.get(id)).find(Boolean);
  if (changed) {
    linking.setActive(changed.id, 'keys');
    pdfView.scrollToNote(changed);
  }
  toast(`${dir < 0 ? 'Undone' : 'Redone'}: ${r.label}`);
}

/** Colour for new highlights. */
function setColor(color) {
  prefs.color = color;
  savePrefs(prefs);
  paintColorDots();
}

/** 1–4: colour of the selection to come, or recolour the active note. */
function pickColor(color) {
  const sel = getSelection();
  if (sel && !sel.isCollapsed) setColor(color);
  else if (linking.active) store.update(linking.active, { color });
  else setColor(color);
}

/** Notes J/K move through: all of them, or only the picked group's. */
function navigableNotes() {
  return store.notes.filter((n) => filter.matches(n) && !filter.hides(n));
}

function jump(dir) {
  const notes = navigableNotes();
  if (!notes.length) return;
  let i = notes.findIndex((n) => n.id === linking.active);
  if (i < 0) {
    const top = pdfView.visibleTopPos();
    i = firstAtOrAfter(notes, top);
    if (dir < 0) i -= 1;
    else if (i < notes.length && compareKeys(sortKey(notes[i]), top) < 0) i += 1;
  } else i += dir;
  const n = notes[clamp(i, 0, notes.length - 1)];
  linking.setActive(n.id, 'keys');
  pdfView.scrollToNote(n, { ifNeeded: false });
}

/** Keys pressed inside any note editor (after the view's own handling). */
function editorKeys(e, ed) {
  if (e.ctrlKey && e.shiftKey && e.key === 'Backspace') {
    e.preventDefault();
    ed.ta.blur();
    deleteNote(ed.id);
  }
}

// ---------------------------------------------------------------- speed reading
/** R: speed-read the selected text, or the page you're on when nothing is selected. */
function startRsvp() {
  const text = highlights.captureSelection()?.quote || selectedText();
  if (!text) return readPage(pdfView.currentPage, false);
  getSelection().removeAllRanges();
  selBar.hide();
  rsvp.open({ text, label: 'Selection' });
}

/** Speed-reads page n; `follow` also scrolls the PDF there (J/K while reading). */
async function readPage(n, follow) {
  if (n < 1) return toast('This is the first page');
  if (n > pdfView.pageCount) return toast('This is the last page');
  let text = '';
  try {
    text = await pdfView.pageText(n);
  } catch (e) {
    console.warn('cannot read page text', n, e);
  }
  if (!rsvp.open({ text, label: `Page ${n}`, page: n })) return toast(`No text on page ${n}`);
  if (follow) pdfView.scrollToPos(n, 0, 0);
}

/** Esc outside a note: close the topmost thing, one per press. */
function escape() {
  if (!$('help').hidden) return toggleHelp(false);
  if (selBar.shown) return selBar.hide();
  if (linking.active) return linking.setActive(null, 'keys');
  if (filter.group) return filter.clear();
}

// ---------------------------------------------------------------- UI wiring
function wireUi() {
  wireSaveStatus();

  for (const b of $('viewToggle').querySelectorAll('button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('zoomIn').addEventListener('click', () => pdfView.zoomBy(ZOOM_STEP));
  $('zoomOut').addEventListener('click', () => pdfView.zoomBy(1 / ZOOM_STEP));
  $('zoomLabel').addEventListener('click', () => pdfView.fit());
  pdfView.addEventListener('zoom', () => {
    $('zoomLabel').textContent = pdfView.zoom === 'fit' ? 'Fit' : `${Math.round(pdfView.scale * 100)}%`;
    position.save();
  });
  pageNav.wire();
  $('filterClear').addEventListener('click', () => filter.clear());
  filter.addEventListener('change', paintFilter);
  store.addEventListener('meta', paintFilter);
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'ask-google-ai' && m.tabId === myTabId) askAi(m.text);
  });
  chrome.tabs.getCurrent().then((t) => (myTabId = t?.id ?? null));
  $('exportBtn').addEventListener('click', exportMarkdown);
  $('helpBtn').addEventListener('click', () => toggleHelp());
  $('help').addEventListener('click', (e) => e.target === $('help') && toggleHelp(false));

  pdfView.container.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      pdfView.zoomBy(e.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP);
    },
    { passive: false },
  );
  pdfView.container.addEventListener('scroll', () => position.save(), { passive: true });

  selBar = new SelectionBar($('selBar'), pdfView, {
    note: () => createFromSelection(true),
    highlight: () => createFromSelection(false),
    ask: askAi,
    color: setColor,
    read: startRsvp,
  });
  paintColorDots();
  rsvp = new RsvpPlayer($('rsvp'), {
    wpm: prefs.rsvpWpm,
    onWpm: (wpm) => {
      prefs.rsvpWpm = wpm;
      savePrefs(prefs);
    },
    onPage: (n) => readPage(n, true),
  });
  wireSplitter($('splitter'), {
    drag: (x) => setDocWidth($('main').getBoundingClientRect().right - x),
    step: (px) => setDocWidth(prefs.docWidth - px), // the pane is right of the splitter
    done: () => savePrefs(prefs),
  });
  installShortcuts({
    zoomBy: (f) => pdfView.zoomBy(f),
    fit: () => pdfView.fit(),
    history: undoRedo,
    editEdge: (which) => view === views.document && (views.document.editEdge(which), true),
    escape,
    toggleHelp: () => toggleHelp(),
    note: () => createFromSelection(true),
    highlight: () => createFromSelection(false),
    color: (i) => pickColor(COLORS[i]),
    ask: () => askAi(selectedText()),
    toggleSidebar: (tab) => sidebar.toggle(tab),
    focusPage: () => pageNav.focus(),
    toggleTheme,
    deleteActive: () => !!linking.active && (deleteNote(linking.active), true),
    toggleView: () => setView(prefs.view === 'margin' ? 'document' : 'margin'),
    toggleNotes,
    jump,
    editActive: () => !!linking.active && (linking.requestEdit(linking.active), true),
    rsvp: startRsvp,
  });
  addEventListener('resize', () => views.document.setWidth(clampDocWidth(prefs.docWidth)));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && store.flush());
  addEventListener('pagehide', () => store.flush());
}

function wireSaveStatus() {
  const paintStatus = (s) => {
    $('saveStatus').textContent = STATUS_TEXT[s] ?? '';
    $('saveStatus').dataset.status = s;
  };
  paintStatus(store.status);
  store.addEventListener('status', (e) => {
    paintStatus(e.detail.status);
    if (e.detail.status === 'saved') hideBanner('host');
  });
  store.addEventListener('conflict', () =>
    showBanner(
      'conflict',
      'These notes were changed in another tab or program. Autosave is paused so nothing gets overwritten.',
      [
        { label: 'Load the saved version', run: async () => reloadFrom(await host.call('load_notes', { pdf: fileUrl })) },
        { label: 'Keep mine and overwrite', primary: true, run: () => store.forceSave() },
      ],
      'warn',
    ),
  );
  store.addEventListener('save-error', () => {
    if (!host.connected) showBanner('host', 'The notes helper stopped. Changes are kept in the browser and will be saved when it is back.', [], 'warn');
  });
}

function paintColorDots() {
  selBar?.paintColors(prefs.color, store.colorNames);
}

function paintFilter() {
  const g = filter.group;
  $('filterChip').hidden = !g;
  if (!g) return;
  $('filterName').textContent = groupLabel(g, store.colorNames);
  const dot = $('filterChip').querySelector('.dot');
  dot.className = g.kind === 'color' ? `dot c-${g.key}` : 'dot';
  dot.hidden = g.kind !== 'color';
}

// ---------------------------------------------------------------- export, help
async function exportMarkdown() {
  try {
    await store.flush();
    if (!store.notes.length) return toast('No notes to export yet');
    const r = await host.call('export_md', { pdf: fileUrl });
    await navigator.clipboard.writeText(r.markdown).catch(() => {});
    toast(`Copied as Markdown and saved ${r.path.split('/').pop()}`);
  } catch (e) {
    showBanner('export', `Couldn't export: ${e.message}`, [], 'error');
  }
}

function toggleHelp(force) {
  const h = $('help');
  h.hidden = force === undefined ? !h.hidden : !force;
}

// ---------------------------------------------------------------- sidebar, groups, AI
function wireSidebar() {
  sidebar = new Sidebar(prefs.sideWidths);
  outline = new Outline($('panel-bookmarks'), pdfView, () => sidebar.open && sidebar.tab === 'bookmarks');
  outline.load();
  new GroupsPanel($('panel-groups'), store).render();
  store.addEventListener('meta', paintColorDots);
  store.addEventListener('reset', paintColorDots);
  paintColorDots();
  ai = new AiPanel($('panel-ai'), { onShow: () => sidebar.show('ai') });
  sidebar.addEventListener('change', (e) => {
    prefs.side = { open: e.detail.open, tab: e.detail.tab };
    savePrefs(prefs);
    views.document.setWidth(clampDocWidth(prefs.docWidth));
    if (e.detail.open && e.detail.tab === 'bookmarks') outline.update();
  });
  sidebar.addEventListener('resize', (e) => {
    prefs.sideWidths = e.detail.widths;
    savePrefs(prefs);
  });
  // Google AI isn't reopened on load: it would go online without being asked.
  if (prefs.side.open && prefs.side.tab !== 'ai') sidebar.show(prefs.side.tab);
}

function askAi(text) {
  if (!ai) return;
  if (text) ai.ask(text);
  else {
    sidebar.show('ai');
    ai.focus();
  }
}
