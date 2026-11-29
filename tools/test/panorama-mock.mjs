// Мини-Panorama для тестов efir.js в Node: дерево панелей, события, $.Schedule с ручными часами.

export class Panel {
  constructor(type, parent, id) {
    this.type = type;
    this.id = id || '';
    this.parent = parent || null;
    this.children = [];
    this.classes = new Set();
    this.style = {};
    this.events = {};
    this.attrs = {};
    this.urls = [];
    this.text = '';
    this.hittest = true;
    this.acceptsFocus = false;
    this.acceptsInput = true;
    this.visible = true;
    this.deleted = false;
    this.min = 0;
    this.max = 1;
    this.value = 0;
    this.direction = 'horizontal';
    if (parent) parent.children.push(this);
  }

  IsValid() { return !this.deleted; }
  SetAcceptsFocus(v) { this.acceptsFocus = !!v; }
  BAcceptsFocus() { return !!this.acceptsFocus; }
  SetAcceptsInput(v) { this.acceptsInput = !!v; }
  BAcceptsInput() { return !!this.acceptsInput; }
  SetDirection(d) {
    // В Deadlock CSlider::SetDirection принимает int (1 = horizontal, 0/NaN = vertical), а XML attribute — строку.
    const n = (typeof d === 'number') ? (d | 0) : NaN;
    if (n === 1) { this.direction = 'horizontal'; this.AddClass('Horizontal'); }
    else { this.direction = 'vertical'; this.RemoveClass('Horizontal'); }
  }
  SetValueNoEvents(v) { this.value = Number(v); }
  AddClass(c) { this.classes.add(c); }
  RemoveClass(c) { this.classes.delete(c); }
  BHasClass(c) { return this.classes.has(c); }
  SetHasClass(c, on) { if (on) this.AddClass(c); else this.RemoveClass(c); }
  SetPanelEvent(event, fn) { this.events[event] = fn; }
  fire(event) { if (this.events[event]) this.events[event](); }
  FindChild(id) { return this.children.find((c) => c.id === id) || null; }
  FindChildTraverse(id) {
    for (const c of this.children) {
      if (c.id === id) return c;
      const r = c.FindChildTraverse(id);
      if (r) return r;
    }
    return null;
  }
  GetParent() { return this.parent; }
  GetChildCount() { return this.children.length; }
  GetChild(i) { return this.children[i] || null; }
  MoveChildBefore(child, before) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    const j = this.children.indexOf(before);
    this.children.splice(j < 0 ? this.children.length : j, 0, child);
  }
  RemoveAndDeleteChildren() {
    for (const c of this.children) c.markDeleted();
    this.children = [];
  }
  markDeleted() {
    this.deleted = true;
    for (const c of this.children) c.markDeleted();
  }
  DeleteAsync() {
    this.markDeleted();
    if (this.parent) {
      const i = this.parent.children.indexOf(this);
      if (i >= 0) this.parent.children.splice(i, 1);
    }
  }
  SetFocus() { this.focused = true; }
  SetAttributeString(k, v) { this.attrs[k] = v; }
  BLoadLayoutSnippet(name) {
    if (name !== 'EfirVolSnippet') return false;
    this.AddClass('EfirVolSnippetHost');
    const sl = new Panel('Slider', this, 'EfirVolSlider');
    sl.AddClass('EfirVolSlider');
    sl.AddClass('HorizontalSlider');
    sl.SetDirection(1);
    sl.min = 0;
    sl.max = 100;
    sl.value = 50;
    return true;
  }
  ScrollToTop() {}
  SetMaxChars(n) { this.maxChars = n; }
  SetURL(u) { this.urls.push(u); }

  all(pred, out = []) {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.all(pred, out);
    }
    return out;
  }
  byClass(cls) { return this.all((p) => p.classes.has(cls)); }
}

export function makePanorama() {
  const root = new Panel('Panel', null, 'Root');
  const hud = new Panel('CitadelHud', root, 'Hud');
  const esc = new Panel('CitadelHudEscapeMenu', root, 'EscapeMenu');
  const bg = new Panel('Panel', esc, 'EscapeBackground');
  const menu = new Panel('Panel', esc, 'Menu');
  const sub = new Panel('Panel', menu, 'SubOptions');
  const row = new Panel('Panel', sub, '');
  row.AddClass('SettingsRow');
  const settings = new Panel('Button', row, 'settings');
  settings.AddClass('nav_menu_item');
  settings.AddClass('minor');
  new Panel('Button', row, 'QuickMute');
  new Panel('Button', sub, 'quit');

  const timers = [];
  const log = [];
  const handlers = [];
  let seq = 0;
  let clock = 0;
  const base = 1_800_000_000_000;

  class FakeDate extends Date {
    static now() { return base + Math.round(clock * 1000); }
  }

  const $ = {
    CreatePanel(type, parent, id, props) {
      const p = new Panel(type, parent, id);
      if (props && typeof props === 'object') {
        if (props.class) for (const c of String(props.class).split(' ')) if (c) p.AddClass(c);
        if (props.acceptsfocus === 'true') p.SetAcceptsFocus(true);
        if (props.acceptsinput === 'true') p.SetAcceptsInput(true);
        if (props.direction === 'horizontal' || props.direction === 'vertical') p.SetDirection(props.direction === 'horizontal' ? 1 : 0);
        if (props.min !== undefined) p.min = Number(props.min);
        if (props.max !== undefined) p.max = Number(props.max);
        if (props.value !== undefined) p.value = Number(props.value);
      }
      return p;
    },
    Schedule(sec, fn) { const id = ++seq; timers.push({ at: clock + sec, fn, id }); return id; },
    CancelScheduled(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    GetContextPanel() { return hud; },
    Msg(...a) { log.push(a.join('')); },
    RegisterEventHandler(event, panel, fn) { handlers.push({ event, panel, fn }); },
    RegisterKeyBind(panel, key, fn) { handlers.push({ event: `key:${key}`, panel, fn }); },
    DispatchEvent() {},
  };

  function advance(sec) {
    const until = clock + sec;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > until) break;
      timers.shift();
      clock = t.at;
      t.fn();
    }
    clock = until;
  }

  function title(panel, text) {
    for (const h of handlers) if (h.event === 'HTMLTitle' && h.panel === panel) h.fn(panel, text);
  }

  return { $, Date: FakeDate, root, hud, esc, bg, menu, sub, row, timers, log, handlers, advance, title };
}
