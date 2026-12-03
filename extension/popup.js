const HOST = 'com.reader_rs.host';
const viewer = (fileUrl) => `${chrome.runtime.getURL('viewer.html')}?file=${encodeURIComponent(fileUrl)}`;
const $ = (id) => document.getElementById(id);

function toFileUrl(input) {
  let s = input.trim().replace(/^['"]|['"]$/g, '');
  if (s.startsWith('file://')) return s;
  if (s.startsWith('~/')) return null; // the browser doesn't know $HOME
  if (!s.startsWith('/')) return null;
  return 'file://' + s.split('/').map(encodeURIComponent).join('/');
}

$('openForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = toFileUrl($('path').value);
  if (!url || !/\.pdf$/i.test(url)) {
    $('path').setCustomValidity('Enter the full path of a .pdf file, starting with /');
    $('path').reportValidity();
    return;
  }
  chrome.tabs.create({ url: viewer(url) });
  window.close();
});
$('path').addEventListener('input', () => $('path').setCustomValidity(''));

// On/off: whether local PDFs open in PDF Notes or in the browser's own viewer.
const { takeover = true } = await chrome.storage.local.get('takeover');
const sw = $('takeover');
const paintTakeover = (on) =>
  ($('takeoverHint').textContent = on
    ? 'Local PDFs open here, with your notes.'
    : "Off: PDFs open in the browser's own viewer. Recent files below still open with notes.");
sw.checked = takeover;
paintTakeover(takeover);
sw.addEventListener('change', async () => {
  const on = sw.checked;
  await chrome.storage.local.set({ takeover: on });
  paintTakeover(on);
  // Move the current tab over to the other viewer too.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  const base = chrome.runtime.getURL('viewer.html');
  if (!on && tab.url.startsWith(base)) {
    const file = new URL(tab.url).searchParams.get('file');
    if (file) chrome.tabs.update(tab.id, { url: file });
  } else if (on && tab.url.startsWith('file:') && /\.pdf$/i.test(new URL(tab.url).pathname)) {
    chrome.tabs.update(tab.id, { url: viewer(tab.url.split('#')[0]) });
  }
});

const { recent = [] } = await chrome.storage.local.get('recent');
const list = $('recent');
if (!recent.length) list.innerHTML = '<li class="none">PDFs you open will appear here.</li>';
for (const r of recent.slice(0, 10)) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = viewer(r.url);
  a.textContent = r.name;
  a.title = decodeURIComponent(new URL(r.url).pathname);
  const small = document.createElement('small');
  small.textContent = `  ${new Date(r.at).toLocaleDateString()}`;
  a.append(small);
  a.addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: a.href });
    window.close();
  });
  li.append(a);
  list.append(li);
}

const files = await chrome.extension.isAllowedFileSchemeAccess();
$('chkFiles').className = files ? 'ok' : 'bad';
$('chkFiles').innerHTML = files
  ? 'Local PDFs open in PDF Notes'
  : 'Turn on <b>Allow access to file URLs</b> in this extension’s Details page (brave://extensions)';

chrome.runtime.sendNativeMessage(HOST, { id: 1, cmd: 'hello' }, (r) => {
  const el = $('chkHost');
  if (chrome.runtime.lastError || !r?.ok) {
    el.className = 'bad';
    el.innerHTML = 'Notes helper not found. Run <code>reader_rs install</code>, then restart Brave.';
  } else {
    el.className = 'ok';
    el.textContent = `Notes helper ${r.version} is installed`;
  }
});
