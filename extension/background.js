// Opens local PDFs (file://…/*.pdf) in the notes viewer instead of the built-in viewer, unless
// that's switched off in the toolbar popup. Needs "Allow access to file URLs" for this extension.
// Also adds "Ask Google AI" to the right-click menu inside the viewer.
const VIEWER = chrome.runtime.getURL('viewer.html');
const MENU_ID = 'ask-google-ai';

export function viewerUrl(fileUrl) {
  return `${VIEWER}?file=${encodeURIComponent(fileUrl)}`;
}

chrome.webNavigation.onBeforeNavigate.addListener(
  async (d) => {
    if (d.frameId !== 0) return;
    const url = new URL(d.url);
    if (!/\.pdf$/i.test(url.pathname)) return;
    const { takeover = true } = await chrome.storage.local.get('takeover');
    if (!takeover) return;
    url.hash = '';
    chrome.tabs.update(d.tabId, { url: viewerUrl(url.href) });
  },
  { url: [{ schemes: ['file'], pathSuffix: '.pdf' }, { schemes: ['file'], pathSuffix: '.PDF' }] },
);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Ask Google AI about “%s”',
      contexts: ['selection'],
      documentUrlPatterns: [`${VIEWER}*`],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  chrome.runtime.sendMessage({ type: 'ask-google-ai', tabId: tab.id, text: info.selectionText ?? '' }).catch(() => {});
});
