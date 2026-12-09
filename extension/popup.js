// Toolbar popup: the on/off switch, "open a path", recent PDFs, and setup checks.
import { HOST_NAME } from './src/host.js';
import {
  isPdfPath,
  recentFiles,
  setTakeover,
  takeoverEnabled,
  toFileUrl,
  viewerBase,
  viewerUrl,
} from './src/shared.js';

const $ = (id) => document.getElementById(id);
const RECENT_SHOWN = 10;

/** Opens `url` in a new tab and closes the popup. */
function openTab(url) {
  chrome.tabs.create({ url });
  window.close();
}

// ---------------------------------------------------------------- open a path
$('openForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = toFileUrl($('path').value);
  if (!url || !isPdfPath(url)) {
    $('path').setCustomValidity('Enter the full path of a .pdf file, starting with /');
    $('path').reportValidity();
    return;
  }
  openTab(viewerUrl(url));
});
$('path').addEventListener('input', () => $('path').setCustomValidity(''));

// ---------------------------------------------------------------- on/off
// Whether local PDFs open in PDF Notes or in the browser's own viewer.
const sw = $('takeover');
const paintTakeover = (on) =>
  ($('takeoverHint').textContent = on
    ? 'Local PDFs open here, with your notes.'
    : "Off: PDFs open in the browser's own viewer. Recent files below still open with notes.");
sw.checked = await takeoverEnabled();
paintTakeover(sw.checked);
sw.addEventListener('change', async () => {
  const on = sw.checked;
  await setTakeover(on);
  paintTakeover(on);
  // Move the current tab over to the other viewer too.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  if (!on && tab.url.startsWith(viewerBase())) {
    const file = new URL(tab.url).searchParams.get('file');
    if (file) chrome.tabs.update(tab.id, { url: file });
  } else if (on && tab.url.startsWith('file:') && isPdfPath(new URL(tab.url).pathname)) {
    chrome.tabs.update(tab.id, { url: viewerUrl(tab.url.split('#')[0]) });
  }
});

// ---------------------------------------------------------------- recent
const recent = await recentFiles();
const list = $('recent');
if (!recent.length) list.innerHTML = '<li class="none">PDFs you open will appear here.</li>';
for (const r of recent.slice(0, RECENT_SHOWN)) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = viewerUrl(r.url);
  a.textContent = r.name;
  a.title = decodeURIComponent(new URL(r.url).pathname);
  const small = document.createElement('small');
  small.textContent = `  ${new Date(r.at).toLocaleDateString()}`;
  a.append(small);
  a.addEventListener('click', (e) => {
    e.preventDefault();
    openTab(a.href);
  });
  li.append(a);
  list.append(li);
}

// ---------------------------------------------------------------- setup checks
const files = await chrome.extension.isAllowedFileSchemeAccess();
$('chkFiles').className = files ? 'ok' : 'bad';
$('chkFiles').innerHTML = files
  ? 'Local PDFs open in PDF Notes'
  : 'Turn on <b>Allow access to file URLs</b> in this extension’s Details page (brave://extensions)';

chrome.runtime.sendNativeMessage(HOST_NAME, { id: 1, cmd: 'hello' }, (r) => {
  const el = $('chkHost');
  if (chrome.runtime.lastError || !r?.ok) {
    el.className = 'bad';
    el.innerHTML = 'Notes helper not found. Run <code>reader_rs install</code>, then restart Brave.';
  } else {
    el.className = 'ok';
    el.textContent = `Notes helper ${r.version} is installed`;
  }
});
