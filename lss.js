/* LiveSplit .lss logic. No DOM access, so everything here can be tested on its own.
 *
 * Files are held as a lossless XML tree (every byte of the source is kept), and the
 * writer only replaces elements whose values changed. An unedited file comes out
 * byte-for-byte identical.
 *
 * Times are integers in 100 ns ticks; null means "no time".
 * Documents and segments are treated as immutable, so undo is just keeping old ones.
 */
(function (global) {
  'use strict';

  const TICKS = 10000000;
  const PB = 'Personal Best';
  const METHODS = ['RealTime', 'GameTime'];
  let nextId = 1;
  const uid = () => nextId++;

  // ---------- time ----------
  const pad = (n, w) => String(n).padStart(w, '0');

  /** .NET TimeSpan text ("[-][d.]hh:mm:ss[.fffffff]") to ticks. */
  function parseSpan(text) {
    const m = /^(-)?(?:(\d+)\.)?(\d+):(\d+):(\d+)(?:\.(\d{1,7}))?$/.exec(text.trim());
    if (!m) return null;
    const secs = Number(m[2] || 0) * 86400 + Number(m[3]) * 3600 + Number(m[4]) * 60 + Number(m[5]);
    const t = secs * TICKS + Number((m[6] || '').padEnd(7, '0'));
    return m[1] ? -t : t;
  }
  function formatSpan(t) {
    const a = Math.abs(t);
    const s = Math.floor(a / TICKS);
    const days = Math.floor(s / 86400);
    return (t < 0 ? '-' : '') + (days ? days + '.' : '') + pad(Math.floor(s / 3600) % 24, 2) + ':' +
      pad(Math.floor(s / 60) % 60, 2) + ':' + pad(s % 60, 2) + '.' + pad(a % TICKS, 7);
  }
  /** What people type: "39.5", "1:39.02", "1:02:03". Returns undefined if unreadable, null if blank. */
  function parseInput(text) {
    text = text.trim();
    if (!text) return null;
    const m = /^(?:(?:(\d+):)?(\d+):)?(\d+)(?:\.(\d{1,7}))?$/.exec(text);
    if (!m) return undefined;
    return (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3])) * TICKS +
      Number((m[4] || '').padEnd(7, '0'));
  }
  function display(t, full) {
    if (t == null) return '';
    const a = Math.abs(t);
    const s = Math.floor(a / TICKS), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const frac = pad(a % TICKS, 7);
    return (t < 0 ? '-' : '') + (h ? h + ':' + pad(m, 2) : m) + ':' + pad(s % 60, 2) + '.' +
      (full ? frac : frac.slice(0, 2));
  }

  // ---------- lossless XML ----------
  const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e) => {
    if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()];
  });
  // Control characters are not legal in XML 1.0 at all, escaped or not.
  const encode = s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function parseXml(src) {
    const root = { tag: '#doc', open: '', close: '', kids: [] };
    const stack = [root];
    const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!(?:[^<>"']|"[^"]*"|'[^']*')*>|<\/([^\s>]+)\s*>|<([^\s\/>!?]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>|[^<]+/g;
    let m, pos = 0;
    while ((m = re.exec(src))) {
      if (m.index !== pos) throw new Error('The XML is damaged near character ' + pos + '.');
      pos = re.lastIndex;
      const top = stack[stack.length - 1];
      if (m[1]) {
        if (top.tag !== m[1]) throw new Error('The XML is damaged: </' + m[1] + '> does not match <' + top.tag + '>.');
        top.close = m[0];
        stack.pop();
      } else if (m[2]) {
        const node = { tag: m[2], open: m[0], close: '', kids: [] };
        top.kids.push(node);
        if (!m[0].endsWith('/>')) stack.push(node);
      } else top.kids.push(m[0]);
    }
    if (pos !== src.length) throw new Error('The XML is damaged near character ' + pos + '.');
    if (stack.length > 1) throw new Error('The XML stops before <' + stack[stack.length - 1].tag + '> is closed.');
    return root;
  }
  const serialize = n => typeof n === 'string' ? n : n.open + n.kids.map(serialize).join('') + n.close;
  const elems = (n, tag) => n ? n.kids.filter(k => typeof k !== 'string' && (!tag || k.tag === tag)) : [];
  const child = (n, tag) => elems(n, tag)[0];
  const text = n => !n ? '' : n.kids.map(k => typeof k !== 'string' ? '' :
    k.startsWith('<![CDATA[') ? k.slice(9, -3) : k.startsWith('<') ? '' : decode(k)).join('');
  function attr(n, name) {
    const m = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(n.open);
    return m ? decode(m[1] != null ? m[1] : m[2]) : null;
  }
  const raw = s => parseXml(s).kids[0];
  const replaceKid = (n, old, now) => ({ ...n, kids: n.kids.map(k => k === old ? now : k) });

  // ---------- reading ----------
  function readTimes(n) {
    const out = { RealTime: null, GameTime: null };
    for (const m of METHODS) { const c = child(n, m); if (c) out[m] = parseSpan(text(c)); }
    return out;
  }
  const noTimes = () => ({ RealTime: null, GameTime: null });
  const sameTimes = (a, b) => METHODS.every(m => a[m] === b[m]);
  const CLOSER = /^\{(.+)\}(\s*.+)$/;   // LiveSplit's own pattern

  function readSegment(node) {
    const cmp = {};
    for (const st of elems(child(node, 'SplitTimes'), 'SplitTime')) cmp[attr(st, 'name')] = readTimes(st);
    if (!cmp[PB]) cmp[PB] = noTimes();
    const hist = elems(child(node, 'SegmentHistory'), 'Time')
      .map(t => ({ id: Number(attr(t, 'id')), t: readTimes(t) }));
    const seg = { id: uid(), name: text(child(node, 'Name')), gid: null, cmp, gold: readTimes(child(node, 'BestSegmentTime')), hist, node };
    seg.orig = { name: seg.name, cmp, gold: seg.gold, hist };
    return seg;
  }

  /** Split names into groups. "-" splits belong to the next split without "-". */
  function readGroups(segs) {
    const groups = {};
    let run = [];
    const out = segs.map(s => ({ ...s }));
    for (const s of out) {
      if (s.name.startsWith('-')) { run.push(s); s.name = s.name.slice(1); continue; }
      if (run.length) {
        const gid = uid(), m = CLOSER.exec(s.name);
        groups[gid] = { name: m ? m[1] : '' };
        if (m) s.name = m[2];
        for (const r of run) r.gid = gid;
        s.gid = gid;
        run = [];
      }
    }
    if (run.length) {          // "-" splits at the very end, with nothing closing them
      const gid = uid();
      groups[gid] = { name: '', unclosed: true };
      for (const r of run) r.gid = gid;
    }
    return { segs: out, groups };
  }

  function load(src, fileName) {
    const tree = parseXml(src);
    const run = child(tree, 'Run');
    if (!run) throw new Error('This is not a LiveSplit split file: it has no <Run> element.');
    const version = (attr(run, 'version') || '0').split('.').map(Number);
    if (version[0] < 1 || (version[0] === 1 && version[1] < 4))
      throw new Error('This file uses an old LiveSplit format. Open and save it in a current LiveSplit, then load it here.');
    const list = child(run, 'Segments');
    if (!list || !elems(list, 'Segment').length) throw new Error('This file has no segments.');
    const { segs, groups } = readGroups(elems(list, 'Segment').map(readSegment));
    const doc = {
      fileName, tree, segs, groups,
      game: text(child(run, 'GameName')), category: text(child(run, 'CategoryName')),
      attempts: text(child(run, 'AttemptCount')).trim(),
    };
    doc.orig = { game: doc.game, category: doc.category, order: segs.map(s => s.id) };
    return doc;
  }

  // ---------- names ----------
  const plain = name => name.replace(/^-+/, '').replace(/^\{.+\}\s*(?=.)/, '').trim() || 'Split';
  /** The name as LiveSplit needs it, with subsplit markers. */
  function fullName(doc, i) {
    const s = doc.segs[i], g = doc.groups[s.gid];
    if (!g) return s.name;
    const next = doc.segs[i + 1];
    if ((next && next.gid === s.gid) || g.unclosed) return '-' + s.name;
    return g.name ? '{' + g.name + '}' + s.name : s.name;
  }

  // ---------- writing ----------
  function timeXml(openTag, tag, t, ind, eol) {
    const parts = METHODS.filter(m => t[m] != null);
    if (!parts.length) return '<' + openTag + ' />';
    return '<' + openTag + '>' + eol +
      parts.map(m => ind + '  <' + m + '>' + formatSpan(t[m]) + '</' + m + '>' + eol).join('') +
      ind + '</' + tag + '>';
  }
  function histXml(hist, eol) {
    if (!hist.length) return '<SegmentHistory />';
    return '<SegmentHistory>' + eol + hist.map(h => '        ' +
      timeXml('Time id="' + h.id + '"', 'Time', h.t, '        ', eol) + eol).join('') + '      </SegmentHistory>';
  }
  function cmpXml(name, t, eol) {
    return timeXml('SplitTime name="' + encode(name) + '"', 'SplitTime', t, '        ', eol);
  }
  function segmentNode(doc, i, eol) {
    const s = doc.segs[i], name = fullName(doc, i);
    if (!s.node) {
      return raw(['<Segment>', '      <Name>' + encode(name) + '</Name>', '      <Icon />', '      <SplitTimes>',
        ...Object.keys(s.cmp).map(c => '        ' + cmpXml(c, s.cmp[c], eol)), '      </SplitTimes>',
        '      ' + timeXml('BestSegmentTime', 'BestSegmentTime', s.gold, '      ', eol),
        '      ' + histXml(s.hist, eol), '    </Segment>'].join(eol));
    }
    let n = s.node;
    const put = (tag, xml) => {
      const old = child(n, tag);
      n = old ? replaceKid(n, old, raw(xml)) : { ...n, kids: [...n.kids, '  ', raw(xml), eol + '    '] };
    };
    if (name !== s.orig.name) put('Name', '<Name>' + encode(name) + '</Name>');
    if (s.gold !== s.orig.gold && !sameTimes(s.gold, s.orig.gold))
      put('BestSegmentTime', timeXml('BestSegmentTime', 'BestSegmentTime', s.gold, '      ', eol));
    if (s.hist !== s.orig.hist) put('SegmentHistory', histXml(s.hist, eol));
    const names = Object.keys(s.cmp);
    if (names.length !== Object.keys(s.orig.cmp).length || names.some(c => !s.orig.cmp[c] || !sameTimes(s.cmp[c], s.orig.cmp[c]))) {
      put('SplitTimes', '<SplitTimes>' + eol + names.map(c => '        ' + cmpXml(c, s.cmp[c], eol) + eol).join('') + '      </SplitTimes>');
    }
    return n;
  }
  function save(doc) {
    let run = child(doc.tree, 'Run');
    const eol = /\r\n/.test(run.kids.find(k => typeof k === 'string') || '') ? '\r\n' : '\n';
    const list = child(run, 'Segments');
    // Keep the file's own spacing between segments when nothing was added, removed or moved.
    let now;
    const nodes = doc.segs.map((s, i) => segmentNode(doc, i, eol));
    const sameOrder = doc.segs.length === doc.orig.order.length && doc.segs.every((s, i) => s.id === doc.orig.order[i]);
    if (sameOrder) {
      let i = 0;
      now = { ...list, kids: list.kids.map(k => typeof k !== 'string' && k.tag === 'Segment' ? nodes[i++] : k) };
    } else {
      const kids = [];
      for (const n of nodes) kids.push(eol + '    ', n);
      now = { ...list, open: '<Segments>', close: '</Segments>', kids: [...kids, eol + '  '] };
    }
    run = replaceKid(run, list, now);
    const setText = (tag, value) => {
      const old = child(run, tag), n = raw('<' + tag + '>' + encode(value) + '</' + tag + '>');
      run = old ? replaceKid(run, old, n) : { ...run, kids: [eol + '  ', n, ...run.kids] };
    };
    if (doc.game !== doc.orig.game) setText('GameName', doc.game);
    if (doc.category !== doc.orig.category) setText('CategoryName', doc.category);
    if (doc.resetAttempts) {
      setText('AttemptCount', '0');
      const old = child(run, 'AttemptHistory');
      if (old) run = replaceKid(run, old, raw('<AttemptHistory />'));
    }
    if (doc.merged) {           // the merged run is not the leaderboard run A was linked to
      const meta = child(run, 'Metadata'), r = child(meta, 'Run');
      if (r && attr(r, 'id')) run = replaceKid(run, meta, replaceKid(meta, r, raw('<Run id="" />')));
    }
    return serialize(replaceKid(doc.tree, child(doc.tree, 'Run'), run));
  }

  // ---------- segment times ----------
  /** Duration of each segment: its split minus the last earlier split that has a time. */
  function durations(segs, cmp, method) {
    let prev = 0;
    return segs.map(s => {
      const t = s.cmp[cmp] ? s.cmp[cmp][method] : null;
      if (t == null) return null;
      const d = t - prev;
      prev = t;
      return d;
    });
  }
  const withCmp = (s, cmp, method, t) => {
    const cur = s.cmp[cmp] || noTimes();
    return cur[method] === t ? s : { ...s, cmp: { ...s.cmp, [cmp]: { ...cur, [method]: t } } };
  };
  /** Rebuild cumulative times so each segment keeps the duration it has in `before`. */
  function retime(before, after) {
    const names = [...new Set(before.flatMap(s => Object.keys(s.cmp)))];
    let out = after;
    for (const c of names) for (const m of METHODS) {
      const dur = new Map();
      durations(before, c, m).forEach((d, i) => dur.set(before[i].id, d));
      let sum = 0;
      out = out.map(s => {
        const d = dur.get(s.id);
        if (d == null) return s;
        sum += d;
        return withCmp(s, c, m, sum);
      });
    }
    return out;
  }
  function setSplit(doc, i, t, method, shift, cmp = PB) {
    const timeOf = s => s.cmp[cmp] ? s.cmp[cmp][method] : null, old = timeOf(doc.segs[i]);
    const delta = shift && old != null && t != null ? t - old : 0;
    return {
      ...doc, segs: doc.segs.map((s, k) => {
        if (k === i) return withCmp(s, cmp, method, t);
        const v = timeOf(s);
        return delta && k > i && v != null ? withCmp(s, cmp, method, v + delta) : s;
      })
    };
  }
  function setDuration(doc, i, d, method, shift, cmp = PB) {
    if (d == null) return setSplit(doc, i, null, method, shift, cmp);
    let prev = 0;
    for (let k = 0; k < i; k++) { const c = doc.segs[k].cmp[cmp]; if (c && c[method] != null) prev = c[method]; }
    return setSplit(doc, i, prev + d, method, shift, cmp);
  }
  const setGold = (doc, i, t, method) => ({
    ...doc, segs: doc.segs.map((s, k) => k === i ? { ...s, gold: { ...s.gold, [method]: t } } : s)
  });

  // ---------- structure ----------
  function tidy(doc) {
    const count = {}, groups = {};
    for (const s of doc.segs) if (s.gid) count[s.gid] = (count[s.gid] || 0) + 1;
    for (const g in doc.groups) if (count[g] > 1) groups[g] = doc.groups[g];
    // Names outside a group must not look like subsplit names, unless the file came that way.
    const segs = doc.segs.map(s => s.gid && !groups[s.gid] ? { ...s, gid: null, name: plain(s.name) } : s);
    // A group whose closing split was lost or changed: make sure it closes again.
    return { ...doc, segs, groups };
  }
  const reopen = groups => {           // any structural edit settles an unclosed group
    const out = {};
    for (const g in groups) out[g] = groups[g].unclosed ? { name: groups[g].name } : groups[g];
    return out;
  };
  /** Move segments so they sit before `beforeId` (null = end), inside group `gid` (null = none).
   *  keepGroup leaves their own group as it is, for moving a whole group. */
  function move(doc, ids, beforeId, gid, keepGroup) {
    const set = new Set(ids);
    while (beforeId != null && set.has(beforeId)) {
      const at = doc.segs.findIndex(s => s.id === beforeId);
      beforeId = at + 1 < doc.segs.length ? doc.segs[at + 1].id : null;
    }
    const rest = doc.segs.filter(s => !set.has(s.id));
    const moving = doc.segs.filter(s => set.has(s.id)).map(s =>
      keepGroup || s.gid === gid ? s : { ...s, gid, name: plain(s.name) });
    const at = beforeId == null ? rest.length : rest.findIndex(s => s.id === beforeId);
    // Dropped strictly between two members of a group: it has to belong to that group.
    const a = rest[at - 1], b = rest[at];
    if (!keepGroup && a && b && a.gid && a.gid === b.gid) moving.forEach((s, k) => {
      if (s.gid !== a.gid) moving[k] = { ...s, gid: a.gid, name: plain(s.name) };
    });
    const segs = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
    return tidy({ ...doc, groups: reopen(doc.groups), segs: retime(doc.segs, segs) });
  }
  /** Put `ids` with `targetId`: joins its group, or starts a new one. Returns [doc, gid]. */
  function groupWith(doc, ids, targetId) {
    ids = ids.filter(id => id !== targetId);
    const t = doc.segs.find(s => s.id === targetId);
    if (!ids.length) return [doc, null];
    let gid = t.gid, d = doc;
    if (!gid) {
      gid = uid();
      d = {
        ...doc, groups: { ...doc.groups, [gid]: { name: 'New group' } },
        segs: doc.segs.map(s => s.id === targetId ? { ...s, gid, name: plain(s.name) } : s)
      };
    }
    const at = d.segs.findIndex(s => s.id === targetId), next = d.segs[at + 1];
    return [move(d, ids, next ? next.id : null, gid), gid];
  }
  const cleanGroup = n => n.replace(/[{}]/g, '').trim();
  const renameGroup = (doc, gid, name) =>
    ({ ...doc, groups: { ...doc.groups, [gid]: { name: cleanGroup(name) } } });
  function rename(doc, i, name) {
    return { ...doc, segs: doc.segs.map((s, k) => k === i ? { ...s, name: plain(name) } : s) };
  }
  const ungroup = (doc, gid) => tidy({
    ...doc, groups: Object.fromEntries(Object.entries(doc.groups).filter(([g]) => g !== String(gid)))
  });
  function addAfter(doc, i, name) {
    const prev = doc.segs[i], next = doc.segs[i + 1];
    const gid = prev && next && prev.gid === next.gid ? prev.gid : null;
    const s = blank(name, gid);
    return [{ ...doc, segs: [...doc.segs.slice(0, i + 1), s, ...doc.segs.slice(i + 1)] }, s.id];
  }
  const blank = (name, gid) => ({
    id: uid(), name, gid: gid || null, cmp: { [PB]: noTimes() }, gold: noTimes(), hist: [], node: null, orig: null
  });
  const sumTimes = (a, b) => {
    const t = noTimes();
    for (const m of METHODS) if (a[m] != null && b[m] != null) t[m] = a[m] + b[m];
    return t;
  };
  /** shift: later splits get earlier by the deleted duration.
   *  otherwise: later splits stay put and the next segment absorbs the time, gold and history. */
  function remove(doc, ids, shift) {
    const set = new Set(ids);
    let segs;
    if (shift) segs = retime(doc.segs, doc.segs.filter(s => !set.has(s.id)));
    else {
      segs = [];
      let carry = null;
      for (const s of doc.segs) {
        if (set.has(s.id)) { carry = carry ? joined(carry, s) : s; continue; }
        segs.push(carry ? joined(carry, s) : s);
        carry = null;
      }
    }
    return tidy({ ...doc, groups: reopen(doc.groups), segs });
  }
  function joined(a, b) {
    const from = new Map(a.hist.map(h => [h.id, h.t]));
    return {
      ...b, gold: sumTimes(a.gold, b.gold),
      hist: b.hist.map(h => ({ id: h.id, t: from.has(h.id) ? sumTimes(from.get(h.id), h.t) : noTimes() }))
    };
  }

  // ---------- matching splits between files ----------
  const key = s => plain(s.name).toLowerCase();
  // "WF [8]" and "wf" are the same split; star counts in brackets differ between people.
  const looseKey = s => key(s).replace(/[\[(][^\])]*[\])]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  function byOccurrence(segs, keyOf) {
    const seen = {};
    return segs.map(s => {
      const k = keyOf(s);
      if (!k) return null;
      seen[k] = (seen[k] || 0) + 1;
      return k + '\u0000' + seen[k];
    });
  }
  /** For each target segment, the index of the matching source segment, or -1.
   *  Same name first, then same name ignoring brackets and punctuation, then, when both
   *  lists are equally long, same position. */
  function match(target, source) {
    const links = target.map(() => -1), used = new Set();
    let named = 0;
    for (const keyOf of [key, looseKey]) {
      const at = new Map();
      byOccurrence(source, keyOf).forEach((k, j) => { if (k && !used.has(j)) at.set(k, j); });
      byOccurrence(target, keyOf).forEach((k, i) => {
        const j = k == null ? undefined : at.get(k);
        if (links[i] < 0 && j !== undefined && !used.has(j)) { links[i] = j; used.add(j); named++; }
      });
    }
    if (target.length === source.length)
      links.forEach((j, i) => { if (j < 0 && !used.has(i)) { links[i] = i; used.add(i); } });
    return { links, named };
  }
  const scopeOf = (doc, gid) => doc.segs.map((s, i) => i).filter(i => gid == null || doc.segs[i].gid === gid);
  /** Which group of `doc` a category file belongs to (null = the whole file). */
  function guessScope(doc, source) {
    let best = { gid: null, score: match(doc.segs, source.segs).named * 2 };
    const same = (a, b) => a && b && a.trim().toLowerCase() === b.trim().toLowerCase();
    for (const g of Object.keys(doc.groups)) {
      const gid = Number(g), segs = doc.segs.filter(s => s.gid === gid), name = doc.groups[g].name;
      const score = match(segs, source.segs).named * 2 + (segs.length === source.segs.length ? segs.length : 0) +
        (same(name, source.game) || same(name, source.category) || same(name, source.game + ' ' + source.category) ? 10000 : 0);
      if (score && score >= best.score) best = { gid, score };
    }
    return best.gid;
  }

  // ---------- gold sync ----------
  /** Proposed gold changes. sources: {history, pb, docs:[{label, doc, gid}], replace}
   *  Golds only get faster, unless `replace` is set. */
  function goldChanges(doc, sources) {
    const others = (sources.docs || []).map(o => {
      const scope = scopeOf(doc, o.gid), links = match(scope.map(i => doc.segs[i]), o.doc.segs).links;
      return { label: o.label, map: new Map(scope.map((i, k) => [i, o.doc.segs[links[k]]])) };
    });
    const out = [];
    for (const m of METHODS) {
      const durs = durations(doc.segs, PB, m);
      doc.segs.forEach((s, i) => {
        let best = sources.replace ? null : s.gold[m], from = null;
        const offer = (t, label) => { if (t != null && t > 0 && (best == null || t < best)) { best = t; from = label; } };
        if (sources.history) for (const h of s.hist) offer(h.t[m], 'Its own history');
        if (sources.pb && (i === 0 || doc.segs[i - 1].cmp[PB][m] != null)) offer(durs[i], 'Its PB segment');
        for (const o of others) {
          const x = o.map.get(i);
          if (x) offer(x.gold[m], o.label + (key(x) === key(s) ? '' : ' (' + plain(x.name) + ')'));
        }
        if (from && best !== s.gold[m]) out.push({ index: i, id: s.id, name: s.name, method: m, old: s.gold[m], now: best, from });
      });
    }
    return out;
  }
  const applyGolds = (doc, changes) => changes.reduce((d, c) => setGold(d, c.index, c.now, c.method), doc);

  // ---------- comparisons ----------
  // Names LiveSplit generates itself; a stored comparison must not reuse them.
  const RESERVED = ['personal best', 'best segments', 'best split times', 'average segments', 'median segments',
    'worst segments', 'balanced pb', 'latest run', 'none'];
  const badComparison = name => !name.trim() || RESERVED.includes(name.trim().toLowerCase()) || /^\[race\]/i.test(name.trim());
  const comparisons = doc => [...new Set([PB, ...doc.segs.flatMap(s => Object.keys(s.cmp))])];
  const hasTimes = (doc, c, m) => doc.segs.some(s => s.cmp[c] && s.cmp[c][m] != null);
  /** PB, or the first comparison with times when the file has no PB. */
  const mainComparison = (doc, m) => comparisons(doc).find(c => hasTimes(doc, c, m)) || PB;
  const increasing = list => list.every((v, i) => !i || v > list[i - 1]);

  /** Add comparison `name` to doc: the source files' PBs run back to back, in doc's order.
   *  sources: [{label, doc, gid}] */
  function importComparison(doc, sources, name) {
    const pick = new Map(), warnings = [];       // segment index -> {src, j}
    for (const src of sources) {
      const scope = scopeOf(doc, src.gid).filter(i => !pick.has(i));
      const links = match(scope.map(i => doc.segs[i]), src.doc.segs).links;
      scope.forEach((i, k) => { if (links[k] >= 0) pick.set(i, { src, j: links[k] }); });
      const used = links.filter(j => j >= 0);
      const left = src.doc.segs.length - used.length;
      if (left) warnings.push(src.label + ': ' + left + (left === 1 ? ' split has' : ' splits have') + ' no match here' +
        (increasing(used) ? (used.includes(src.doc.segs.length - 1) ? '; that time was added to the next split.' : ', including the last one, so its full time is not counted.') : ', so that time is not counted.'));
    }
    const times = doc.segs.map(noTimes);
    for (const m of METHODS) {
      const state = new Map(sources.map(s => {
        const js = [...pick.values()].filter(p => p.src === s).map(p => p.j);
        const c = mainComparison(s.doc, m);
        return [s, { ordered: increasing(js), last: 0, cum: s.doc.segs.map(x => x.cmp[c] ? x.cmp[c][m] : null), dur: durations(s.doc.segs, c, m) }];
      }));
      let sum = 0;
      doc.segs.forEach((s, i) => {
        const p = pick.get(i);
        if (!p) return;
        const st = state.get(p.src), t = st.cum[p.j];
        if (t == null) return;
        sum += st.ordered ? t - st.last : st.dur[p.j];
        st.last = t;
        times[i][m] = sum;
      });
    }
    const count = times.filter(t => METHODS.some(m => t[m] != null)).length;
    return { doc: { ...doc, segs: doc.segs.map((s, i) => ({ ...s, cmp: { ...s.cmp, [name]: times[i] } })) }, count, warnings };
  }

  // ---------- combine ----------
  /** Put whole files one after another, each as one subsplit group.
   *  items: [{doc, group, after, afterTime}]  after = name of a split between this file and the next, '' for none
   *  opts: {game, category, extras:[], bring:'all'|'golds', comparison, attempts:'keep'|'reset'|'same'} */
  function combine(items, opts) {
    const warnings = [], docs = items.map(x => x.doc), first = docs[0];
    const goldsOnly = opts.bring === 'golds', reset = goldsOnly || opts.attempts === 'reset';
    const into = opts.comparison || PB;
    let low = 0;
    for (const d of docs) for (const s of d.segs) for (const h of s.hist) if (h.id < low) low = h.id;
    const remap = () => {
      const map = new Map();
      return hist => hist.map(h => {
        if (!map.has(h.id)) map.set(h.id, --low);
        return { id: map.get(h.id), t: h.t };
      });
    };
    // Comparisons besides the PB only carry over while every file so far has them.
    const names = goldsOnly ? [] : comparisons(first).filter(c => c === PB || c !== into);
    const offset = {};
    for (const c of names) offset[c] = { RealTime: 0, GameTime: 0 };
    const out = [], groups = {};
    items.forEach((item, n) => {
      const { doc } = item, gid = uid();
      groups[gid] = { name: cleanGroup(item.group) };
      const ids = reset || (n > 0 && opts.attempts !== 'same') ? remap() : h => h;
      for (const s of doc.segs) {
        const cmp = { [PB]: noTimes() };
        for (const c of names) {
          const t = s.cmp[c] || noTimes(), dest = c === PB ? into : c;
          cmp[dest] = noTimes();
          for (const m of METHODS) if (t[m] != null && offset[c][m] != null) cmp[dest][m] = t[m] + offset[c][m];
        }
        out.push({ ...s, id: uid(), gid, name: plain(s.name), hist: goldsOnly ? (s.hist.length ? [] : s.hist) : ids(s.hist), cmp });
      }
      const lastSeg = doc.segs[doc.segs.length - 1], more = n < items.length - 1;
      const gap = item.after && more ? item.afterTime : 0;
      for (const c of names) for (const m of METHODS) {
        const t = lastSeg.cmp[c] ? lastSeg.cmp[c][m] : null;
        if (c === PB && more && t == null && offset[c][m] != null && docs.slice(n + 1).some(d => hasTimes(d, PB, m)) && (m === 'RealTime' || hasTimes(doc, PB, m)))
          warnings.push(doc.fileName + ' has no time on its last split, so the files after it could not be placed and have no split times.');
        offset[c][m] = t == null || offset[c][m] == null ? null : offset[c][m] + t + (gap || 0);
      }
      if (item.after && more) {
        const tr = blank(item.after);
        if (item.afterTime) {
          tr.gold = { RealTime: item.afterTime, GameTime: offset[PB] && offset[PB].GameTime != null ? item.afterTime : null };
          for (const c of names) tr.cmp[c === PB ? into : c] = { ...offset[c] };
        }
        out.push(tr);
      }
    });
    for (const n of opts.extras) out.push(blank(n));
    if (docs.some(d => d.segs.some(s => s.gid)))
      warnings.push('LiveSplit has one level of subsplits, so groups already in the source files were flattened.');
    const doc = tidy({
      ...first, merged: true, resetAttempts: reset, game: opts.game, category: opts.category,
      attempts: reset ? '0' : first.attempts, groups, segs: out,
      fileName: ((opts.game ? opts.game + ' - ' : '') + opts.category).replace(/[\\/:*?"<>|]/g, '_') + '.lss',
    });
    return { doc, warnings };
  }
  /** Highest attempt number in a's own list, and in the other files' histories. */
  function idClash(a, others) {
    const ids = elems(child(child(a.tree, 'Run'), 'AttemptHistory'), 'Attempt').map(x => Number(attr(x, 'id')));
    let maxB = 0;
    for (const b of others) for (const s of b.segs) for (const h of s.hist) if (h.id > maxB) maxB = h.id;
    return { maxA: Math.max(0, ...ids), maxB };
  }

  // ---------- compare two runs ----------
  const total = list => list.length && list.every(v => v != null) ? list.reduce((a, b) => a + b, 0) : null;
  const minus = (a, b) => a == null || b == null ? null : a - b;
  // ---------- lining up two runs whose split names differ ----------
  function nameInfo(name) {
    const base = plain(name).toLowerCase().replace(/[\[(][^\])]*[\])]/g, ' ').replace(/['’]/g, '');
    const words = base.split(/[^\p{L}\p{N}]+/u).filter(Boolean), text = words.join('');
    const letters = words.filter(w => !/^\d+$/.test(w)), grams = new Set();
    for (let i = 0; i + 1 < text.length; i++) grams.add(text.slice(i, i + 2));
    return { text, words, grams, digits: (text.match(/\d+/g) || []).join(','), plain: letters.join(''), initials: letters.length > 1 ? letters.map(w => w[0]).join('') : '' };
  }
  /** 0 to 1: how alike two split names are. Knows initials ("WF" is "Whomp's Fortress"). */
  function nameSim(a, b) {
    if (!a.text || !b.text) return 0;
    if (a.text === b.text) return 1;
    let s = 0;
    const [short, long] = a.words.length <= b.words.length ? [a, b] : [b, a];
    if ((a.initials && a.initials === b.plain) || (b.initials && b.initials === a.plain)) s = 0.95;
    else if (short.words.some(w => w.length > 2) && short.words.every(w => long.words.includes(w))) s = 0.8;
    else if (a.grams.size && b.grams.size) {
      let both = 0;
      for (const g of a.grams) if (b.grams.has(g)) both++;
      s = 2 * both / (a.grams.size + b.grams.size);
    }
    // "Bowser 1" and "Bowser 2" look alike but are different splits.
    return a.digits === b.digits ? s : s * (a.digits && b.digits ? 0.3 : 0.75);
  }
  /** The longest set of [i, j] pairs that keeps both runs in order. */
  function inOrder(pairs) {
    const len = [], prev = [];
    let end = -1;
    pairs.forEach((p, k) => {
      len[k] = 1; prev[k] = -1;
      for (let q = 0; q < k; q++) if (pairs[q][1] < p[1] && len[q] + 1 > len[k]) { len[k] = len[q] + 1; prev[k] = q; }
      if (end < 0 || len[k] > len[end]) end = k;
    });
    const out = [];
    for (; end >= 0; end = prev[end]) out.unshift(pairs[end]);
    return out;
  }
  /** Best guess at which of their splits each of mine is.
   *  1. matches set by hand (`fixed`: my id -> their id, or null for none)
   *  2. the same name, or its initials
   *  3. between those, the line-up whose split lengths and names agree best
   *  Returns links (index or -1) and how each was made: hand, name, similar, time, end. */
  function autoLinks(mine, theirs, m = 'RealTime', fixed = new Map()) {
    const A = mine.segs, B = theirs.segs, links = A.map(() => -1), how = A.map(() => null), used = new Set(), none = new Set();
    const link = (i, j, why) => { links[i] = j; how[i] = why; used.add(j); };
    const free = i => links[i] < 0 && !none.has(i);
    A.forEach((s, i) => {
      if (!fixed.has(s.id)) return;
      const j = B.findIndex(x => x.id === fixed.get(s.id));
      if (j >= 0 && !used.has(j)) link(i, j, 'hand'); else if (fixed.get(s.id) == null) { none.add(i); how[i] = 'hand'; }
    });
    for (const keyOf of [key, looseKey]) {
      const at = new Map();
      byOccurrence(B, keyOf).forEach((k, j) => { if (k && !used.has(j)) at.set(k, j); });
      byOccurrence(A, keyOf).forEach((k, i) => { const j = k == null ? undefined : at.get(k); if (free(i) && j !== undefined && !used.has(j)) link(i, j, 'name'); });
    }
    const nA = A.map(s => nameInfo(s.name)), nB = B.map(s => nameInfo(s.name));
    const sim = A.map((_, i) => free(i) ? B.map((_, j) => used.has(j) ? 0 : nameSim(nA[i], nB[j])) : null);
    // Pairs that are clearly each other's best name.
    const pairUp = (min, why) => A.forEach((_, i) => {
      if (!free(i)) return;
      const open = B.map((_, j) => j).filter(j => !used.has(j) && sim[i][j] >= min);
      const best = Math.max(...open.map(j => sim[i][j])), top = open.filter(j => sim[i][j] === best);
      if (top.length === 1 && !A.some((_, k) => k !== i && free(k) && sim[k][top[0]] >= best)) link(i, top[0], why);
    });
    pairUp(0.9, 'similar');
    const la = A.length - 1, lb = B.length - 1;
    if (free(la) && !used.has(lb)) link(la, lb, 'end');            // both runs finish on their last split

    const anchors = links.map((j, i) => [i, j]).filter(p => p[1] >= 0), spine = inOrder(anchors);
    if (anchors.length < 4 || spine.length * 2 > anchors.length) {  // otherwise the routes differ too much for order to help
      const lengths = [A, B].map(segs => {
        const c = segs === A ? mainComparison(mine, m) : mainComparison(theirs, m), d = durations(segs, c, m);
        return segs.map((s, i) => ({ gold: s.gold[m], run: i === 0 || (segs[i - 1].cmp[c] && segs[i - 1].cmp[c][m] != null) ? d[i] : null }));
      });
      // Golds are steadier than run times, so use them when both files have them.
      const goldy = lengths.every(l => l.filter(x => x.gold != null).length >= l.length * 0.8);
      const [dA, dB] = lengths.map(l => l.map(x => goldy ? (x.gold != null ? x.gold : x.run) : (x.run != null ? x.run : x.gold)));
      // How much slower or faster I am overall. A median, so splits one runner merged don't skew it.
      const ratios = anchors.filter(([i, j]) => dA[i] > 0 && dB[j] > 0 && how[i] !== 'end').map(([i, j]) => dA[i] / dB[j]).sort((x, y) => x - y);
      const sa = total(dA.filter(v => v > 0)), sb = total(dB.filter(v => v > 0));
      const pace = ratios.length >= 4 ? ratios[Math.floor(ratios.length / 2)] : sa && sb ? sa / sb : 1;
      // Splits already matched out of order take no room in the gaps.
      const onSpine = new Set(spine.map(p => p[0])), outA = new Set(), outB = new Set();
      for (const [i, j] of anchors) if (!onSpine.has(i)) { outA.add(i); outB.add(j); }
      const sums = (d, out) => {
        const t = [0], miss = [0];
        d.forEach((v, i) => { const skip = out.has(i), ok = v != null && v >= 0; t.push(t[i] + (skip || !ok ? 0 : v)); miss.push(miss[i] + (skip || ok ? 0 : 1)); });
        return { t, miss };
      };
      const SA = sums(dA, outA), SB = sums(dB, outB), slack = 3 * TICKS;
      /** How well my splits (i0, i] fit theirs (j0, j], from their lengths. */
      const fit = (i0, j0, i, j) => {
        if (SA.miss[i + 1] - SA.miss[i0 + 1] || SB.miss[j + 1] - SB.miss[j0 + 1]) return 0.4;
        const a = SA.t[i + 1] - SA.t[i0 + 1], b = (SB.t[j + 1] - SB.t[j0 + 1]) * pace;
        return Math.max(-1.5, 1 - 2 * Math.abs(Math.log((a + slack) / (b + slack))));
      };
      const skips = (i0, j0, i, j) => 0.3 * (i - i0 - 1 + j - j0 - 1);
      const stops = [[-1, -1], ...spine];
      for (let s = 0; s < stops.length; s++) {
        const [i0, j0] = stops[s], end = stops[s + 1], i1 = end ? end[0] : A.length, j1 = end ? end[1] : B.length;
        const p = i1 - i0 - 1, q = j1 - j0 - 1;
        if (p < 1 || q < 1) continue;
        const reach = Math.max(6, Math.ceil(Math.max(p, q) / Math.min(p, q)) + 2), best = new Map(), at = (i, j) => i * (B.length + 1) + j;
        best.set(at(i0, j0), { v: 0, from: null, i: i0, j: j0 });
        for (let i = i0 + 1; i < i1; i++) for (let j = j0 + 1; j < j1; j++) {
          if (!free(i) || used.has(j)) continue;
          let top = null;
          for (let a = i - 1; a >= Math.max(i0, i - reach); a--) for (let b = j - 1; b >= Math.max(j0, j - reach); b--) {
            const from = best.get(at(a, b));
            if (!from) continue;
            const v = from.v + fit(a, b, i, j) - skips(a, b, i, j);
            if (!top || v > top.v) top = { v, from, i, j };
          }
          if (!top) continue;
          if (sim[i][j] >= 0.45) top.v += 2 * sim[i][j];
          if (p === q && i - i0 === j - j0) top.v += 0.5;            // as many of mine as of theirs: probably one to one
          best.set(at(i, j), top);
        }
        let win = null;
        for (const x of best.values()) {
          const v = x.v + (end ? fit(x.i, x.j, i1, j1) : 0) - skips(x.i, x.j, i1, j1);
          if (!win || v > win.v) win = { v, x };
        }
        for (let x = win.x; x.from; x = x.from) link(x.i, x.j, sim[x.i][x.j] >= 0.6 ? 'similar' : 'time');
      }
    }
    pairUp(0.75, 'similar');
    return { links, how };
  }
  /** One group as a run of its own, with times starting from zero. For comparing only. */
  function groupAsRun(doc, gid) {
    const start = doc.segs.findIndex(s => s.gid === gid), before = doc.segs.slice(0, start), base = {}, known = {};
    for (const c of comparisons(doc)) for (const m of METHODS) {
      const prev = before.map(s => s.cmp[c] ? s.cmp[c][m] : null);
      const last = prev.filter(t => t != null).pop();
      // Without a time right before the group, its start is unknown, so its first split can't be trusted.
      (base[c] = base[c] || {})[m] = last || 0;
      (known[c] = known[c] || {})[m] = !prev.length || prev[prev.length - 1] != null;
    }
    const segs = doc.segs.filter(s => s.gid === gid).map(s => {
      const cmp = {};
      for (const c in s.cmp) {
        cmp[c] = noTimes();
        for (const m of METHODS) if (s.cmp[c][m] != null && known[c][m]) cmp[c][m] = s.cmp[c][m] - base[c][m];
      }
      return { ...s, gid: null, cmp };
    });
    return { ...doc, segs, groups: {}, category: doc.groups[gid].name };
  }
  /** Runs are compared between splits both files have. When one file has extra splits in
   *  between, their time is included in the next shared split, so nothing goes missing. */
  function compare(mine, theirs, links, m) {
    const cA = mainComparison(mine, m), cB = mainComparison(theirs, m);
    const at = (doc, c, i) => doc.segs[i].cmp[c] ? doc.segs[i].cmp[c][m] : null;
    const pairs = links.map((j, i) => [i, j]).filter(p => p[1] >= 0);
    const ordered = increasing(pairs.map(p => p[1]));
    const rows = [];
    const range = (doc, a, b) => doc.segs.slice(a, b + 1);
    const push = (i0, i, j0, j, you, them, includes = 0) => {
      const a = range(mine, i0, i), b = range(theirs, j0, j);
      const gold = total(a.map(s => s.gold[m])), theirGold = total(b.map(s => s.gold[m]));
      const hist = i0 === i ? mine.segs[i].hist.map(h => h.t[m]).filter(t => t != null && t > 0).slice(-20).sort((x, y) => x - y) : [];
      const typical = hist.length >= 5 ? hist[Math.floor(hist.length / 2)] : null;
      rows.push({
        from: i0, to: i, theirs: j, id: mine.segs[i].id, gid: a.every(s => s.gid === a[0].gid) ? a[0].gid : null,
        name: i0 === i ? a[0].name : a[0].name + ' to ' + a[a.length - 1].name + ' (' + a.length + ' splits)',
        you, them, gold, theirGold, typical, loss: minus(you, them), goldGap: minus(gold, theirGold),
        includes, goldVsRun: includes ? null : minus(gold, them), save: includes ? null : minus(you, gold), swing: minus(typical, gold),
      });
    };
    if (ordered) {
      // Golds are compared at every shared split. Run times need a split time on both sides, so
      // after a missing one the next row covers several splits (`includes` counts the extra rows).
      let i0 = 0, j0 = 0, a0 = 0, b0 = 0, skipped = 0;
      for (const [i, j] of pairs) {
        const a = at(mine, cA, i), b = at(theirs, cB, j), both = a != null && b != null;
        push(i0, i, j0, j, both ? a - a0 : null, both ? b - b0 : null, skipped);
        i0 = i + 1; j0 = j + 1;
        if (both) { a0 = a; b0 = b; skipped = 0; } else skipped++;
      }
    } else {
      const dA = durations(mine.segs, cA, m), dB = durations(theirs.segs, cB, m);
      const clean = (doc, c, d, i) => i === 0 || at(doc, c, i - 1) != null ? d[i] : null;
      for (const [i, j] of pairs) push(i, i, j, j, clean(mine, cA, dA, i), clean(theirs, cB, dB, j));
    }
    const end = (doc, c) => at(doc, c, doc.segs.length - 1);
    const you = end(mine, cA), them = end(theirs, cB);
    const sob = total(mine.segs.map(s => s.gold[m])), theirSob = total(theirs.segs.map(s => s.gold[m]));
    const byGroup = Object.keys(mine.groups).map(Number).map(gid => {
      const own = rows.filter(r => r.gid === gid);
      const sum = f => total(own.map(r => r[f]).filter(v => v != null));
      return { gid, name: mine.groups[gid].name || 'Unnamed group', loss: sum('loss'), goldGap: sum('goldGap') };
    }).filter(g => g.loss != null || g.goldGap != null);
    return {
      rows, ordered, byGroup, you, them, behind: minus(you, them), sob, theirSob,
      comparison: cA, theirComparison: cB,
      unmatched: links.filter(j => j < 0).length, theirUnmatched: theirs.segs.length - new Set(pairs.map(p => p[1])).size,
    };
  }

  // ---------- checks ----------
  function problems(doc) {
    const out = [];
    for (const m of METHODS) {
      let prev = null;
      doc.segs.forEach((s, i) => {
        const t = s.cmp[PB][m];
        if (t == null) return;
        if (t < 0 || (prev != null && t < prev)) out.push({ id: s.id, text: '“' + s.name + '” has a split time earlier than the split before it.' });
        prev = t;
      });
      // LiveSplit itself lowers a gold that is slower than the PB segment, so point it out.
      const d = durations(doc.segs, PB, m);
      doc.segs.forEach((s, i) => {
        const adjacent = i === 0 || doc.segs[i - 1].cmp[PB][m] != null;
        if (adjacent && d[i] != null && d[i] > 0 && s.gold[m] != null && s.gold[m] > d[i])
          out.push({ id: s.id, text: '“' + s.name + '” has a gold slower than its PB segment. Gold sync can fix it.' });
      });
    }
    for (const g in doc.groups) if (doc.groups[g].unclosed) {
      const s = doc.segs.find(x => x.gid === Number(g));
      out.push({ id: s.id, text: 'The last subsplits have no closing split. Name the group to close it.' });
    }
    return out;
  }

  global.LSS = {
    PB, METHODS, TICKS, parseSpan, formatSpan, parseInput, display, parseXml, serialize, load, save, fullName, plain,
    durations, setSplit, setDuration, setGold, move, groupWith, renameGroup, rename, ungroup, addAfter, remove,
    goldChanges, applyGolds, guessScope, match, comparisons, hasTimes, mainComparison, badComparison,
    importComparison, combine, idClash, autoLinks, groupAsRun, compare, problems,
  };
})(typeof window !== 'undefined' ? window : globalThis);
