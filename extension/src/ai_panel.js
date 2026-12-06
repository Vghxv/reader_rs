// Google AI panel: shows google.com's AI Mode answer for a question, inside the viewer.
//
// Google forbids being shown inside other pages (X-Frame-Options). For this tab only, a session
// rule drops that header from google.com frames this viewer opens (and from pages Google itself
// navigates to inside that frame). Nothing changes for any other tab or site.
// This is the only part of the app that goes online.
import { collapseWs } from './util.js';

const MODES = {
  ai: (q) => `https://www.google.com/search?udm=50&q=${encodeURIComponent(q)}`,
  web: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
};

let tabId = null;

async function allowFraming() {
  if (tabId !== null) return true;
  const tab = await chrome.tabs.getCurrent();
  if (!tab?.id || tab.id < 0) return false;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [tab.id],
    addRules: [
      {
        id: tab.id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }],
        },
        condition: {
          tabIds: [tab.id],
          resourceTypes: ['sub_frame'],
          requestDomains: ['google.com'],
          initiatorDomains: [chrome.runtime.id, 'google.com'],
        },
      },
    ],
  });
  tabId = tab.id;
  addEventListener('pagehide', () => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] }));
  return true;
}

export class AiPanel {
  mode = 'ai';
  url = null;

  constructor(panel, { onShow }) {
    this.panel = panel;
    this.onShow = onShow;
    this.form = panel.querySelector('#aiForm');
    this.input = panel.querySelector('#aiQuery');
    this.frame = panel.querySelector('#aiFrame');
    this.empty = panel.querySelector('#aiEmpty');
    this.openBtn = panel.querySelector('#aiOpen');
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.ask(this.input.value);
    });
    // Esc in an empty box gives the keyboard back to the viewer's shortcuts. (In a box with
    // text, the search field's own Esc clears it first.)
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.input.value === '') {
        e.preventDefault();
        this.input.blur();
      }
    });
    for (const b of panel.querySelectorAll('#aiMode button')) {
      b.addEventListener('click', () => {
        this.mode = b.dataset.mode;
        this.#paintMode();
        if (this.input.value.trim()) this.ask(this.input.value);
      });
    }
    this.openBtn.addEventListener('click', () => {
      const q = this.input.value.trim();
      if (q) chrome.tabs.create({ url: MODES[this.mode](q) });
    });
    this.#paintMode();
  }

  #paintMode() {
    for (const b of this.panel.querySelectorAll('#aiMode button')) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === this.mode));
    }
  }

  focus() {
    this.input.focus();
    this.input.select();
  }

  async ask(text) {
    const q = collapseWs(text ?? '');
    this.onShow?.();
    this.input.value = q;
    if (!q) return this.focus();
    this.url = MODES[this.mode](q);
    this.openBtn.disabled = false;
    let ok = false;
    try {
      ok = await allowFraming();
    } catch (e) {
      console.warn('framing rule', e);
    }
    if (!ok) {
      // Can't show Google inside this page (e.g. not in a normal tab): use a new tab instead.
      chrome.tabs.create({ url: this.url });
      return;
    }
    this.empty.hidden = true;
    this.frame.hidden = false;
    this.frame.src = this.url;
  }
}
