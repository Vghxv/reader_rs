// Viewer entry point: loads the PDF and its notes, wires the views, toolbar and keys.
import { Host } from './host.js';
import { Store } from './store.js';
import { PdfView } from './pdf_view.js';
import { Highlights, COLORS } from './highlights.js';
import { linking } from './linking.js';
import { firstAtOrAfter, compareKeys, sortKey } from './order.js';
import { MarginView } from './views/margin.js';
import { DocumentView } from './views/document.js';
import { showBanner, hideBanner, toast } from './ui.js';
import { filter } from './filter.js';
import { groupLabel } from './tags.js';
import { Sidebar } from './sidebar.js';
import { Outline } from './outline.js';
import { GroupsPanel } from './groups_panel.js';
import { AiPanel } from './ai_panel.js';

const $ = (id) => document.getElementById(id);
const STATUS_TEXT = {
  saved: 'Saved',
  unsaved: 'Unsaved',
  saving: 'Saving',
  offline: 'Not saved: helper unavailable',
  conflict: 'Not saved: file changed elsewhere',
};
const DEFAULT_PREFS = {
  view: 'margin',
  docWidth: 520,
  docMode: 'reading',
  notesHidden: false,
  color: 'yellow',
  side: { open: false, tab: 'bookmarks' },
  sideWidths: {},
};

const params = new URLSearchParams(location.search);
const fileUrl = params.get('file');

const host = new Host();
const store = new Store(host);
const pdfView = new PdfView($('viewerContainer'), $('viewer'));
const highlights = new Highlights(pdfView, store);
let prefs = { ...DEFAULT_PREFS };
let pageLabels = null;
let sidebar = null;
let outline = null;
let groupsPanel = null;
let ai = null;

const views = {
  margin: new MarginView({ pdfView, store, onKey: editorKeys }),
  document: new DocumentView({
    pdfView,
    store,
    onKey: editorKeys,
    onModeChange: (mode) => {
      prefs.docMode = mode;
      savePrefs();
    },
  }),
};
let view = null;

// ---------------------------------------------------------------- startup
main().catch((e) => {
  console.error(e);
  showBanner('fatal', `Couldn't open this PDF: ${e.message}`, [], 'error');
});

async function main() {
  prefs = { ...DEFAULT_PREFS, ...(await chrome.storage.local.get('prefs')).prefs };
  wireTheme();
  if (!fileUrl) {
    $('landing').hidden = false;
    $('main').hidden = true;
    return;
  }
  const name = decodeURIComponent(new URL(fileUrl).pathname.split('/').pop());
  document.title = name;
  $('docTitle').textContent = name;
  $('docTitle').title = decodeURIComponent(new URL(fileUrl).pathname);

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

  const data = await loadBytes(fileUrl, hostOk);
  await pdfView.open(data);
  pageLabels = await readPageLabels();
  paintPage(1);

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
  await restorePosition();
  views.document.setMode(prefs.docMode);
  applyView();
  wireUi();
  wireSidebar();
  remember(name);
}

async function loadBytes(url, hostOk) {
  try {
    return await xhrBytes(url);
  } catch (xhrErr) {
    if (!(await chrome.extension.isAllowedFileSchemeAccess())) {
      showBanner(
        'fileaccess',
        'Turn on "Allow access to file URLs" for PDF Notes in brave://extensions so local PDFs open directly.',
        [],
        'warn',
      );
    }
    if (!(await hostOk)) throw xhrErr;
    const r = await host.call('read_pdf', { pdf: url });
    return Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
  }
}

function xhrBytes(url) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.responseType = 'arraybuffer';
    x.onload = () =>
      x.response?.byteLength ? resolve(new Uint8Array(x.response)) : reject(new Error('empty response'));
    x.onerror = () => reject(new Error('could not read the file'));
    x.send();
  });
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
            const r = await host.call('adopt_notes', { pdf: fileUrl, from: o.path });
            store.init({ pdfUrl: fileUrl, pdfInfo: store.doc.pdf, loaded: r });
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
  savePrefs();
  applyView();
  if (linking.active) linking.setActive(linking.active, 'keys');
}

function toggleNotes() {
  prefs.notesHidden = !prefs.notesHidden;
  savePrefs();
  applyView();
}

function clampDocWidth(w) {
  const max = Math.max(300, $('main').clientWidth - (sidebar?.width ?? 0) - 360);
  return Math.min(max, Math.max(300, w));
}

function savePrefs() {
  chrome.storage.local.set({ prefs });
}

