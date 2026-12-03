// Client for the Rust native messaging host (com.reader_rs.host).
// One long-lived port per viewer tab; requests carry ids; large responses arrive in chunks.

export const HOST_NAME = 'com.reader_rs.host';

export class HostError extends Error {
  constructor(message, code = 'internal') {
    super(message);
    this.code = code;
  }
}

export class Host extends EventTarget {
  #port = null;
  #nextId = 1;
  #pending = new Map(); // id → {resolve, reject}
  #chunks = new Map(); // id → string[]

  get connected() {
    return this.#port !== null;
  }

  #connect() {
    const port = chrome.runtime.connectNative(HOST_NAME);
    port.onMessage.addListener((msg) => this.#onMessage(msg));
    port.onDisconnect.addListener(() => {
      const why = chrome.runtime.lastError?.message || 'the notes helper stopped';
      this.#port = null;
      this.#chunks.clear();
      for (const { reject } of this.#pending.values()) reject(new HostError(why, 'disconnected'));
      this.#pending.clear();
      this.dispatchEvent(new CustomEvent('disconnect', { detail: why }));
    });
    this.#port = port;
  }

  #onMessage(msg) {
    if (msg.chunk !== undefined) {
      const parts = this.#chunks.get(msg.id) ?? [];
      parts[msg.chunk] = msg.data;
      this.#chunks.set(msg.id, parts);
      if (parts.filter((p) => p !== undefined).length < msg.of) return;
      this.#chunks.delete(msg.id);
      msg = JSON.parse(parts.join(''));
    }
    const waiter = this.#pending.get(msg.id);
    if (!waiter) return;
    this.#pending.delete(msg.id);
    if (msg.ok) waiter.resolve(msg);
    else waiter.reject(new HostError(msg.error || 'unknown error', msg.code));
  }

  /** Sends a command; reconnects if the helper was not running. */
  call(cmd, args = {}) {
    if (!this.#port) this.#connect();
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      try {
        this.#port.postMessage({ id, cmd, ...args });
      } catch (e) {
        this.#pending.delete(id);
        reject(new HostError(String(e?.message || e), 'disconnected'));
      }
    });
  }
}
