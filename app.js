(function () {
  'use strict';
  const L = window.LSS, $ = id => document.getElementById(id);
  const files = [];       // {doc, undo:[], redo:[], saved:doc}
  let cur = -1, selected = new Set(), lastPick = null, drag = null, toastTimer, comparing = false;

  const el = (tag, props, ...kids) => {
    const n = Object.assign(document.createElement(tag), props || {});
    n.append(...kids);
    return n;
  };
  const file = () => files[cur];
  const method = () => $('method').value;
  const view = () => {     // the comparison on screen
    const f = file(), all = L.comparisons(f.doc);
    return f.view && all.includes(f.view) ? f.view : L.mainComparison(f.doc, method());
  };
  function toast(msg, ms) {
    (document.querySelector('dialog[open]') || document.body).append($('toast'));   // keep it above an open dialog
    $('toast').textContent = msg; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms || 4000);
  }
  function commit(doc) {
    const f = file();
    if (doc === f.doc) return;
    f.undo.push(f.doc); f.redo = []; f.doc = doc;
    if (f.undo.length > 200) f.undo.shift();
    render();
  }
  function step(from, to) {
    const f = file();
    if (!f || !f[from].length) return;
    f[to].push(f.doc); f.doc = f[from].pop(); render();
  }

  // ---------- loading ----------
  function addDoc(doc, unsaved) {
    files.push({ doc, undo: [], redo: [], saved: unsaved ? null : doc });
    if (document.querySelector('dialog[open]') || comparing) { if (cur < 0) show(0); else render(); filesAdded(); } else show(files.length - 1);
  }
  function show(i) {
    cur = i; selected.clear(); lastPick = null;
    if (file()) {
      const has = m => file().doc.segs.some(s => s.gold[m] != null || Object.values(s.cmp).some(c => c[m] != null));
      $('method').hidden = !has('GameTime');
      $('method').value = !has('RealTime') && has('GameTime') ? 'GameTime' : 'RealTime';
    }
    render();
  }
  function loadText(text, name) {
    const dom = new DOMParser().parseFromString(text.replace(/^﻿/, ''), 'application/xml');
    if (dom.querySelector('parsererror')) throw new Error('This file is not valid XML.');
    addDoc(L.load(text, name));
  }
  async function loadFiles(list) {
    for (const f of list) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        loadText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), f.name);
      } catch (e) { toast(f.name + ': ' + (e instanceof TypeError ? 'This file is not UTF-8 text.' : e.message), 8000); }
    }
  }
  $('openBtn').onclick = $('openBtn2').onclick = () => $('picker').click();
  $('picker').onchange = e => { loadFiles([...e.target.files]).then(() => { e.target.value = ''; }); };
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add('dragfile'); } });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragfile'); });
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); document.body.classList.remove('dragfile'); loadFiles([...e.dataTransfer.files]);
  });
  $('sampleBtn').onclick = () => {
    const rows = [['Forest', 65, 62], ['-Cave entrance', 140, 70], ['-Crystal room', 226, 85], ['{Cave}Cave boss', 301, 72], ['Tower', 420, 115], ['Finale', 480, 58]];
    const t = s => '<RealTime>' + L.formatSpan(s * L.TICKS) + '</RealTime>';
    loadText('<?xml version="1.0" encoding="UTF-8"?>\n<Run version="1.7.0">\n  <GameName>Example game</GameName>\n  <CategoryName>Any%</CategoryName>\n  <AttemptCount>1</AttemptCount>\n  <AttemptHistory />\n  <Segments>' +
      rows.map(r => '\n    <Segment>\n      <Name>' + r[0] + '</Name>\n      <Icon />\n      <SplitTimes>\n        <SplitTime name="Personal Best">' + t(r[1]) + '</SplitTime>\n      </SplitTimes>\n      <BestSegmentTime>' + t(r[2]) + '</BestSegmentTime>\n      <SegmentHistory />\n    </Segment>').join('') +
      '\n  </Segments>\n  <AutoSplitterSettings />\n</Run>', 'Example run.lss');
  };

  // ---------- rendering ----------
  function render() {
    const f = file();
    if (files.length < 2) comparing = false;
    $('drop').hidden = !!f; $('editor').hidden = !f || comparing; $('compare').hidden = !comparing; $('exportBtn').hidden = comparing;
    $('exportBtn').disabled = !f; $('cmpBtn').disabled = files.length < 2;
    if (!f) return;
    const doc = f.doc, m = method(), vc = view(), focus = document.activeElement && document.activeElement.dataset.fid;
    const ids = new Set(doc.segs.map(s => s.id));
    selected = new Set([...selected].filter(id => ids.has(id)));

    $('tabs').replaceChildren(...files.map((x, i) => {
      const t = el('div', { className: 'tab' });
      if (i === cur) t.dataset.on = '1';
      const close = el('button', { textContent: '×', title: 'Close this file' });
      close.setAttribute('aria-label', 'Close ' + x.doc.fileName);
      close.onclick = () => closeFile(i, close);
      t.append(el('button', { textContent: (x.doc !== x.saved ? '• ' : '') + x.doc.fileName, title: x.doc.fileName, onclick: () => { comparing = false; show(i); } }), close);
      return t;
    }));
    $('game').value = doc.game; $('category').value = doc.category;
    $('stats').textContent = doc.segs.length + ' splits, ' + (doc.attempts || 0) + ' attempts';
    const all = L.comparisons(doc);
    $('view').hidden = all.length < 2;
    $('view').replaceChildren(...all.map(c => el('option', { value: c, textContent: c })));
    $('view').value = vc;
    $('undoBtn').disabled = !f.undo.length; $('redoBtn').disabled = !f.redo.length;
    syncSelection();

    const probs = L.problems(doc);
    $('problems').hidden = !probs.length;
    $('problems').firstElementChild.textContent = probs.length + (probs.length === 1 ? ' thing to check' : ' things to check');
    $('problems').lastElementChild.replaceChildren(...probs.map(p => el('div', {}, el('button', {
      textContent: p.text, onclick: () => document.querySelector('[data-id="' + p.id + '"]').scrollIntoView({ block: 'center' })
    }))));

    const durs = L.durations(doc.segs, vc, m);
    const head = el('div', { className: 'row th' }, el('span'), el('span'), el('span'), el('span', { textContent: 'Name' }),
      el('span', { className: 'n', textContent: 'Split time' }), el('span', { className: 'n', textContent: 'Segment' }), el('span', { className: 'n', textContent: 'Gold' }), el('span'));
    const rows = [head];
    let end = 0;              // last known split time before this row
    doc.segs.forEach((s, i) => {
      const prev = doc.segs[i - 1], g = doc.groups[s.gid];
      if (g && (!prev || prev.gid !== s.gid)) rows.push(groupRow(doc, s.gid, end, m, vc));
      const t = at(s, vc, m);
      if (t != null) end = t;
      const adjacent = i === 0 || at(doc.segs[i - 1], vc, m) != null;
      rows.push(segRow(s, i, !!g, durs[i], m, adjacent, vc));
    });
    $('list').replaceChildren(...rows);
    if (focus) { const n = document.querySelector('[data-fid="' + focus + '"]'); if (n) n.focus(); }
  }

  const at = (s, c, m) => s.cmp[c] ? s.cmp[c][m] : null;
  function timeInput(cls, value, label, fid, apply) {
    const inp = el('input', { type: 'text', className: 'n ' + cls, value: L.display(value), placeholder: '–', spellcheck: false });
    inp.setAttribute('aria-label', label); inp.dataset.fid = fid;
    let shown = inp.value;
    inp.onfocus = () => { if (!inp.classList.contains('bad')) shown = inp.value = L.display(value, true); inp.select(); };
    inp.onblur = e => {
      if (inp.value === shown) { inp.value = L.display(value); return; }
      const t = L.parseInput(inp.value);
      if (t === undefined) { inp.classList.add('bad'); toast('Type a time like 1:39.02 or 12:30, or leave it blank.'); return; }
      apply(t); refocus(e);
    };
    keys(inp, () => { inp.value = shown; inp.classList.remove('bad'); });
    return inp;
  }
  // The list is redrawn after an edit, so move focus to the new copy of where it was going.
  function refocus(e) {
    const fid = e.relatedTarget && e.relatedTarget.dataset.fid, n = fid && document.querySelector("[data-fid=\"" + fid + "\"]");
    if (n) setTimeout(() => n.focus());
  }
  function keys(inp, revert) {
    inp.onkeydown = e => {
      if (e.key === 'Enter') inp.blur();
      if (e.key === 'Escape') { revert(); inp.blur(); }
    };
  }
  function textInput(value, label, fid, apply) {
    const inp = el('input', { type: 'text', value, spellcheck: false });
    inp.setAttribute('aria-label', label); inp.dataset.fid = fid;
    inp.onblur = e => { if (inp.value !== value) { apply(inp.value); refocus(e); } };
    keys(inp, () => { inp.value = value; });
    return inp;
  }
  function grip(label) {
    const g = el('span', { className: 'grip', textContent: '⠿', title: label });
    return g;
  }
  function segRow(s, i, sub, dur, m, adjacent, vc) {
    const isGold = adjacent && dur != null && s.gold[m] != null && dur <= s.gold[m];
    const row = el('div', { className: 'row' + (sub ? ' sub' : '') + (isGold ? ' isgold' : '') + (selected.has(s.id) ? ' sel' : '') });
    row.dataset.id = s.id;
    const box = el('input', { type: 'checkbox', checked: selected.has(s.id) });
    box.setAttribute('aria-label', 'Select ' + s.name);
    box.onclick = e => pick(i, box.checked, e.shiftKey);
    const cell = el('span', { className: 'name' }, textInput(s.name.trim(), 'Split name', 'n' + s.id, v => commit(L.rename(file().doc, i, v))));
    const shift = () => $('shift').checked;
    const g = grip('Drag to move');
    g.onpointerdown = e => startDrag(e, selected.has(s.id) ? [...selected] : [s.id], false);
    const x = el('button', { className: 'x', textContent: '×', title: 'Delete this split', onclick: () => del([s.id]) });
    x.setAttribute('aria-label', 'Delete ' + s.name);
    row.append(g, box, el('span', { className: 'num', textContent: i + 1 }), cell,
      timeInput('', at(s, vc, m), 'Split time', 'p' + s.id, t => commit(L.setSplit(file().doc, i, t, m, shift(), vc))),
      timeInput('seg', dur, 'Segment time', 's' + s.id, t => commit(L.setDuration(file().doc, i, t, m, shift(), vc))),
      timeInput('gold', s.gold[m], 'Gold', 'g' + s.id, t => commit(L.setGold(file().doc, i, t, m))), x);
    dropTarget(row, e => {
      const y = (e.clientY - row.getBoundingClientRect().top) / row.offsetHeight;
      return y < .28 ? 'before' : y > .72 ? 'after' : 'on';
    }, where => {
      const doc = file().doc, next = doc.segs[i + 1];
      if (drag.whole) {        // a whole group only lands between other groups
        let at = doc.segs.findIndex(k => k.id === s.id);
        const same = k => s.gid && doc.segs[k] && doc.segs[k].gid === s.gid;
        if (drag.ids.includes(s.id)) return;
        if (where === 'before') while (same(at - 1)) at--; else { while (same(at + 1)) at++; at++; }
        return commit(L.move(doc, drag.ids, doc.segs[at] ? doc.segs[at].id : null, null, true));
      }
      if (where === 'on') {
        const [d, gid] = L.groupWith(doc, drag.ids, s.id);
        commit(d);
        if (gid && !s.gid) focusGroup(gid);
      } else commit(L.move(doc, drag.ids, where === 'before' ? s.id : next ? next.id : null, s.gid));
    });
    return row;
  }
  function groupRow(doc, gid, start, m, vc) {
    const mem = doc.segs.filter(s => s.gid === gid), lastT = at(mem[mem.length - 1], vc, m);
    const golds = mem.map(s => s.gold[m]);
    const row = el('div', { className: 'row head' });
    const g = grip('Drag the whole group');
    g.onpointerdown = e => startDrag(e, mem.map(s => s.id), true);
    const box = el('input', { type: 'checkbox', checked: mem.every(s => selected.has(s.id)) });
    box.setAttribute('aria-label', 'Select the whole group');
    box.onclick = () => { mem.forEach(s => box.checked ? selected.add(s.id) : selected.delete(s.id)); render(); };
    const name = textInput(doc.groups[gid].name, 'Group name', 'G' + gid, v => commit(L.renameGroup(file().doc, gid, v)));
    name.placeholder = 'Unnamed group';
    const un = el('button', { className: 'x', textContent: '⤫', title: 'Ungroup', onclick: () => commit(L.ungroup(file().doc, gid)) });
    un.setAttribute('aria-label', 'Ungroup');
    row.append(g, box, el('span'), el('span', { className: 'name' }, name),
      el('span', { className: 'n', textContent: L.display(lastT) }),
      el('span', { className: 'n', textContent: lastT == null ? '' : L.display(lastT - start) }),
      el('span', { className: 'n gold', textContent: golds.includes(null) ? '' : L.display(golds.reduce((a, b) => a + b, 0)) }), un);
    dropTarget(row, e => (e.clientY - row.getBoundingClientRect().top) / row.offsetHeight < .4 ? 'before' : 'on', where => {
      if (drag.ids.includes(mem[0].id) && drag.whole) return;
      if (where === 'before' || drag.whole) commit(L.move(file().doc, drag.ids, mem[0].id, null, drag.whole));
      else commit(L.groupWith(file().doc, drag.ids.filter(id => id !== mem[mem.length - 1].id), mem[mem.length - 1].id)[0]);
    });
    return row;
  }
  function focusGroup(gid) {
    const n = document.querySelector('[data-fid="G' + gid + '"]');
    if (n) { n.focus(); n.select(); }
  }

  // ---------- drag (pointer events, so it works with mouse, pen and touch) ----------
  const order = ids => file().doc.segs.map(s => s.id).filter(id => ids.includes(id));
  let target = null;         // {node, where}
  function startDrag(e, ids, whole) {
    if (e.button) return;
    e.preventDefault();
    if (document.activeElement) document.activeElement.blur();   // apply an edit in progress
    const sx = e.clientX, sy = e.clientY;
    let x = sx, y = sy, frame = 0;
    const find = () => {
      clearMarks(); target = null;
      const hit = document.elementFromPoint(x, y), node = hit && hit.closest('[data-drop]');
      if (!node) return;
      target = { node, where: node.dropSpec.where({ clientY: y }) };
      node.classList.add('drop-' + target.where);
    };
    const tick = () => {
      const edge = 70, dy = y < edge + 50 ? y - edge - 50 : y > innerHeight - edge ? y - innerHeight + edge : 0;
      if (dy) { scrollBy(0, dy / 5); find(); }
      frame = requestAnimationFrame(tick);
    };
    const moveTo = ev => {
      x = ev.clientX; y = ev.clientY;
      if (!drag) {
        if (Math.hypot(x - sx, y - sy) < 4) return;
        drag = { ids: order(ids), whole };
        document.body.classList.add('dragging-split');
        drag.ids.forEach(id => { const r = document.querySelector('[data-id="' + id + '"]'); if (r) r.classList.add('dragging'); });
        frame = requestAnimationFrame(tick);
      }
      find();
    };
    const stop = drop => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', moveTo); removeEventListener('pointerup', up);
      removeEventListener('pointercancel', cancel); removeEventListener('keydown', esc, true);
      document.body.classList.remove('dragging-split');
      document.querySelectorAll('.dragging').forEach(r => r.classList.remove('dragging'));
      clearMarks();
      if (drop && drag && target) target.node.dropSpec.act(target.where);
      drag = target = null;
    };
    const up = ev => { if (drag) { x = ev.clientX; y = ev.clientY; find(); } stop(true); };
    const cancel = () => stop(false);
    const esc = ev => { if (ev.key === 'Escape') stop(false); };
    addEventListener('pointermove', moveTo); addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel); addEventListener('keydown', esc, true);
  }
  const clearMarks = () => document.querySelectorAll('.drop-before,.drop-after,.drop-on').forEach(r => r.classList.remove('drop-before', 'drop-after', 'drop-on'));
  function dropTarget(node, where, act) {
    node.dataset.drop = ''; node.dropSpec = { where, act };
  }
  dropTarget($('tail'), () => 'before', () => commit(L.move(file().doc, drag.ids, null, null, drag.whole)));

  // ---------- selection and toolbar ----------
  function pick(i, on, range) {
    const segs = file().doc.segs;
    const a = range && lastPick != null ? Math.min(lastPick, i) : i, b = range && lastPick != null ? Math.max(lastPick, i) : i;
    for (let k = a; k <= b && k < segs.length; k++) on ? selected.add(segs[k].id) : selected.delete(segs[k].id);
    lastPick = i; render();
  }
  function syncSelection() {
    $('groupBtn').disabled = selected.size < 2; $('deleteBtn').disabled = !selected.size;
  }
  const chosen = () => file().doc.segs.filter(s => selected.has(s.id)).map(s => s.id);
  function del(ids) {
    if (ids.length >= file().doc.segs.length) return toast('A run needs at least one split.');
    const n = ids.length;
    commit(L.remove(file().doc, ids, $('shift').checked));
    toast('Deleted ' + n + (n === 1 ? ' split. ' : ' splits. ') + ($('shift').checked ? 'Later splits moved earlier.' : 'The next segment absorbed the time.'));
  }
  $('undoBtn').onclick = () => step('undo', 'redo');
  $('redoBtn').onclick = () => step('redo', 'undo');
  $('deleteBtn').onclick = () => del(chosen());
  $('groupBtn').onclick = () => {
    const ids = chosen(), doc = file().doc;
    // Start from the first pick, pulled out of any group it is in, so this always makes a new group.
    const first = doc.segs.find(s => s.id === ids[0]);
    let d = doc;
    if (first.gid) {
      const mem = doc.segs.filter(s => s.gid === first.gid);
      const after = doc.segs[doc.segs.indexOf(mem[mem.length - 1]) + 1];
      d = L.move(doc, ids, after ? after.id : null, null);
    }
    const [done, gid] = L.groupWith(d, ids.slice(1), ids[0]);
    commit(done); focusGroup(gid);
  };
  $('addBtn').onclick = () => {
    const doc = file().doc, ids = chosen();
    const at = ids.length ? doc.segs.findIndex(s => s.id === ids[ids.length - 1]) : doc.segs.length - 1;
    const [d, id] = L.addAfter(doc, at, 'New split');
    commit(d);
    const n = document.querySelector('[data-fid="n' + id + '"]'); n.focus(); n.select();
  };
  $('method').onchange = render;
  $('view').onchange = e => { file().view = e.target.value; render(); };
  $('game').onchange = e => commit({ ...file().doc, game: e.target.value });
  $('category').onchange = e => commit({ ...file().doc, category: e.target.value });
  addEventListener('keydown', e => {
    if (!file() || comparing || document.querySelector('dialog[open]')) return;
    const typing = e.target.matches('input[type=text], textarea');
    if ((e.ctrlKey || e.metaKey) && !typing && /^[zy]$/i.test(e.key)) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) step('redo', 'undo'); else step('undo', 'redo');
    }
    if (e.altKey && /^Arrow(Up|Down)$/.test(e.key) && selected.size) {
      e.preventDefault();
      const doc = file().doc, ids = chosen(), idx = ids.map(id => doc.segs.findIndex(s => s.id === id));
      const t = e.key === 'ArrowUp' ? doc.segs[idx[0] - 1] : doc.segs[idx[idx.length - 1] + 1];
      if (!t) return;
      const next = doc.segs[doc.segs.indexOf(t) + 1];
      commit(L.move(doc, ids, e.key === 'ArrowUp' ? t.id : next ? next.id : null, t.gid));
    }
  });
  function closeFile(i, btn) {
    const f = files[i];
    if (f.doc !== f.saved && btn.textContent !== 'Discard?') {
      btn.textContent = 'Discard?'; return toast('This file has changes you haven’t exported. Click again to close it.');
    }
    files.splice(i, 1);
    show(Math.min(i < cur ? cur - 1 : cur, files.length - 1));
  }
  addEventListener('beforeunload', e => { if (files.some(f => f.doc !== f.saved)) e.preventDefault(); });

  // ---------- export ----------
  $('exportBtn').onclick = () => {
    if (document.activeElement) document.activeElement.blur();
    const f = file(), out = L.save(f.doc);
    const dom = new DOMParser().parseFromString(out.replace(/^﻿/, ''), 'application/xml');
    if (dom.querySelector('parsererror') || L.load(out, 'check').segs.length !== f.doc.segs.length)
      return toast('Export stopped: the result did not read back correctly. Nothing was saved.', 9000);
    const url = URL.createObjectURL(new Blob([out], { type: 'application/octet-stream' }));
    const a = el('a', { href: url, download: f.doc.fileName.replace(/(\.lss)?$/i, '') + (f.doc.merged ? '' : ' (edited)') + '.lss' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    f.saved = f.doc; render();
    const n = L.problems(f.doc).length;
    toast('Exported ' + a.download + (n ? '. ' + n + ' things to check are listed above the splits.' : ''));
  };

  // ---------- picking other files as sources ----------
  /** Rows of "tick a file, choose which part of this run it covers". Returns a reader. */
  function sourceRows(box, title, extra, on, changed) {
    const doc = file().doc, rows = [];
    box.replaceChildren(el('legend', { textContent: title }), ...extra);
    files.forEach((x, i) => {
      if (i === cur) return;
      const old = on.get(x), tick = el('input', { type: 'checkbox', checked: old ? old.on : on.start, onchange: changed });
      const scope = el('select', { onchange: changed }, el('option', { value: '', textContent: 'Match against the whole run' }),
        ...Object.keys(doc.groups).map(g => el('option', { value: g, textContent: 'Only in ' + (doc.groups[g].name || 'the unnamed group') })));
      scope.setAttribute('aria-label', 'Where ' + x.doc.fileName + ' belongs');
      const guess = L.guessScope(doc, x.doc);
      scope.value = old ? old.scope : guess == null ? '' : guess;
      scope.hidden = !Object.keys(doc.groups).length;
      box.append(el('div', { className: 'src' }, el('label', { className: 'check' }, tick, x.doc.fileName), scope));
      rows.push({ x, tick, scope });
    });
    if (files.length < 2) box.append(el('p', { className: 'dim', textContent: 'No other files are open. Add files to use them here.' }));
    return {
      picked: () => rows.filter(r => r.tick.checked).map(r => ({ label: r.x.doc.fileName, doc: r.x.doc, gid: r.scope.value ? Number(r.scope.value) : null })),
      state: start => { const s = new Map(rows.map(r => [r.x, { on: r.tick.checked, scope: r.scope.value }])); s.start = start; return s; }
    };
  }
  const fresh = start => { const s = new Map(); s.start = start; return s; };
  document.querySelectorAll('.addFiles').forEach(b => { b.onclick = () => $('picker').click(); });
  /** Called when files are added while a dialog or the comparison is open. */
  function filesAdded() {
    if ($('goldDlg').open) goldRows(goldSrc.state(true));
    if ($('cmpDlg').open) cmpRows(cmpSrc.state(true));
    if ($('mergeDlg').open) { syncMerge(); mergeRows(); }
    if (comparing) fillCompare();
  }

  // ---------- gold sync ----------
  let changes = [], goldSrc, cmpSrc;
  function goldRows(state) {
    const was = v => { const n = $('goldSources').querySelector('[value="' + v + '"]'); return !n || n.checked; };
    const opt = (id, label) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: id, checked: was(id), onchange: preview }), label);
    goldSrc = sourceRows($('goldSources'), 'Take golds from', [opt('history', 'Each split’s own history'), opt('pb', 'PB segments in this file')], state, preview);
    preview();
  }
  $('goldBtn').onclick = () => {
    $('goldReplace').checked = false;
    goldRows(fresh(false)); $('goldDlg').returnValue = ''; $('goldDlg').showModal();
  };
  $('goldReplace').onchange = preview;
  function preview() {
    const on = v => $('goldSources').querySelector('[value="' + v + '"]').checked;
    changes = L.goldChanges(file().doc, { history: on('history'), pb: on('pb'), docs: goldSrc.picked(), replace: $('goldReplace').checked });
    $('goldApply').disabled = !changes.length;
    $('goldApply').textContent = changes.length ? 'Apply ' + changes.length : 'Apply';
    if (!changes.length) return $('goldlist').replaceChildren(el('p', { className: 'dim', style: 'padding:12px', textContent: 'Nothing to change from these sources.' }));
    const body = el('tbody');
    changes.forEach((c, i) => {
      const box = el('input', { type: 'checkbox', checked: true }); box.dataset.i = i;
      box.setAttribute('aria-label', 'Change ' + c.name);
      const game = c.method === 'GameTime' ? ' (game time)' : '';
      body.append(el('tr', {}, el('td', {}, box), ...[c.name + game, L.display(c.old) || 'none', L.display(c.now), c.from].map(t => el('td', { textContent: t }))));
    });
    $('goldlist').replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, ...['', 'Split', 'Gold now', 'New gold', 'From'].map(t => el('th', { textContent: t })))), body));
  }
  $('goldDlg').onclose = () => {
    if ($('goldDlg').returnValue !== 'ok') return;
    const keep = changes.filter((c, i) => $('goldlist').querySelector('[data-i="' + i + '"]').checked);
    if (keep.length) { commit(L.applyGolds(file().doc, keep)); toast('Updated ' + keep.length + (keep.length === 1 ? ' gold.' : ' golds.')); }
  };

  // ---------- add a comparison ----------
  function cmpRows(state) { cmpSrc = sourceRows($('cSources'), 'Use the PBs from', [], state, () => {}); }
  $('addCmpBtn').onclick = () => { cmpRows(fresh(true)); $('cmpDlg').showModal(); };
  $('cGo').onclick = () => {
    const name = $('cName').value.trim(), src = cmpSrc.picked(), doc = file().doc;
    if (L.badComparison(name)) return toast('Pick another name. LiveSplit uses that one itself.');
    if (!src.length) return toast('Tick at least one file.');
    const r = L.importComparison(doc, src, name);
    if (!r.count) return toast('None of those splits match the splits in this file, so nothing was added.', 7000);
    const replaced = L.comparisons(doc).includes(name);
    $('cmpDlg').close(); file().view = name; commit(r.doc);
    toast([(replaced ? 'Updated ' : 'Added ') + '“' + name + '” with times for ' + r.count + ' of ' + doc.segs.length + ' splits.', ...r.warnings].join(' '), r.warnings.length ? 12000 : 5000);
  };

  // ---------- combine ----------
  let items = [];             // {x: file, on, group, after, time}
  function groupNames() {     // game names tell files apart unless two share a game
    const docs = items.filter(i => i.on).map(i => i.x.doc);
    const shared = new Set(docs.map(d => d.game.toLowerCase())).size < docs.length;
    for (const i of items) if (!i.typed) i.group = (shared ? i.x.doc.category : i.x.doc.game) || i.x.doc.fileName.replace(/\.lss$/i, '');
  }
  function mergeDefaults() {
    const docs = items.filter(i => i.on).map(i => i.x.doc), games = new Set(docs.map(d => d.game));
    if (!$('mGame').typed) $('mGame').value = games.size === 1 ? docs[0].game : docs.length ? 'Multi-game' : '';
    if (!$('mC').typed) {
      const stars = docs.map(d => /(\d+)[\s-]*(?:star|shine)/i.exec(d.category));
      $('mC').value = docs.length > 1 && stars.every(Boolean) ? stars.reduce((a, m) => a + Number(m[1]), 0) + ' Stars' : docs.map(d => d.category).filter(Boolean).join(' + ');
    }
    if (!attTyped) document.querySelector('[name=att][value=' + (games.size > 1 ? 'reset' : 'keep') + ']').checked = true;
    mergeWarn();
  }
  let attTyped = false;
  function preset() {
    const on = items.filter(i => i.on);
    if (on.length !== 2) return toast('Tick exactly two files, Mario first, to use the 242 Stars names.');
    on.forEach((i, k) => { i.typed = true; i.group = k ? '120 Luigi' : '120 Mario'; i.after = k ? '' : 'Mario -> Luigi'; i.time = k ? '' : '12:30'; });
    $('mX').value = 'Grand Finale Luigi\nGrand Finale Mario';
    $('mC').value = '242 Stars'; $('mC').typed = true;
    mergeRows();
  }
  function syncMerge() {      // pick up files opened since the dialog was built
    for (const x of files) if (!items.some(i => i.x === x)) items.push({ x, on: true, group: '', after: '', time: '' });
  }
  function mergeRows() {
    groupNames(); mergeDefaults();
    const field = (label, value, set, attrs) => {
      const inp = el('input', { type: 'text', value, ...attrs });
      inp.oninput = () => set(inp.value);
      return el('label', { className: 'field' }, label, inp);
    };
    const lastOn = items.filter(i => i.on).pop();
    $('mList').replaceChildren(...items.map((it, k) => {
      const d = it.x.doc, tick = el('input', { type: 'checkbox', checked: it.on, onchange: e => { it.on = e.target.checked; mergeRows(); } });
      tick.setAttribute('aria-label', 'Include ' + d.fileName);
      const swap = (a, b) => { [items[a], items[b]] = [items[b], items[a]]; mergeRows(); };
      const up = el('button', { type: 'button', textContent: '↑', disabled: !k, onclick: () => swap(k, k - 1) });
      const down = el('button', { type: 'button', textContent: '↓', disabled: k === items.length - 1, onclick: () => swap(k, k + 1) });
      up.setAttribute('aria-label', 'Move ' + d.fileName + ' up'); down.setAttribute('aria-label', 'Move ' + d.fileName + ' down');
      const pb = d.segs[d.segs.length - 1].cmp[L.PB], t = pb.RealTime != null ? pb.RealTime : pb.GameTime;
      const off = !it.on, end = off || it === lastOn;
      return el('div', { className: 'mrow' }, tick, el('span', { className: 'order' }, up, down),
        el('span', { className: 'file' }, d.fileName, el('br'), el('span', { className: 'dim', textContent: d.segs.length + ' splits, ' + (t == null ? 'no final time' : 'PB ' + L.display(t)) })),
        field('Group name', it.group, v => { it.group = v; it.typed = true; }, { disabled: off }),
        field('Split after it', it.after, v => { it.after = v; }, { disabled: end, placeholder: end ? '' : 'none' }),
        field('Its time', it.time, v => { it.time = v; }, { disabled: end, placeholder: end ? '' : '0:00' }));
    }));
    if (!items.length) $('mList').replaceChildren(el('p', { className: 'dim', textContent: 'No files are open yet. Add the files you want to combine.' }));
    $('mGo').textContent = 'Combine' + (items.filter(i => i.on).length > 1 ? ' ' + items.filter(i => i.on).length + ' files' : '');
    const golds = radio('bring') === 'golds';
    $('mTimes').hidden = $('mAtt').hidden = golds;
    $('mCmpField').hidden = radio('dest') !== 'cmp';
  }
  const radio = name => document.querySelector('[name=' + name + ']:checked').value;
  function mergeWarn() {
    const docs = items.filter(i => i.on).map(i => i.x.doc);
    const c = docs.length > 1 ? L.idClash(docs[0], docs.slice(1)) : { maxA: 0, maxB: 0 };
    $('mWarn').hidden = !(radio('att') === 'same' && c.maxB > c.maxA);
    $('mWarn').textContent = 'The other files’ history goes up to attempt ' + c.maxB + ' but the first file only has ' + c.maxA +
      '. Your next runs would reuse those numbers, which can break saving history in LiveSplit. Pick another option.';
  }
  $('mergeBtn').onclick = () => {
    items = []; attTyped = false; $('mGame').typed = $('mC').typed = false; $('mX').value = '';
    // Runs made here by combining are left unticked, so making a second version is easy.
    syncMerge(); items.forEach(i => { i.on = !i.x.doc.merged; });
    const on = items.filter(i => i.on);
    if (on.length === 2 && on.every(i => i.x.doc.segs.length === 121)) preset(); else mergeRows();
    $('mergeDlg').showModal();
  };
  $('mPreset').onclick = preset;
  $('mGame').oninput = $('mC').oninput = e => { e.target.typed = true; };
  document.querySelectorAll('[name=att]').forEach(r => { r.onchange = () => { attTyped = true; mergeWarn(); }; });
  document.querySelectorAll('[name=bring],[name=dest]').forEach(r => { r.onchange = mergeRows; });
  $('mGo').onclick = () => {
    const on = items.filter(i => i.on), bring = radio('bring');
    if (on.length < 2) return toast('Tick at least two files.');
    const list = [];
    for (const i of on) {
      const t = i === on[on.length - 1] ? 0 : L.parseInput(i.time);
      if (t === undefined) return toast('“' + i.time + '” isn’t a time. Type it like 12:30, or leave it blank.');
      if (t && !i.after.trim()) return toast('Name the split after ' + i.group + ', or clear its time.');
      if (!i.group.trim()) return toast('Give every file a group name.');
      list.push({ doc: i.x.doc, group: i.group, after: i.after.trim() && L.plain(i.after), afterTime: t || 0 });
    }
    if (!$('mC').value.trim()) return toast('Fill in the category.');
    const cmp = bring === 'all' && radio('dest') === 'cmp' ? $('mCmp').value.trim() : null;
    if (cmp != null && L.badComparison(cmp)) return toast('Pick another comparison name. LiveSplit uses that one itself.');
    const r = L.combine(list, {
      game: $('mGame').value.trim(), category: $('mC').value.trim(), bring, comparison: cmp, attempts: radio('att'),
      extras: $('mX').value.split('\n').map(x => x.trim()).filter(Boolean).map(L.plain)
    });
    $('mergeDlg').close(); comparing = false; addDoc(r.doc, true);
    toast(['Combined ' + on.length + ' files into ' + r.doc.segs.length + ' splits.', ...r.warnings].join(' '), r.warnings.length ? 10000 : 4000);
  };

  // ---------- compare runs ----------
  let links = [], how = [], linkFor = [], sortBy = 'order';
  const plus = t => t == null ? '–' : (t > 0 ? '+' : t < 0 ? '−' : '') + L.display(Math.abs(t));
  const time = t => L.display(t) || '–';
  $('cmpBtn').onclick = () => { comparing = true; cmpPick = null; fillCompare(); render(); scrollTo(0, 0); };
  $('cmpBack').onclick = () => { comparing = false; render(); };
  let cmpPick = null;         // {mine, theirs}, each {x: file, gid: one group or null}
  const runOf = p => {        // the same object while the file is unchanged, so hand-made matches stay
    if (p.of !== p.x.doc) { p.of = p.x.doc; p.run = p.gid && p.x.doc.groups[p.gid] ? L.groupAsRun(p.x.doc, p.gid) : p.x.doc; }
    return p.run;
  };
  const samePick = (a, b) => a.x === b.x && a.gid === b.gid;
  /** Every whole file, and every group inside one. */
  const choices = () => files.flatMap(x => [{ x, gid: null, label: x.doc.fileName },
    ...Object.keys(x.doc.groups).map(g => ({ x, gid: Number(g), label: '\u00a0\u00a0\u00a0only ' + (x.doc.groups[g].name || 'unnamed group') + ' in ' + x.doc.fileName }))]);
  function fillCompare() {
    const list = choices();
    if (!cmpPick || !files.includes(cmpPick.mine.x) || !files.includes(cmpPick.theirs.x)) {
      const mine = { x: file(), gid: null }, own = mine.x.doc.segs;
      // Best guess at the other run: the most shared split names, then the fewest extra splits.
      const score = p => { const segs = runOf(p).segs; return L.match(own, segs).named * 1000 - Math.abs(segs.length - own.length) - (p.gid ? 0.5 : 0); };
      cmpPick = { mine, theirs: list.filter(p => p.x !== mine.x).map(p => [p, score(p)]).sort((a, b) => b[1] - a[1])[0][0] };
    }
    for (const [id, k] of [['cmpMine', 'mine'], ['cmpTheirs', 'theirs']]) {
      $(id).replaceChildren(...list.map((p, i) => el('option', { value: i, textContent: p.label })));
      $(id).value = list.findIndex(p => samePick(p, cmpPick[k]));
      $(id).onchange = e => {
        const other = k === 'mine' ? 'theirs' : 'mine', p = list[e.target.value];
        if (samePick(cmpPick[other], p)) cmpPick[other] = cmpPick[k];
        cmpPick[k] = p; fillCompare();
      };
    }
    report();
  }
  $('cmpSwap').onclick = () => { cmpPick = { mine: cmpPick.theirs, theirs: cmpPick.mine }; fillCompare(); };

  function rank(title, note, rows, value, detail) {
    const top = rows.filter(r => value(r) > 0).sort((a, b) => value(b) - value(a)).slice(0, 6), max = top.length ? value(top[0]) : 1;
    const box = el('section', { className: 'rank' }, el('h3', { textContent: title }), el('p', { className: 'dim', textContent: note }));
    if (!top.length) box.append(el('p', { textContent: 'None.' }));
    for (const r of top) {
      const bar = el('i', { className: rank.ahead ? 'ahead' : '' }); bar.style.width = Math.max(2, value(r) / max * 100) + '%';
      const name = el('span', { style: 'overflow-wrap:anywhere' }, r.name, el('span', { className: 'sub', textContent: detail(r) }));
      box.append(el('button', { className: 'item', title: 'Show in the table', onclick: () => flash(r.id) }, name,
        el('span', { className: 'track' }, bar), el('span', { className: 'val', textContent: L.display(value(r)) })));
    }
    return box;
  }
  function flash(id) {
    const tr = document.querySelector('[data-cmp="' + id + '"]');
    document.querySelectorAll('tr.flash').forEach(x => x.classList.remove('flash'));
    tr.classList.add('flash'); tr.scrollIntoView({ block: 'center' });
  }
  const other = r => {         // their name for the split, when it differs
    const name = runOf(cmpPick.theirs).segs[r.theirs].name, guess = how[r.to] === 'time';
    return name === r.name && !guess ? '' : el('span', { className: 'sub dim', textContent: (guess ? 'guess: ' : 'theirs: ') + name });
  };
  const covers = r => r.includes ? ', with the ' + (r.includes === 1 ? 'split' : r.includes + ' splits') + ' before it' : '';
  function report() {
    const mine = runOf(cmpPick.mine), theirs = runOf(cmpPick.theirs);
    const both = m => L.hasTimes(mine, L.mainComparison(mine, m), m) && L.hasTimes(theirs, L.mainComparison(theirs, m), m);
    const m = !both('RealTime') && both('GameTime') ? 'GameTime' : 'RealTime';
    if (linkFor[0] !== mine || linkFor[1] !== theirs) {
      ({ links, how } = L.autoLinks(mine, theirs, m, handMap(cmpPick.mine.x, cmpPick.theirs.x)));
      linkFor = [mine, theirs];
    }
    const c = L.compare(mine, theirs, links, m), rows = c.rows, out = [];
    linkRows(mine, theirs, m);
    if (!rows.length) {
      $('links').open = true;
      return $('report').replaceChildren(el('p', { className: 'verdict', textContent: 'None of the split names match.' }), el('p', { textContent: 'Match at least a few splits by hand below, and the comparison will fill in.' }));
    }
    // the short version
    const lost = rows.filter(r => r.loss > 0).sort((a, b) => b.loss - a.loss), sum = l => l.reduce((a, r) => a + r.loss, 0);
    const say = [];
    let head = 'There are no run times to compare, only golds.';
    if (c.behind != null) {
      head = c.behind > 0 ? 'You’re ' + L.display(c.behind) + ' behind.' : c.behind < 0 ? 'You’re ' + L.display(-c.behind) + ' ahead.' : 'The two runs tie.';
      say.push('Your run is ' + L.display(c.you) + ' and theirs is ' + L.display(c.them) + '.');
    } else if (rows.some(r => r.loss != null)) head = 'One of these runs has no final time, so this compares the splits they share.';
    if (lost.length > 3) say.push('Your three biggest losses, ' + lost.slice(0, 3).map(r => r.name).join(', ') + ', are ' + Math.round(sum(lost.slice(0, 3)) / sum(lost) * 100) + '% of the time you lose.');
    if (c.sob != null && c.you != null && c.them != null) {
      say.push('Hitting all your golds would give you ' + L.display(c.sob) + ', saving ' + L.display(Math.max(0, c.you - c.sob)) + '.');
      if (c.behind > 0) say.push(c.sob <= c.them ? 'That beats their run, so you already have the speed and consistency is what’s missing.' : 'That still leaves you ' + L.display(c.sob - c.them) + ' behind, so the rest has to come from faster golds.');
    }
    out.push(el('div', { style: 'display:grid;gap:8px' }, el('p', { className: 'verdict', textContent: head }), say.length ? el('p', { textContent: say.join(' ') }) : ''));
    const notes = [];
    if (c.comparison !== L.PB) notes.push('Your file has no PB, so “' + c.comparison + '” is used.');
    if (c.theirComparison !== L.PB) notes.push('Their file has no PB, so “' + c.theirComparison + '” is used.');
    if (!c.ordered) notes.push('The two runs do these splits in a different order, so each matched split is compared by itself. Splits after a missing time are left blank.');
    const some = (n, who) => n + ' of ' + who + (n === 1 ? ' has' : ' have') + ' no match.';
    if (c.unmatched || c.theirUnmatched) notes.push([c.unmatched ? some(c.unmatched, 'your splits') : '', c.theirUnmatched ? some(c.theirUnmatched, 'their splits') : ''].filter(Boolean).join(' ') + (c.ordered ? ' That time is counted in the next split both runs share.' : ' That time isn’t counted here.'));
    const guesses = how.filter(h => h === 'time').length;
    if (guesses) notes.push(guesses + (guesses === 1 ? ' split was' : ' splits were') + ' lined up by a best guess from split lengths, marked “guess” in the table.');
    if (guesses || c.unmatched || c.theirUnmatched) notes.push('You can fix matches or rename their splits under “Fix the matching” at the bottom.');
    if (mine.category.trim().toLowerCase() !== theirs.category.trim().toLowerCase()) notes.push('These are different categories (' + (mine.category || 'none') + ' and ' + (theirs.category || 'none') + '), so splits with the same name may not cover the same thing.');
    if (notes.length) out.push(el('p', { className: 'dim', textContent: notes.join(' ') }));

    if (c.byGroup.length > 1) {
      const max = Math.max(...c.byGroup.map(g => Math.abs(g.loss || 0)), 1);
      out.push(el('section', { className: 'rank' }, el('h3', { textContent: 'By group' }), ...c.byGroup.map(g => el('div', { className: 'item' },
        el('span', {}, g.name, el('span', { className: 'sub', textContent: g.goldGap == null ? '' : 'golds ' + plus(g.goldGap) })), track(g.loss, max), el('span', { className: 'val', textContent: plus(g.loss) })))));
    }
    const theirGolds = rows.some(r => r.goldGap != null);
    const lists = [
      rank('Where you lose the most', 'Your split against theirs in the two runs.', rows, r => r.loss, r => time(r.you) + ' against ' + time(r.them) + covers(r)),
      theirGolds
        ? rank('Your worst golds', 'Your gold against their gold.', rows, r => r.goldGap, r => time(r.gold) + ' against ' + time(r.theirGold))
        : rank('Your worst golds', 'Their file has no golds, so this is your gold against their run.', rows, r => r.goldVsRun, r => time(r.gold) + ' against ' + time(r.them)),
      rank('Easiest time to save', 'You’ve already done these faster than in your run.', rows, r => r.save, r => 'gold is ' + time(r.gold)),
    ];
    if (rows.some(r => r.swing != null)) lists.push(rank('Least consistent', 'Your usual time (middle of your last 20) against your gold.', rows, r => r.swing, r => 'usually ' + time(r.typical)));
    rank.ahead = true;
    if (rows.some(r => r.loss < 0)) lists.push(rank('Where you’re faster', 'Your split against theirs in the two runs.', rows, r => -r.loss, r => time(r.you) + ' against ' + time(r.them) + covers(r)));
    rank.ahead = false;
    out.push(el('div', { className: 'lists' }, ...lists));

    // every split
    const sorts = { order: ['Run order'], loss: ['Most time lost', r => r.loss], pct: ['Most lost for its length', r => r.them ? r.loss / r.them : null], gold: ['Worst golds', r => theirGolds ? r.goldGap : r.goldVsRun], save: ['Easiest to save', r => r.save] };
    const sel = el('select', { id: 'cmpSort', onchange: e => { sortBy = e.target.value; report(); $('cmpSort').focus(); } }, ...Object.keys(sorts).map(k => el('option', { value: k, textContent: sorts[k][0] })));
    sel.value = sortBy; sel.setAttribute('aria-label', 'Sort splits by');
    const by = sorts[sortBy][1], num = v => v == null ? -Infinity : v;
    const list = by ? [...rows].sort((a, b) => { const x = num(by(a)), y = num(by(b)); return x === y ? 0 : y > x ? 1 : -1; }) : rows;
    const max = Math.max(...rows.map(r => Math.abs(r.loss || 0)), 1);
    const td = t => el('td', { className: 'n', textContent: t });
    const body = el('tbody', {}, ...list.map(r => {
      const pct = r.them && r.loss != null ? Math.round(r.loss / r.them * 100) : null;
      const tr = el('tr', { title: r.name + ': ' + plus(r.loss) + (pct == null ? '' : ' (' + (pct > 0 ? '+' : '') + pct + '%)') },
        el('td', {}, r.name, other(r), r.includes && r.you != null ? el('span', { className: 'dim', textContent: ' (time covers' + covers(r).replace(', with', '') + ')' }) : ''), td(time(r.you)), td(time(r.them)), td(plus(r.loss)), el('td', { className: 'bar-cell' }, track(r.loss, max)), td(time(r.gold)), td(time(r.theirGold)), td(plus(r.goldGap)));
      tr.dataset.cmp = r.id;
      return tr;
    }));
    out.push(el('div', { className: 'bar' }, el('h3', { textContent: 'Every split' }), el('span', { className: 'push' }), sel),
      el('div', { className: 'scroll' }, el('table', { className: 'cmp' }, el('thead', {}, el('tr', {}, ...['Split', 'You', 'Them', 'Difference', '', 'Your gold', 'Their gold', 'Gold difference'].map(t => el('th', { textContent: t })))), body)));
    $('report').replaceChildren(...out);
  }
  function track(v, max) {
    const t = el('span', { className: 'track mid' });
    if (v) { const i = el('i', { className: v < 0 ? 'ahead' : '' }); i.style.width = Math.max(1, Math.abs(v) / max * 50) + '%'; t.append(i); }
    return t;
  }
  const HOW = { name: 'Same name', similar: 'Similar name', time: 'Guess from split lengths', end: 'Last split of both', hand: 'Set by you' };
  /** Matches picked by hand, kept per pair of files so renames and other fixes don't lose them. */
  function setByHand(mineId, theirId) {
    const a = handMap(cmpPick.mine.x, cmpPick.theirs.x), b = handMap(cmpPick.theirs.x, cmpPick.mine.x);
    for (const [k, v] of a) if (theirId != null && v === theirId) a.delete(k);
    for (const [k, v] of b) if (v === mineId) b.delete(k);
    a.set(mineId, theirId);
    if (theirId != null) b.set(theirId, mineId);
  }
  const hands = new Map();
  function handMap(x, y) {
    if (!hands.has(x)) hands.set(x, new Map());
    if (!hands.get(x).has(y)) hands.get(x).set(y, new Map());
    return hands.get(x).get(y);
  }
  /** Rename splits in their file. names: [[id, new name]] */
  function renameTheirs(names) {
    const x = cmpPick.theirs.x;
    let doc = x.doc;
    for (const [id, name] of names) {
      const i = doc.segs.findIndex(s => s.id === id);
      if (name.trim() && L.plain(name) !== doc.segs[i].name) doc = L.rename(doc, i, name);
    }
    if (doc === x.doc) return 0;
    x.undo.push(x.doc); x.redo = []; x.doc = doc;
    (x.renames = x.renames || []).push(doc);
    render(); report();
    return names.length;
  }
  $('renameUndo').onclick = () => {
    const x = cmpPick.theirs.x;
    if (!x.renames || !x.undo.length || x.renames[x.renames.length - 1] !== x.doc) return;
    x.renames.pop(); x.redo.push(x.doc); x.doc = x.undo.pop();
    render(); report();
  };
  $('useMine').onclick = () => {
    const mine = runOf(cmpPick.mine), theirs = runOf(cmpPick.theirs);
    const list = links.map((j, i) => [i, j]).filter(([i, j]) => j >= 0 && theirs.segs[j].name !== mine.segs[i].name);
    renameTheirs(list.map(([i, j]) => [theirs.segs[j].id, mine.segs[i].name]));
    toast('Renamed ' + list.length + (list.length === 1 ? ' split' : ' splits') + ' in ' + cmpPick.theirs.x.doc.fileName + ' to match yours.');
  };
  $('handClear').onclick = () => {
    const { mine, theirs } = cmpPick;
    handMap(mine.x, theirs.x).clear(); handMap(theirs.x, mine.x).clear();
    linkFor = []; report();
  };
  function linkRows(mine, theirs, m) {
    const x = cmpPick.theirs.x;
    $('renameUndo').hidden = !(x.renames && x.renames.length && x.renames[x.renames.length - 1] === x.doc);
    $('useMine').disabled = !links.some((j, i) => j >= 0 && theirs.segs[j].name !== mine.segs[i].name);
    $('handClear').hidden = !handMap(cmpPick.mine.x, x).size;
    if (!$('links').open) return $('linkRows').replaceChildren();
    const lens = d => L.durations(d.segs, L.mainComparison(d, m), m), dA = lens(mine), dB = lens(theirs);
    const long = (s, d) => d != null ? L.display(d) : s.gold[m] != null ? L.display(s.gold[m]) + ' gold' : 'no time';
    const opts = document.createDocumentFragment();
    opts.append(el('option', { value: -1, textContent: 'No match' }), ...theirs.segs.map((s, j) => el('option', { value: j, textContent: (j + 1) + '. ' + s.name + '  (' + long(s, dB[j]) + ')' })));
    const refocus = fid => { const n = $('linkRows').querySelector('[data-lid="' + fid + '"]'); if (n) n.focus(); };
    const renamer = j => {
      const s = theirs.segs[j], inp = el('input', { type: 'text', value: s.name, spellcheck: false });
      inp.dataset.lid = 'r' + s.id;
      inp.setAttribute('aria-label', 'Rename their split ' + s.name);
      keys(inp, () => { inp.value = s.name; });
      inp.onblur = e => {
        if (!inp.value.trim()) { inp.value = s.name; return; }
        if (inp.value === s.name) return;
        const next = e.relatedTarget && e.relatedTarget.dataset.lid;
        renameTheirs([[s.id, inp.value]]);
        if (next) refocus(next);
      };
      return inp;
    };
    const rows = mine.segs.map((s, i) => {
      const j = links[i], sel = el('select', {}, opts.cloneNode(true));
      sel.value = j; sel.dataset.lid = 's' + s.id;
      sel.setAttribute('aria-label', 'Their split for ' + s.name);
      sel.onchange = () => {
        const k = Number(sel.value);
        setByHand(s.id, k < 0 ? null : theirs.segs[k].id);
        linkFor = []; report(); refocus('s' + s.id);
      };
      return el('div', { className: 'lrow' + (how[i] === 'time' ? ' guess' : '') },
        el('span', {}, (i + 1) + '. ' + s.name, el('span', { className: 'dim', textContent: '  ' + long(s, dA[i]) })), sel,
        j >= 0 ? renamer(j) : el('span'), el('span', { className: 'tag', textContent: how[i] === 'hand' && j < 0 ? 'Left out by you' : HOW[how[i]] || 'No match' }));
    });
    const left = theirs.segs.map((s, j) => j).filter(j => !links.includes(j));
    $('linkRows').replaceChildren(el('div', { className: 'lrow lhead' }, ...['Your split', 'Their split', 'Rename theirs', 'Matched by'].map(t => el('span', { textContent: t }))), ...rows,
      ...(left.length ? [el('h3', { textContent: 'Their splits with no match' }), ...left.map(j => el('div', { className: 'lrow' }, el('span'), el('span', { className: 'dim', textContent: (j + 1) + '. ' + long(theirs.segs[j], dB[j]) }), renamer(j), el('span')))] : []));
  }
  $('links').ontoggle = () => { if (comparing && $('links').open && !$('linkRows').children.length) report(); };
})();