// ---------------------------------------------------------------- notes actions
function createFromSelection(edit) {
  const cap = highlights.captureSelection();
  if (!cap) return false;
  getSelection().removeAllRanges();
  hideSelBar();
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
function history(dir) {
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

function setColor(color) {
  prefs.color = color;
  savePrefs();
  paintColorDots();
}

/** Notes J/K move through: all of them, or only the picked group's. */
function navigableNotes() {
  return filter.group ? store.notes.filter((n) => filter.matches(n)) : store.notes;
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
  i = Math.max(0, Math.min(notes.length - 1, i));
  const n = notes[i];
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

// ---------------------------------------------------------------- UI wiring
function wireUi() {
  const paintStatus = (s) => {
    $('saveStatus').textContent = STATUS_TEXT[s] ?? '';
    $('saveStatus').dataset.status = s;
  };
  paintStatus(store.status);
  store.addEventListener('status', (e) => paintStatus(e.detail.status));
  store.addEventListener('conflict', () =>
    showBanner(
      'conflict',
      'These notes were changed in another tab or program. Autosave is paused so nothing gets overwritten.',
      [
        {
          label: 'Load the saved version',
          run: async () => {
            const r = await host.call('load_notes', { pdf: fileUrl });
            store.init({ pdfUrl: fileUrl, pdfInfo: store.doc.pdf, loaded: r });
          },
        },
        { label: 'Keep mine and overwrite', primary: true, run: () => store.forceSave() },
      ],
      'warn',
    ),
  );
  store.addEventListener('save-error', () => {
    if (!host.connected) showBanner('host', 'The notes helper stopped. Changes are kept in the browser and will be saved when it is back.', [], 'warn');
  });
  store.addEventListener('status', (e) => {
    if (e.detail.status === 'saved') hideBanner('host');
  });

  for (const b of $('viewToggle').querySelectorAll('button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('zoomIn').addEventListener('click', () => pdfView.zoomBy(1.15));
  $('zoomOut').addEventListener('click', () => pdfView.zoomBy(1 / 1.15));
  $('zoomLabel').addEventListener('click', () => pdfView.fit());
  pdfView.addEventListener('zoom', () => {
    $('zoomLabel').textContent = pdfView.zoom === 'fit' ? 'Fit' : `${Math.round(pdfView.scale * 100)}%`;
    savePosition();
  });
  pdfView.eventBus.on('pagechanging', (e) => paintPage(e.pageNumber));
  wirePageNav();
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
      pdfView.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    },
    { passive: false },
  );
  pdfView.container.addEventListener('scroll', savePosition, { passive: true });

  wireSelectionBar();
  wireSplitter();
  document.addEventListener('keydown', onKey);
  document.addEventListener('keydown', onRedoKey, true);
  addEventListener('resize', () => views.document.setWidth(clampDocWidth(prefs.docWidth)));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && store.flush());
  addEventListener('pagehide', () => store.flush());
}

function onKey(e) {
  const t = e.target;
  if (t.closest?.('textarea, input, [contenteditable="true"]')) return;
  const ctrl = e.ctrlKey || e.metaKey;

  if (ctrl && (e.key === '=' || e.key === '+')) return stop(e, pdfView.zoomBy(1.15));
  if (ctrl && e.key === '-') return stop(e, pdfView.zoomBy(1 / 1.15));
  if (ctrl && e.key === '0') return stop(e, pdfView.fit());
  if (ctrl && e.key.toLowerCase() === 'z') return stop(e, history(e.shiftKey ? 1 : -1));
  if (ctrl && e.key.toLowerCase() === 'y') return stop(e, history(1));
  if (ctrl && !e.shiftKey && (e.key === 'Home' || e.key === 'End') && view === views.document) {
    return stop(e, views.document.editEdge(e.key === 'Home' ? 'first' : 'last'));
  }
  if (ctrl || e.altKey) return;

  const k = e.key;
  if (k === 'Escape') {
    if (!$('help').hidden) return toggleHelp(false);
    if (!$('selBar').hidden) return hideSelBar();
    if (linking.active) return linking.setActive(null, 'keys');
    if (filter.group) return filter.clear();
    return;
  }
  if (k === '?') return stop(e, toggleHelp());
  if (k === 'n' || k === 'N') return createFromSelection(true) && e.preventDefault();
  if (k === 'h' || k === 'H') return createFromSelection(false) && e.preventDefault();
  if (k >= '1' && k <= '4') {
    const color = COLORS[Number(k) - 1];
    const sel = getSelection();
    if (sel && !sel.isCollapsed) setColor(color);
    else if (linking.active) store.update(linking.active, { color });
    else setColor(color);
    return;
  }
  if (k === 'a' || k === 'A') return stop(e, askAi(selectedText()));
  if (k === 'b' || k === 'B') return stop(e, sidebar.toggle('bookmarks'));
  if (k === 'g' || k === 'G') return stop(e, sidebar.toggle('groups'));
  if (k === 'p' || k === 'P') return stop(e, $('pageInput').focus());
  if (k === 't' || k === 'T') return toggleTheme();
  if (k === 'u' || k === 'U') return history(-1);
  if ((k === 'd' || k === 'D') && linking.active) return stop(e, deleteNote(linking.active));
  if (k === 'v' || k === 'V') return setView(prefs.view === 'margin' ? 'document' : 'margin');
  if (k === '\\') return toggleNotes();
  if (k === 'j' || k === 'J') return jump(1);
  if (k === 'k' || k === 'K') return jump(-1);
  if (k === 'Enter' && linking.active) return stop(e, linking.requestEdit(linking.active));
  if ((k === 'Delete' || k === 'Backspace') && linking.active) return stop(e, deleteNote(linking.active));
}

function stop(e) {
  e.preventDefault();
}

/** Ctrl+R is redo here (not reload): in a note it redoes typing, elsewhere a note change. */
function onRedoKey(e) {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'r') return;
  e.preventDefault();
  e.stopPropagation();
  if (e.target.closest?.('textarea, input')) document.execCommand('redo');
  else history(1);
}

// ---------------------------------------------------------------- selection bar
function wireSelectionBar() {
  const bar = $('selBar');
  bar.addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
  bar.querySelector('[data-act=note]').addEventListener('click', () => createFromSelection(true));
  bar.querySelector('[data-act=highlight]').addEventListener('click', () => createFromSelection(false));
  bar.querySelector('[data-act=ask]').addEventListener('click', () => {
    const text = selectedText();
    hideSelBar();
    askAi(text);
  });
  for (const dot of bar.querySelectorAll('[data-color]')) dot.addEventListener('click', () => setColor(dot.dataset.color));
  paintColorDots();

  const maybeShow = () =>
    setTimeout(() => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return hideSelBar();
      const range = sel.getRangeAt(0);
      if (!pdfView.viewerEl.contains(range.commonAncestorContainer)) return hideSelBar();
      const rects = [...range.getClientRects()].filter((r) => r.width > 1);
      const last = rects.at(-1);
      if (!last) return hideSelBar();
      bar.hidden = false;
      const w = bar.offsetWidth;
      const x = Math.min(innerWidth - w - 8, Math.max(8, last.right - w / 2));
      const below = last.bottom + 8 + bar.offsetHeight < innerHeight;
      bar.style.left = `${x}px`;
      bar.style.top = `${below ? last.bottom + 8 : last.top - bar.offsetHeight - 8}px`;
    }, 0);
  pdfView.viewerEl.addEventListener('mouseup', maybeShow);
  document.addEventListener('keyup', (e) => e.shiftKey && maybeShow());
  document.addEventListener('selectionchange', () => {
    if (getSelection()?.isCollapsed) hideSelBar();
  });
  pdfView.container.addEventListener('scroll', hideSelBar, { passive: true });
}

