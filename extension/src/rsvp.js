// Speed reading (RSVP): words shown one at a time in the middle of a dimmed window, the eye
// resting on one marked letter of each. The text → timed words part is in rsvp_text.js.
import { tokenize, delays, pivotIndex, sentenceBounds, seekSentence, clampWpm, WPM_STEP } from './rsvp_text.js';
import { Listeners } from './util.js';

const LEAD_IN_MS = 600; // first word stays this much longer, so the eyes can settle
const RESUME_MS = 200; // extra time on the current word after unpausing or seeking
const WHEEL_NOTCH = 50; // wheel delta per speed step (touchpads add up small deltas)
// Viewer shortcuts with Ctrl that must not change the notes underneath while reading.
const BLOCKED_CTRL = new Set(['z', 'y', 'r', '=', '+', '-', '0', 'home', 'end']);
const PLAY_HINT = 'Space pause · ←→ sentence · ↑↓ speed · Esc close';

export class RsvpPlayer {
  #tokens = [];
  #delays = [];
  #left = []; // ms still to go from each word to the end
  #i = 0;
  #playing = false;
  #ended = false;
  #timer = 0;
  #wheel = 0;
  #source = null; // {label, page?}
  #returnFocus = null;
  #on = new Listeners();

  /**
   * @param {HTMLElement} el  the #rsvp dialog
   * @param {{wpm: number, onWpm: (wpm: number) => void, onPage: (page: number) => void}} opts
   *   onWpm: the speed changed (save it); onPage: J/K asked for another page's text
   */
  constructor(el, { wpm, onWpm, onPage }) {
    this.el = el;
    this.onWpm = onWpm;
    this.onPage = onPage;
    this.wpm = clampWpm(wpm);
    const q = (s) => el.querySelector(s);
    this.card = q('.rsvp-card');
    this.stage = q('.rsvp-stage');
    this.parts = { l: q('.rsvp-word .l'), p: q('.rsvp-word .p'), r: q('.rsvp-word .r') };
    this.context = q('.rsvp-context');
    this.bar = q('.rsvp-progress > div');
    this.label = q('.rsvp-label');
    this.left = q('.rsvp-left');
    this.hint = q('.rsvp-hint');
    this.playBtn = q('.rsvp-play');
    this.slider = q('.rsvp-speed input');
    this.speedOut = q('.rsvp-speed output');

    el.addEventListener('click', (e) => e.target === el && this.close());
    this.stage.addEventListener('click', () => this.toggle());
    this.playBtn.addEventListener('click', () => this.toggle());
    q('.rsvp-close').addEventListener('click', () => this.close());
    this.slider.addEventListener('input', () => this.setWpm(Number(this.slider.value)));
    this.card.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.#wheel += e.deltaY;
        if (Math.abs(this.#wheel) < WHEEL_NOTCH) return;
        this.setWpm(this.wpm + (this.#wheel < 0 ? WPM_STEP : -WPM_STEP));
        this.#wheel = 0;
      },
      { passive: false },
    );
    this.#paintSpeed();
  }

  get shown() {
    return !this.el.hidden;
  }

  /**
   * Starts reading `text`. False (and nothing shown) if it has no words.
   * @param {{text: string, label: string, page?: number}} src  page: read from a whole page (J/K go on)
   */
  open({ text, label, page }) {
    const tokens = tokenize(text);
    if (!tokens.length) return false;
    this.#tokens = tokens;
    this.#source = { label, page };
    this.#retime();
    if (!this.shown) {
      this.el.hidden = false;
      this.#returnFocus = document.activeElement;
      this.card.focus({ preventScroll: true });
      // On window, capturing: runs before every viewer shortcut (they listen on document).
      this.#on.on(window, 'keydown', (e) => this.#key(e), true);
      this.#on.on(window, 'blur', () => this.pause());
      this.#on.on(document, 'visibilitychange', () => document.hidden && this.pause());
    }
    this.restart();
    return true;
  }

  close() {
    if (!this.shown) return;
    clearTimeout(this.#timer);
    this.#playing = false;
    this.#on.clear();
    this.el.hidden = true;
    const f = this.#returnFocus;
    this.#returnFocus = null;
    if (f?.isConnected && f !== document.body) f.focus({ preventScroll: true });
  }

  restart() {
    this.#ended = false;
    this.#show(0);
    this.#play(LEAD_IN_MS);
  }

  toggle() {
    if (this.#ended) this.restart();
    else if (this.#playing) this.pause();
    else this.#play(RESUME_MS);
  }

  pause() {
    if (!this.#playing) return;
    clearTimeout(this.#timer);
    this.#playing = false;
    this.#paintState();
  }

  /** ← / →: to the start of this or the previous sentence, or the next one. */
  seekSentence(dir) {
    if (!this.#tokens.length) return;
    this.#ended = false;
    this.#show(seekSentence(this.#tokens, this.#i, dir));
    if (this.#playing) this.#play(RESUME_MS);
    else this.#paintState();
  }

  setWpm(v) {
    const wpm = clampWpm(v);
    if (wpm === this.wpm) return this.#paintSpeed();
    this.wpm = wpm;
    this.#retime();
    this.#paintSpeed();
    this.#paintLeft();
    this.onWpm?.(wpm);
  }

  // ------------------------------------------------------------ playback
  #retime() {
    this.#delays = delays(this.#tokens, this.wpm);
    this.#left = new Array(this.#delays.length);
    let acc = 0;
    for (let i = this.#delays.length - 1; i >= 0; i--) this.#left[i] = acc += this.#delays[i];
  }

  /** Plays on from the current word, which stays up for its own time plus `extra` ms. */
  #play(extra = 0) {
    clearTimeout(this.#timer);
    this.#playing = true;
    this.#paintState();
    this.#timer = setTimeout(() => this.#tick(), this.#delays[this.#i] + extra);
  }

  #tick() {
    if (this.#i + 1 >= this.#tokens.length) {
      this.#playing = false;
      this.#ended = true;
      this.#paintState();
      return;
    }
    this.#show(this.#i + 1);
    this.#timer = setTimeout(() => this.#tick(), this.#delays[this.#i]);
  }

  // ------------------------------------------------------------ painting
  #show(i) {
    this.#i = i;
    const chars = [...this.#tokens[i].word];
    const p = pivotIndex(this.#tokens[i].word);
    this.parts.l.textContent = chars.slice(0, p).join('');
    this.parts.p.textContent = chars[p] ?? '';
    this.parts.r.textContent = chars.slice(p + 1).join('');
    const n = this.#tokens.length;
    this.bar.style.width = `${n > 1 ? (i / (n - 1)) * 100 : 100}%`;
    this.#paintLeft();
  }

  #paintLeft() {
    const ms = this.#ended ? 0 : (this.#left[this.#i] ?? 0);
    const s = Math.ceil(ms / 1000);
    this.left.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
    this.label.textContent = this.#source?.label ?? '';
  }

  #paintSpeed() {
    this.slider.value = String(this.wpm);
    this.speedOut.textContent = `${this.wpm} wpm`;
  }

  /** Play button, hint line, and the sentence shown while paused. */
  #paintState() {
    this.el.dataset.state = this.#ended ? 'ended' : this.#playing ? 'playing' : 'paused';
    this.playBtn.textContent = this.#playing ? 'Pause' : this.#ended ? 'Replay' : 'Play';
    const page = this.#source?.page;
    this.hint.textContent = this.#ended
      ? page
        ? 'J next page · K previous · R replay · Esc close'
        : 'Space replay · Esc close'
      : PLAY_HINT;
    this.#paintLeft();

    const showContext = !this.#playing && !this.#ended;
    this.context.hidden = !showContext;
    if (!showContext) return;
    const [start, end] = sentenceBounds(this.#tokens, this.#i);
    const frag = document.createDocumentFragment();
    for (let j = start; j < end; j++) {
      if (j > start) frag.append(' ');
      const w = this.#tokens[j].word;
      if (j === this.#i) {
        const b = document.createElement('b');
        b.textContent = w;
        frag.append(b);
      } else frag.append(w);
    }
    this.context.replaceChildren(frag);
  }

  // ------------------------------------------------------------ keys
  #key(e) {
    if (e.key === 'Tab') return; // let focus move between the controls
    e.stopPropagation(); // nothing reaches the viewer's shortcuts underneath
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && BLOCKED_CTRL.has(key)) e.preventDefault();
      return; // other browser shortcuts (new tab, …) still work
    }
    const page = this.#source?.page;
    const act = {
      ' ': () => this.toggle(),
      escape: () => this.close(),
      arrowleft: () => this.seekSentence(-1),
      arrowright: () => this.seekSentence(1),
      arrowup: () => this.setWpm(this.wpm + WPM_STEP),
      arrowdown: () => this.setWpm(this.wpm - WPM_STEP),
      '+': () => this.setWpm(this.wpm + WPM_STEP),
      '=': () => this.setWpm(this.wpm + WPM_STEP),
      '-': () => this.setWpm(this.wpm - WPM_STEP),
      r: () => this.restart(),
      j: () => page && this.onPage?.(page + 1),
      k: () => page && this.onPage?.(page - 1),
    }[key];
    if (!act) return;
    e.preventDefault();
    act();
  }
}
