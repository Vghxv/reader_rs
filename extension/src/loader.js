// Getting a local PDF's bytes: read the file:// URL directly, or, when the browser won't let the
// extension (no "Allow access to file URLs"), have the helper read it.
import { showBanner } from './ui.js';

/**
 * @param {string} url  file:// URL
 * @param {import('./host.js').Host} host
 * @param {Promise<boolean>} hostOk  whether the helper answered
 * @returns {Promise<Uint8Array>}
 */
export async function loadPdfBytes(url, host, hostOk) {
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

// fetch() can't read file:// URLs; XHR can, given file access.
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