function hideSelBar() {
  $('selBar').hidden = true;
}

function paintColorDots() {
  const names = store.colorNames;
  for (const dot of $('selBar').querySelectorAll('[data-color]')) {
    const c = dot.dataset.color;
    dot.setAttribute('aria-pressed', String(c === prefs.color));
    const label = `${groupLabel({ kind: 'color', key: c }, names)} (${COLORS.indexOf(c) + 1})`;
    dot.title = label;
    dot.setAttribute('aria-label', label);
  }
}

// ---------------------------------------------------------------- splitter
function wireSplitter() {
  const sp = $('splitter');
  let dragging = false;
  sp.addEventListener('pointerdown', (e) => {
    dragging = true;
    sp.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  sp.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const right = $('main').getBoundingClientRect().right;
    prefs.docWidth = clampDocWidth(right - e.clientX);
    views.document.setWidth(prefs.docWidth);
  });
  sp.addEventListener('pointerup', () => {
    dragging = false;
    document.body.classList.remove('resizing');
    savePrefs();
  });
  sp.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    prefs.docWidth = clampDocWidth(prefs.docWidth + (e.key === 'ArrowLeft' ? 24 : -24));
    views.document.setWidth(prefs.docWidth);
    savePrefs();
  });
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

// ---------------------------------------------------------------- recent files, position
async function remember(name) {
  const { recent = [] } = await chrome.storage.local.get('recent');
  const next = [{ url: fileUrl, name, at: Date.now() }, ...recent.filter((r) => r.url !== fileUrl)].slice(0, 20);
  await chrome.storage.local.set({ recent: next });
}

