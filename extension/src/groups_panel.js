// Groups panel: the four highlight colours (which you can name) and every #tag in use, each with
// a count. Clicking one dims everything else; clicking it again (or Esc) shows everything.
// Above them, a slider for how strongly all highlights are drawn, and a switch that hides the
// empty note boxes of highlights with no note text (the highlights stay).
import { filter, isBare } from './filter.js';
import { opacityControl } from './hl_opacity.js';
import { COLORS, COLOR_LABELS, allTags, groupLabel, noteColor, sameGroup, extractTags } from './tags.js';
import { isLoose } from './order.js';

export class GroupsPanel {
  #raf = 0;
  #renaming = false;

  constructor(panel, store) {
    // the slider lives outside the part that's rebuilt on every change, so it keeps focus
    this.body = document.createElement('div');
    this.bare = bareControl();
    panel.replaceChildren(opacityControl(), this.bare.el, this.body);
    this.panel = this.body;
    this.store = store;
    for (const ev of ['reset', 'added', 'removed', 'meta']) store.addEventListener(ev, () => this.refresh());
    store.addEventListener('changed', (e) => {
      if (e.detail.keys.some((k) => k === 'body' || k === 'color' || k === 'anchors')) this.refresh();
    });
    filter.addEventListener('change', () => this.refresh());
  }

  refresh() {
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => {
      if (!this.#renaming) this.render();
    });
  }

  render() {
    const notes = this.store.notes;
    const names = this.store.colorNames;
    this.bare.paint(notes.filter(isBare).length);

    const colors = section('Colours');
    for (const c of COLORS) {
      const count = notes.filter((n) => noteColor(n) === c).length;
      colors.list.append(this.#row({ kind: 'color', key: c }, count, names, true));
    }
    const loose = notes.filter(isLoose).length;
    if (loose) colors.list.append(this.#row({ kind: 'loose' }, loose, names));

    const tags = section('Tags');
    const all = allTags(notes);
    for (const t of all) tags.list.append(this.#row({ kind: 'tag', key: t.key, label: t.label }, t.count, names));
    if (all.length) {
      const untagged = notes.filter((n) => !extractTags(n.body).length).length;
      if (untagged) tags.list.append(this.#row({ kind: 'untagged' }, untagged, names));
    } else {
      const p = document.createElement('p');
      p.className = 'side-empty';
      p.innerHTML = 'Type a tag like <code>#method</code> anywhere in a note to group it. A note can have several.';
      tags.el.append(p);
    }

    const hint = document.createElement('p');
    hint.className = 'side-hint';
    hint.innerHTML = 'Pick a group to dim the rest. <kbd>J</kbd> <kbd>K</kbd> then step through only its notes.';
    this.panel.replaceChildren(colors.el, tags.el, hint);
  }

  #row(group, count, names, renamable = false) {
    const li = document.createElement('li');
    li.className = 'grp-row';
    const pick = document.createElement('button');
    pick.className = 'grp-pick';
    pick.setAttribute('aria-pressed', String(sameGroup(group, filter.group)));
    pick.disabled = count === 0 && !sameGroup(group, filter.group);
    if (group.kind === 'color') {
      const dot = document.createElement('span');
      dot.className = `dot c-${group.key}`;
      pick.append(dot);
    }
    const name = document.createElement('span');
    name.className = 'grp-name';
    name.textContent = groupLabel(group, names);
    if (group.kind === 'color' && !names[group.key]) name.classList.add('unnamed');
    const n = document.createElement('span');
    n.className = 'count';
    n.textContent = String(count);
    pick.append(name, n);
    pick.addEventListener('click', () => filter.toggle(group));
    li.append(pick);
    if (renamable) {
      const ren = document.createElement('button');
      ren.className = 'grp-rename';
      ren.setAttribute('aria-label', `Name the ${COLOR_LABELS[group.key].toLowerCase()} group`);
      ren.title = 'Name this colour';
      ren.textContent = '✎';
      ren.addEventListener('click', () => this.#rename(li, pick, group.key));
      li.append(ren);
    }
    return li;
  }

  #rename(li, pick, color) {
    this.#renaming = true;
    const input = document.createElement('input');
    input.className = 'grp-input';
    input.value = this.store.colorNames[color] ?? '';
    input.placeholder = `${COLOR_LABELS[color]}, e.g. Claims`;
    input.setAttribute('aria-label', `Name for ${COLOR_LABELS[color]}`);
    input.maxLength = 40;
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      this.#renaming = false;
      if (save) this.store.setColorName(color, input.value);
      this.render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    li.replaceChildren(input);
    input.focus();
    input.select();
  }
}

function section(title) {
  const el = document.createElement('section');
  el.className = 'grp-sec';
  const h = document.createElement('h3');
  h.textContent = title;
  const list = document.createElement('ul');
  list.className = 'grp-list';
  el.append(h, list);
  return { el, list };
}

/** "Hide empty note boxes" switch, with how many highlights have no note. */
function bareControl() {
  const el = document.createElement('label');
  el.className = 'hide-bare';
  el.innerHTML = '<input type="checkbox"> <span>Hide empty note boxes</span> <span class="count"></span>';
  el.title = 'Highlights with no note keep their colour in the PDF but get no note box. Click one to add a note.';
  const box = el.querySelector('input');
  const count = el.querySelector('.count');
  box.checked = filter.hideBare;
  box.addEventListener('change', () => filter.setHideBare(box.checked));
  return {
    el,
    paint(n) {
      box.checked = filter.hideBare;
      count.textContent = String(n);
    },
  };
}