let posTimer = 0;
function savePosition() {
  clearTimeout(posTimer);
  posTimer = setTimeout(() => {
    const [page, y] = pdfView.visibleTopPos(0);
    chrome.storage.local.set({ [`pos:${fileUrl}`]: { page, y, zoom: pdfView.zoom } });
  }, 400);
}

async function restorePosition() {
  const key = `pos:${fileUrl}`;
  const pos = (await chrome.storage.local.get(key))[key];
  if (!pos) return;
  pdfView.setZoom(pos.zoom);
  pdfView.scrollToPos(pos.page, pos.y, 0);
}

// ---------------------------------------------------------------- page box
async function readPageLabels() {
  try {
    const labels = await pdfView.doc.getPageLabels();
    if (labels?.some((l, i) => l !== String(i + 1))) return labels;
  } catch {}
  return null;
}

function paintPage(n) {
  const input = $('pageInput');
  const total = pdfView.pageCount;
  const label = pageLabels?.[n - 1];
  if (document.activeElement !== input) input.value = label || String(n);
  input.dataset.page = String(n);
  input.style.width = `${Math.max(2, String(label || total).length) + 1.5}ch`;
  $('pageTotal').textContent = label && label !== String(n) ? `(${n} of ${total})` : `of ${total}`;
}

/** Page number for what was typed: a page label ("iv", "A-3") or a plain number. */
function parsePage(text) {
  const t = text.trim();
  if (!t) return null;
  if (pageLabels) {
    const i = pageLabels.findIndex((l) => l.toLowerCase() === t.toLowerCase());
    if (i >= 0) return i + 1;
  }
  const n = Number(t);
  return Number.isInteger(n) ? Math.min(pdfView.pageCount, Math.max(1, n)) : null;
}

function wirePageNav() {
  const input = $('pageInput');
  const reset = () => paintPage(Number(input.dataset.page) || 1);
  $('pageNav').addEventListener('submit', (e) => {
    e.preventDefault();
    const n = parsePage(input.value);
    if (!n) {
      toast(`No page "${input.value.trim()}"`);
      input.select();
      return;
    }
    pdfView.scrollToPos(n, 0, 0);
    input.blur();
    paintPage(n);
  });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', reset);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      input.blur();
    }
  });
}

// ---------------------------------------------------------------- sidebar, groups, AI
let myTabId = null;

function wireSidebar() {
  sidebar = new Sidebar(prefs.sideWidths);
  outline = new Outline($('panel-bookmarks'), pdfView, () => sidebar.open && sidebar.tab === 'bookmarks');
  outline.load();
  groupsPanel = new GroupsPanel($('panel-groups'), store);
  groupsPanel.render();
  store.addEventListener('meta', paintColorDots);
  store.addEventListener('reset', paintColorDots);
  paintColorDots();
  ai = new AiPanel($('panel-ai'), { onShow: () => sidebar.show('ai') });
  sidebar.addEventListener('change', (e) => {
    prefs.side = { open: e.detail.open, tab: e.detail.tab };
    savePrefs();
    views.document.setWidth(clampDocWidth(prefs.docWidth));
    if (e.detail.open && e.detail.tab === 'bookmarks') outline.update();
  });
  sidebar.addEventListener('resize', (e) => {
    prefs.sideWidths = e.detail.widths;
    savePrefs();
  });
  // Google AI isn't reopened on load: it would go online without being asked.
  if (prefs.side.open && prefs.side.tab !== 'ai') sidebar.show(prefs.side.tab);
}

function selectedText() {
  const sel = getSelection();
  return sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
}

function askAi(text) {
  if (!ai) return;
  if (text) ai.ask(text);
  else {
    sidebar.show('ai');
    ai.focus();
  }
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

// ---------------------------------------------------------------- theme
function wireTheme() {
  const btn = $('themeBtn');
  const paint = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    btn.setAttribute('aria-pressed', String(dark));
    btn.title = dark ? 'Light pages (T)' : 'Dark pages (T)';
  };
  btn.addEventListener('click', toggleTheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (!localStorage.getItem('theme')) setTheme(e.matches ? 'dark' : 'light', false);
  });
  addEventListener('storage', (e) => e.key === 'theme' && e.newValue && setTheme(e.newValue, false));
  wireTheme.paint = paint;
  paint();
}

function setTheme(theme, remember = true) {
  document.documentElement.dataset.theme = theme;
  if (remember) localStorage.setItem('theme', theme);
  wireTheme.paint?.();
}

function toggleTheme() {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}
