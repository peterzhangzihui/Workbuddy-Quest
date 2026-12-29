/* ============================================================
 * Workbuddy Quest · 学院闯关
 * 地图 / 角色 / 场景 / 剧情 / 战斗 / 战利品 / 升级 / 背景音乐
 * 依赖：js/config.js
 * ============================================================ */
(function () {
  'use strict';

  var CFG = window.WQ_CONFIG;
  var TIER = CFG.tierMeta;
  var STORE = 'workbuddy-quest:v3';

  var state = {
    characterId: null,
    scores: {},
    stars: {},
    muted: false,
    seen: {},
    gradSeen: false,
    pos: { x: CFG.world.start.x, y: CFG.world.start.y }
  };

  var ui = {
    region: null,
    stage: 'scene', // scene | battle | ko | runes | loot | defeat
    battle: null,
    dialog: null,
    pickedChar: null
  };

  /* ---------------- 基础工具 ---------------- */
  function el(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function starStr(n) {
    n = Math.max(0, Math.min(3, n || 0));
    return new Array(n + 1).join('★') + new Array(3 - n + 1).join('☆');
  }

  /* ---------------- 存储 ---------------- */
  function loadProgress() {
    try {
      var raw = window.localStorage.getItem(STORE);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (!d) return;
      if (d.characterId) state.characterId = d.characterId;
      if (d.scores) state.scores = d.scores;
      if (d.stars) state.stars = d.stars;
      if (d.seen) state.seen = d.seen;
      state.gradSeen = !!d.gradSeen;
      if (d.pos && typeof d.pos.x === 'number') state.pos = d.pos;
      state.muted = !!d.muted;
    } catch (e) { /* 无存储时按新游戏运行 */ }
  }

  function saveProgress() {
    try {
      window.localStorage.setItem(STORE, JSON.stringify({
        version: 3,
        characterId: state.characterId,
        scores: state.scores,
        stars: state.stars,
        seen: state.seen,
        gradSeen: !!state.gradSeen,
        pos: state.pos,
        muted: state.muted,
        updatedAt: new Date().toISOString()
      }));
    } catch (e) { /* 忽略 */ }
  }

  /* ============================================================
   * 音效 + 背景音乐（WebAudio 合成，无外部资源）
   * ============================================================ */
  var Audio = (function () {
    var ctx = null;
    function ac() {
      if (ctx) return ctx;
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; }
      return ctx;
    }
    function beep(freq, dur, type, vol, delay) {
      if (state.muted) return;
      var c = ac(); if (!c) return;
      var t0 = c.currentTime + (delay || 0);
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.07, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    }

    /* ----- 背景音乐：轻量循环琶音 ----- */
    var bgmTimer = null, bgmNext = 0, bgmStep = 0, bgmTrack = null;
    var TRACKS = {
      title:  { bpm: 60, base: 261.63, seq: [0, 4, 7, 11] },  // C 大调琶音
      map:    { bpm: 74, base: 261.63, seq: [0, 7, 4, 9] },   // 更明快
      battle: { bpm: 96, base: 196.00, seq: [0, 3, 7, 10] }   // G 小调，略紧张
    };
    function tone(seq, i) {
      var ratios = [1, 1.189, 1.335, 1.498, 1.682, 1.782, 1.888, 2, 2.244, 2.52, 2.67, 2.997];
      return ratios[seq[i % seq.length]];
    }
    function bgmNote(freq, t, dur, vol, type) {
      if (state.muted) return;
      var c = ac(); if (!c) return;
      var o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t); o.stop(t + dur + 0.05);
    }
    function bgmSched() {
      if (!bgmTrack) return;
      var c = ac(); if (!c) return;
      var beat = 60 / bgmTrack.bpm;
      while (bgmNext < c.currentTime + 0.6) {
        var s = bgmStep;
        var f = bgmTrack.base * tone(bgmTrack.seq, s);
        var t = bgmNext;
        bgmNote(f, t, beat * 0.9, 0.04, 'triangle');
        if (s % 4 === 0) bgmNote(bgmTrack.base / 2, t, beat * 3.2, 0.03, 'sine'); // 低音铺底
        bgmStep++;
        bgmNext += beat;
      }
    }
    function bgmEnsure() {
      if (!bgmTimer) bgmTimer = setInterval(bgmSched, 60);
    }

    return {
      unlock: function () { var c = ac(); if (c && c.state === 'suspended') c.resume(); },
      click: function () { beep(520, 0.06, 'triangle', 0.05); },
      step: function () { beep(320, 0.05, 'sine', 0.03); },
      enter: function () { beep(280, 0.1, 'sine', 0.045); beep(420, 0.1, 'sine', 0.035, 0.08); },
      hit: function (combo) { var b = 300 + Math.min(combo || 1, 5) * 60; beep(b, 0.09, 'triangle', 0.07); beep(b * 1.5, 0.12, 'triangle', 0.05, 0.06); },
      block: function () { beep(700, 0.07, 'triangle', 0.05); beep(520, 0.09, 'triangle', 0.04, 0.06); },
      hurt: function () { beep(150, 0.18, 'sawtooth', 0.07); },
      rune: function (on) { beep(on ? 780 : 420, 0.05, 'sine', 0.05); },
      ko: function () { beep(220, 0.3, 'sawtooth', 0.08); beep(110, 0.45, 'sawtooth', 0.07, 0.1); beep(70, 0.6, 'square', 0.06, 0.22); },
      loot: function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { beep(f, 0.16, 'triangle', 0.06, i * 0.07); }); },
      win: function () { [523, 659, 784, 1047].forEach(function (f, i) { beep(f, 0.18, 'triangle', 0.07, i * 0.1); }); },
      lose: function () { [420, 320, 220].forEach(function (f, i) { beep(f, 0.18, 'sine', 0.05, i * 0.1); }); },
      star: function (i) { beep(720 + i * 170, 0.13, 'triangle', 0.07, i * 0.12); },
      grad: function () {
        var seq = [523, 659, 784, 1047, 1319, 1568, 1319, 1568, 2093];
        seq.forEach(function (f, i) {
          beep(f, i === seq.length - 1 ? 0.55 : 0.2, 'triangle', 0.075, i * 0.15);
        });
        [262, 330, 392].forEach(function (f) { beep(f, 1.1, 'sine', 0.045, 0.32); });
        [1047, 1319, 1568].forEach(function (f) { beep(f, 0.5, 'triangle', 0.05, 1.45); });
      },
      bgm: function (name) {
        var c = ac(); if (!c) return;
        if (bgmTrack === name) { bgmEnsure(); return; }
        bgmTrack = TRACKS[name] || null;
        bgmNext = c.currentTime + 0.06;
        bgmStep = 0;
        bgmEnsure();
      },
      bgmStop: function () {
        if (bgmTimer) { clearInterval(bgmTimer); bgmTimer = null; }
        bgmTrack = null;
      }
    };
  })();

  /* ---------------- 数据查询 ---------------- */
  function character() {
    for (var i = 0; i < CFG.characters.length; i++) {
      if (CFG.characters[i].id === state.characterId) return CFG.characters[i];
    }
    return null;
  }
  function findLine(lineId) {
    for (var i = 0; i < CFG.lines.length; i++) if (CFG.lines[i].id === lineId) return CFG.lines[i];
    return null;
  }
  function regionById(id) {
    for (var i = 0; i < CFG.world.regions.length; i++) if (CFG.world.regions[i].id === id) return CFG.world.regions[i];
    return null;
  }
  function findLevel(levelId) {
    for (var i = 0; i < CFG.lines.length; i++) {
      var line = CFG.lines[i];
      for (var j = 0; j < line.levels.length; j++) {
        if (line.levels[j].id === levelId) return { line: line, level: line.levels[j], index: j };
      }
    }
    return null;
  }
  function regionLine(region) { return findLine(region.lineId); }
  function clearedOf(region) {
    var line = regionLine(region);
    return line.levels.filter(function (lv) { return isCleared(lv.id); }).length;
  }
  function isCleared(id) { return typeof state.scores[id] === 'number'; }
  function isUnlocked(line, idx) { return idx === 0 || isCleared(line.levels[idx - 1].id); }

  function allLevels() {
    var out = [];
    CFG.lines.forEach(function (line) { line.levels.forEach(function (lv) { out.push({ line: line, level: lv }); }); });
    return out;
  }
  function maxScoreOf(tier) { return CFG.scoring.baseByTier[tier]; }
  function maxTotal() { return allLevels().reduce(function (a, it) { return a + maxScoreOf(it.level.tier); }, 0); }
  function totalScore() {
    return allLevels().reduce(function (a, it) { return a + (isCleared(it.level.id) ? state.scores[it.level.id] : 0); }, 0);
  }
  function totalStars() { return allLevels().reduce(function (a, it) { return a + (state.stars[it.level.id] || 0); }, 0); }
  function clearedCount() { return allLevels().filter(function (it) { return isCleared(it.level.id); }).length; }
  function breadthCount() {
    return CFG.lines.filter(function (line) { return line.levels.some(function (lv) { return isCleared(lv.id); }); }).length;
  }
  function totalXp() {
    return allLevels().reduce(function (a, it) {
      if (!isCleared(it.level.id)) return a;
      return a + Math.round(state.scores[it.level.id] / 10) + (state.stars[it.level.id] || 0) * 10;
    }, 0);
  }
  function playerLevel(xp) { return Math.floor(xp / CFG.leveling.xpPerLevel) + 1; }
  function titleOf(lv) {
    var titles = CFG.leveling.titles;
    for (var i = 0; i < titles.length; i++) if (lv >= titles[i].min) return titles[i].name;
    return titles[titles.length - 1].name;
  }
  function allCleared() { return clearedCount() === allLevels().length; }

  /* ---------------- SVG 生成 ---------------- */
  function avatarSVG(color, accent, cls) {
    return '<svg viewBox="0 0 80 96" class="' + (cls || '') + '" aria-hidden="true">'
      + '<ellipse cx="40" cy="90" rx="20" ry="5" fill="rgba(0,0,0,0.45)"/>'
      + '<path d="M40 32 L62 46 L57 84 Q40 92 23 84 L18 46 Z" fill="' + color + '" opacity="0.92"/>'
      + '<path d="M40 32 L52 39 L40 60 L28 39 Z" fill="' + accent + '" opacity="0.35"/>'
      + '<circle cx="40" cy="24" r="14" fill="' + accent + '"/>'
      + '<circle cx="34.5" cy="24" r="1.9" fill="#0b1220"/>'
      + '<circle cx="45.5" cy="24" r="1.9" fill="#0b1220"/>'
      + '<path d="M35 30 Q40 33 45 30" stroke="#0b1220" stroke-width="1.6" fill="none" stroke-linecap="round"/>'
      + '<path d="M26 18 Q40 4 54 18" stroke="' + color + '" stroke-width="4" fill="none" stroke-linecap="round"/>'
      + '</svg>';
  }

  function guardianSVG(color) {
    return '<svg viewBox="0 0 96 100" aria-hidden="true">'
      + '<ellipse cx="48" cy="92" rx="24" ry="5" fill="rgba(0,0,0,0.45)"/>'
      + '<path d="M48 10 C72 10 84 32 84 52 C84 78 68 90 48 90 C28 90 12 78 12 52 C12 32 24 10 48 10 Z" fill="' + color + '" opacity="0.85"/>'
      + '<path d="M24 18 L18 2 L34 10 Z" fill="' + color + '" opacity="0.7"/>'
      + '<path d="M72 18 L78 2 L62 10 Z" fill="' + color + '" opacity="0.7"/>'
      + '<circle cx="37" cy="46" r="7" fill="#08101d"/>'
      + '<circle cx="61" cy="46" r="7" fill="#08101d"/>'
      + '<circle cx="39" cy="44" r="2.2" fill="#fff" opacity="0.85"/>'
      + '<circle cx="63" cy="44" r="2.2" fill="#fff" opacity="0.85"/>'
      + '<path d="M34 66 Q48 74 62 66" stroke="#08101d" stroke-width="4" fill="none" stroke-linecap="round"/>'
      + '</svg>';
  }

  function buildingSVG(kind, color) {
    var glow = '<ellipse cx="0" cy="-40" rx="62" ry="52" fill="' + color + '" opacity="0.14"/>';
    var base = '<rect x="-56" y="-64" width="112" height="64" rx="8" fill="#16263f" stroke="' + color + '" stroke-width="1.5" stroke-opacity="0.9"/>';
    var roof = '', extra = '';
    if (kind === 'hall') {
      roof = '<polygon points="0,-110 -66,-64 66,-64" fill="' + color + '" fill-opacity="0.5" stroke="' + color + '" stroke-opacity="0.95"/>';
      extra = '<rect x="-13" y="-34" width="26" height="34" rx="3" fill="' + color + '" fill-opacity="0.8"/>'
        + '<rect x="-42" y="-46" width="18" height="14" rx="2" fill="' + color + '" fill-opacity="0.6"/>'
        + '<rect x="24" y="-46" width="18" height="14" rx="2" fill="' + color + '" fill-opacity="0.6"/>';
    } else if (kind === 'library') {
      roof = '<path d="M-42,-64 Q0,-120 42,-64 Z" fill="' + color + '" fill-opacity="0.5" stroke="' + color + '" stroke-opacity="0.95"/>';
      extra = '<rect x="-40" y="-52" width="80" height="8" rx="2" fill="' + color + '" fill-opacity="0.55"/>'
        + '<rect x="-40" y="-38" width="80" height="8" rx="2" fill="' + color + '" fill-opacity="0.55"/>'
        + '<rect x="-40" y="-24" width="80" height="8" rx="2" fill="' + color + '" fill-opacity="0.55"/>';
    } else if (kind === 'workshop') {
      roof = '<polygon points="-56,-64 56,-64 40,-94 -40,-94" fill="' + color + '" fill-opacity="0.5" stroke="' + color + '" stroke-opacity="0.95"/>';
      extra = '<circle cx="0" cy="-112" r="16" fill="none" stroke="' + color + '" stroke-width="5" stroke-dasharray="6 5"/>'
        + '<circle cx="0" cy="-112" r="5" fill="' + color + '"/>'
        + '<rect x="-38" y="-52" width="16" height="16" rx="2" fill="' + color + '" fill-opacity="0.6"/>'
        + '<rect x="22" y="-52" width="16" height="16" rx="2" fill="' + color + '" fill-opacity="0.6"/>';
    } else {
      roof = '<path d="M-58,-64 Q0,-126 58,-64 Z" fill="' + color + '" fill-opacity="0.5" stroke="' + color + '" stroke-opacity="0.95"/>';
      extra = '<line x1="0" y1="-124" x2="0" y2="-142" stroke="' + color + '" stroke-width="3"/>'
        + '<polygon points="0,-142 24,-134 0,-126" fill="' + color + '"/>'
        + '<path d="M-30,-64 L-30,-20 Q0,-4 30,-20 L30,-64 Z" fill="' + color + '" fill-opacity="0.4" stroke="' + color + '" stroke-opacity="0.8"/>';
    }
    return glow + base + roof + extra;
  }

  function chestSVG(color) {
    return '<svg viewBox="0 0 120 100" class="chest-svg" aria-hidden="true">'
      + '<rect x="14" y="46" width="92" height="42" rx="8" fill="#5a3a16" stroke="' + color + '" stroke-opacity="0.55"/>'
      + '<rect x="14" y="46" width="92" height="18" fill="#704a1e"/>'
      + '<path class="chest-lid" d="M14 46 Q60 18 106 46 Z" fill="#8a5a22" stroke="' + color + '" stroke-opacity="0.55"/>'
      + '<rect x="54" y="40" width="12" height="18" rx="3" fill="' + color + '"/>'
      + '<circle cx="60" cy="60" r="4" fill="#2a1604"/>'
      + '</svg>';
  }

  // 场景装饰 → 背景图文件名
  function decorImage(decor) {
    var map = { hall: 'scene-hall.jpg', library: 'scene-library.jpg', workshop: 'scene-workshop.jpg', stage: 'scene-theater.jpg' };
    return 'assets/' + (map[decor] || 'scene-hall.jpg');
  }

  /* ---------------- 毕业勋章 / 徽章 SVG ---------------- */
  function medalSVG(color) {
    return '<svg viewBox="0 0 180 220" class="grad-medal-svg" aria-hidden="true">'
      + '<defs>'
      + '<radialGradient id="medalGold" cx="36%" cy="28%" r="80%">'
      + '<stop offset="0%" stop-color="#fff6cf"/><stop offset="38%" stop-color="#ffd34d"/>'
      + '<stop offset="76%" stop-color="#e29a1a"/><stop offset="100%" stop-color="#a8640a"/>'
      + '</radialGradient>'
      + '</defs>'
      + '<path d="M56 4 L80 4 L93 76 L72 82 Z" fill="' + color + '"/>'
      + '<path d="M124 4 L100 4 L87 76 L108 82 Z" fill="' + color + '" opacity="0.7"/>'
      + '<circle cx="90" cy="136" r="68" fill="url(#medalGold)" stroke="#fff1bd" stroke-width="3"/>'
      + '<circle cx="90" cy="136" r="56" fill="none" stroke="#b9770f" stroke-width="2.5" opacity="0.75"/>'
      + '<path d="M48 164 Q34 138 50 110" fill="none" stroke="#8a5608" stroke-width="4" stroke-linecap="round" opacity="0.75"/>'
      + '<path d="M132 164 Q146 138 130 110" fill="none" stroke="#8a5608" stroke-width="4" stroke-linecap="round" opacity="0.75"/>'
      + '<polygon points="90,94 100,122 130,123 106,141 115,170 90,153 65,170 74,141 50,123 80,122" fill="#fff8de" stroke="#b9770f" stroke-width="2"/>'
      + '</svg>';
  }

  function badgeSVG(color) {
    return '<svg viewBox="0 0 64 64" class="badge-svg" aria-hidden="true">'
      + '<circle cx="32" cy="32" r="29" fill="#0d1526" stroke="' + color + '" stroke-width="3"/>'
      + '<circle cx="32" cy="32" r="21" fill="' + color + '" opacity="0.24"/>'
      + '<polygon points="32,14 37,26 50,27 40,35 43,48 32,41 21,48 24,35 14,27 27,26" fill="' + color + '"/>'
      + '</svg>';
  }

  function hudMedalSVG() {
    return '<svg viewBox="0 0 28 28" class="hud-medal-svg" aria-hidden="true">'
      + '<path d="M9 2 L14 2 L15 9 L11 10 Z" fill="#4f8cff"/>'
      + '<path d="M19 2 L14 2 L13 9 L17 10 Z" fill="#4f8cff" opacity="0.7"/>'
      + '<circle cx="14" cy="17" r="9.5" fill="#ffc53d" stroke="#fff1bd" stroke-width="1.6"/>'
      + '<polygon points="14,11 15.8,15.4 20.5,15.7 17,18.7 18.1,23.3 14,20.8 9.9,23.3 11,18.7 7.5,15.7 12.2,15.4" fill="#fff8de"/>'
      + '</svg>';
  }

  /* ---------------- 屏幕切换 ---------------- */
  function showScreen(name) {
    el('screen-title').hidden = name !== 'title';
    el('screen-select').hidden = name !== 'select';
    el('screen-map').hidden = name !== 'map';
    window.scrollTo(0, 0);
  }

  /* ---------------- 标题屏 ---------------- */
  function renderTitle() {
    el('title-sub').textContent = CFG.world.tagline;
    el('title-foot').textContent = CFG.meta.contentNotice;
    var hasSave = !!state.characterId;
    el('btn-continue').hidden = !hasSave;
    if (hasSave) {
      var ch = character();
      el('btn-continue').textContent = '继续：' + (ch ? ch.name : '见习生') + ' · Lv.' + playerLevel(totalXp());
    }
    el('btn-start').textContent = hasSave ? '重新开始' : '开始冒险';
  }

  /* ---------------- 选择角色 ---------------- */
  function renderSelect() {
    if (!ui.pickedChar) {
      var reco = CFG.characters.filter(function (c) { return c.recommended; })[0];
      ui.pickedChar = (reco || CFG.characters[0]).id;
    }
    el('chars').innerHTML = CFG.characters.map(function (c) {
      var on = ui.pickedChar === c.id;
      return '<button type="button" class="char-card' + (on ? ' is-picked' : '') + '" data-char="' + c.id + '" style="--cc:' + c.color + '">'
        + (c.recommended ? '<span class="badge-reco">推荐新手</span>' : '')
        + '<div class="char-art">' + avatarSVG(c.color, c.accent, 'char-svg') + '</div>'
        + '<div class="char-info">'
        + '<span class="char-style">' + esc(c.style) + '</span>'
        + '<span class="char-name">' + esc(c.name) + '</span>'
        + '<span class="char-perk" style="color:' + c.color + '">' + esc(c.perk) + '</span>'
        + '<span class="char-desc">' + esc(c.desc) + '</span>'
        + '</div>'
        + '</button>';
    }).join('');
    el('btn-enter-school').disabled = !ui.pickedChar;
  }

  /* ---------------- 世界地图 ---------------- */
  function statusText(region) {
    var n = clearedOf(region);
    if (n === 0) return '未挑战';
    if (n < regionLine(region).levels.length) return n + ' / ' + regionLine(region).levels.length;
    return '已通关';
  }

  function mapSVG() {
    var W = 1000, H = 700;
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="worldmap" preserveAspectRatio="xMidYMid meet">';
    svg += '<defs>'
      + '<radialGradient id="ground" cx="50%" cy="46%" r="68%">'
      + '<stop offset="0%" stop-color="#16233c"/><stop offset="100%" stop-color="#070d18"/>'
      + '</radialGradient>'
      + '<linearGradient id="portalGrad" x1="0" y1="1" x2="0" y2="0">'
      + '<stop offset="0%" stop-color="#4f8cff"/><stop offset="100%" stop-color="#a06bff"/>'
      + '</linearGradient>'
      + '</defs>'
      + '<rect width="' + W + '" height="' + H + '" fill="rgba(6,11,22,0.66)"/>';

    var grid = '<g class="grid" stroke="#1b2740" stroke-width="1" opacity="0.55">';
    for (var gx = 100; gx < W; gx += 100) grid += '<line x1="' + gx + '" y1="0" x2="' + gx + '" y2="' + H + '"/>';
    for (var gy = 100; gy < H; gy += 100) grid += '<line x1="0" y1="' + gy + '" x2="' + W + '" y2="' + gy + '"/>';
    grid += '</g>';
    svg += grid;

    CFG.world.regions.forEach(function (r) {
      var line = regionLine(r);
      var on = clearedOf(r) > 0;
      svg += '<line class="road' + (on ? ' is-on' : '') + '" x1="' + CFG.world.start.x + '" y1="' + CFG.world.start.y
        + '" x2="' + r.x + '" y2="' + r.y + '" stroke="' + (on ? line.color : '#5b8be0') + '" stroke-width="5" stroke-linecap="round"/>';
    });

    var done = clearedCount();
    var total = allLevels().length;
    var portalReady = done >= total;
    svg += '<g class="portal' + (portalReady ? ' is-ready' : '') + '"' + (portalReady ? ' data-graduation="1"' : '') + ' transform="translate(' + CFG.world.start.x + ',' + CFG.world.start.y + ')">'
      + '<circle class="portal-hit" r="58" fill="transparent"/>'
      + '<circle class="portal-core" r="46" fill="url(#portalGrad)" opacity="' + (portalReady ? 0.9 : 0.35) + '"/>'
      + '<circle r="46" fill="none" stroke="#7fa7ff" stroke-opacity="0.6" stroke-dasharray="6 6"/>'
      + '<text y="-62" text-anchor="middle" class="portal-name">' + esc(CFG.world.portal.name) + '</text>'
      + '<text y="6" text-anchor="middle" class="portal-count">' + done + ' / ' + total + '</text>'
      + (portalReady ? '<text y="74" text-anchor="middle" class="portal-tip">点击开启毕业典礼</text>' : '')
      + '</g>';

    CFG.world.regions.forEach(function (r) {
      var line = regionLine(r);
      var n = clearedOf(r);
      svg += '<g class="region' + (n > 0 ? ' is-lit' : '') + '" data-region="' + r.id + '" transform="translate(' + r.x + ',' + r.y + ')">'
        + '<rect class="region-hit" x="-78" y="-150" width="156" height="212" fill="transparent"/>'
        + buildingSVG(r.building, line.color)
        + '<text class="region-name" y="24" text-anchor="middle">' + esc(r.name) + '</text>'
        + '<text class="region-status" y="44" text-anchor="middle">' + esc(statusText(r)) + '</text>'
        + '</g>';
    });

    var ch = character();
    var color = ch ? ch.color : '#4f8cff';
    var accent = ch ? ch.accent : '#9dc0ff';
    svg += '<g id="player-token" class="token" style="transform: translate(' + state.pos.x + 'px,' + state.pos.y + 'px)">'
      + '<ellipse cx="0" cy="6" rx="17" ry="5.5" fill="rgba(0,0,0,0.5)"/>'
      + '<path d="M-13,-26 L0,-15 L13,-26 L11,-2 Q0,4 -11,-2 Z" fill="' + color + '"/>'
      + '<circle cx="0" cy="-35" r="10" fill="' + accent + '"/>'
      + '<circle cx="-3.6" cy="-36" r="1.6" fill="#0b1220"/>'
      + '<circle cx="3.6" cy="-36" r="1.6" fill="#0b1220"/>'
      + '<circle cx="0" cy="-46" r="2.2" fill="#fff" opacity="0.5"/>'
      + '</g>';

    svg += '</svg>';
    return svg;
  }

  function renderMap() {
    var ch = character();
    var xp = totalXp();
    var lv = playerLevel(xp);
    var into = xp % CFG.leveling.xpPerLevel;

    el('hud-avatar').innerHTML = ch ? avatarSVG(ch.color, ch.accent, 'hud-svg') : '';
    el('hud-name').textContent = ch ? ch.name : '见习生';
    el('hud-lv').textContent = 'Lv.' + lv;
    el('hud-title').textContent = titleOf(lv);
    el('hud-passive').textContent = ch ? ch.perk : '';
    el('stat-score').textContent = totalScore();
    el('stat-score-max').textContent = '/ ' + maxTotal();
    el('stat-cleared').textContent = clearedCount();
    el('stat-cleared-max').textContent = '/ ' + allLevels().length;
    el('stat-stars').textContent = totalStars();
    el('stat-stars-max').textContent = '/ ' + (allLevels().length * 3);
    el('stat-breadth').textContent = breadthCount();
    el('stat-breadth-max').textContent = '/ ' + CFG.lines.length;
    el('xp-level').textContent = 'Lv.' + lv;
    el('xp-fill').style.width = (into / CFG.leveling.xpPerLevel * 100) + '%';
    el('xp-text').textContent = into + ' / ' + CFG.leveling.xpPerLevel + ' XP';
    el('btn-sound').textContent = state.muted ? '声音：关' : '声音：开';

    el('map-title').textContent = CFG.world.name;
    el('map-tagline').textContent = CFG.world.tagline;
    el('map-canvas').innerHTML = mapSVG();

    var graduated = allCleared();
    el('btn-medal').hidden = !graduated;
    if (graduated) {
      el('btn-medal').innerHTML = hudMedalSVG() + '<span>' + esc(CFG.world.graduation.badgeName) + '</span>';
    }

    // 首次达成全通：自动播放毕业典礼
    if (graduated && !state.gradSeen) {
      state.gradSeen = true;
      saveProgress();
      setTimeout(function () {
        if (!el('graduation').hidden) return;
        openGraduation();
      }, 650);
    }
  }

  function moveTokenTo(x, y) {
    state.pos = { x: x, y: y };
    var token = el('player-token');
    if (token) token.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    saveProgress();
  }

  /* ---------------- 场景 ---------------- */
  function openRegion(regionId) {
    var r = regionById(regionId);
    if (!r) return;
    Audio.unlock();
    Audio.step();
    moveTokenTo(r.x, r.y + 92);
    ui.region = regionId;
    ui.stage = 'scene';
    var seen = !!state.seen[regionId];
    ui.dialog = { lines: seen ? [r.clearLine || '再来一次，把流程走顺。'] : r.intro.slice(), i: 0 };
    if (!seen) {
      state.seen[regionId] = true;
      saveProgress();
    }
    setTimeout(function () {
      el('overlay').hidden = false;
      document.body.classList.add('playing');
      Audio.enter();
      renderPanel();
    }, 620);
  }

  function sceneHTML(r) {
    var line = regionLine(r);
    var n = clearedOf(r);
    var dlg = ui.dialog || { lines: [], i: 0 };
    var text = dlg.lines[dlg.i] || '';
    var isLast = dlg.i >= dlg.lines.length - 1;

    var floors = line.levels.map(function (lv, i) {
      var cleared = isCleared(lv.id);
      var open = isUnlocked(line, i);
      var cls = cleared ? 'is-cleared' : (open ? 'is-open' : 'is-locked');
      var stateText = cleared
        ? starStr(state.stars[lv.id]) + ' ' + state.scores[lv.id] + ' 分'
        : (open ? '可挑战' : '未解锁');
      return '<button type="button" class="floor ' + cls + '" data-level="' + lv.id + '"' + (open ? '' : ' disabled') + '>'
        + '<span class="floor-tier">' + TIER[lv.tier].name + ' · ' + TIER[lv.tier].code + '</span>'
        + '<span class="floor-name">' + esc(lv.title) + '</span>'
        + '<span class="floor-state">' + esc(stateText) + '</span>'
        + '</button>';
    }).join('');

    return '<div class="scene" style="--rc:' + line.color + '">'
      + '<header class="panel-head">'
      + '<button type="button" class="chip-btn" data-action="close">返回地图</button>'
      + '<div class="panel-title">'
      + '<span class="pt-name">' + esc(r.name) + '</span>'
      + '<span class="pt-sep">/</span>'
      + '<span class="pt-sub">' + esc(line.name) + '</span>'
      + '</div>'
      + '<span class="chip-btn is-static">守卫 · ' + esc(r.guardian.name) + '</span>'
      + '</header>'
      + '<div class="scene-art" style="background-image:url(\'' + decorImage(r.decor) + '\')">'
      + '<div class="art-tint"></div>'
      + '<div class="art-vignette"></div>'
      + '<div class="art-rays"></div>'
      + '<div class="art-particles"></div>'
      + '<div class="npc">'
      + '<div class="npc-art">' + avatarSVG(line.color, '#dfe9ff', 'npc-svg') + '</div>'
      + '<span class="npc-name">' + esc(r.npc.name) + '</span>'
      + '</div>'
      + '<div class="bubble">'
      + '<p class="bubble-text">' + esc(text) + '</p>'
      + '<div class="bubble-foot">'
      + '<span class="bubble-step">' + (dlg.i + 1) + ' / ' + dlg.lines.length + '</span>'
      + '<button type="button" class="chip-btn" data-action="dialog">' + (isLast ? '开始挑战' : '继续') + '</button>'
      + '</div>'
      + '</div>'
      + '</div>'
      + '<div class="floors">' + floors + '</div>'
      + '</div>';
  }

  /* ---------------- 战斗 ---------------- */
  function startBattle(levelId) {
    var f = findLevel(levelId);
    if (!f) return;
    var line = f.line;
    var r = null;
    for (var i = 0; i < CFG.world.regions.length; i++) if (CFG.world.regions[i].lineId === line.id) r = CFG.world.regions[i];
    var ch = character();
    var bonus = (ch && ch.bonus) ? ch.bonus : {};
    var maxHearts = CFG.battle.baseHearts + (bonus.hearts || 0);

    ui.battle = {
      levelId: levelId,
      regionId: r ? r.id : null,
      lineColor: line.color,
      enemyName: r ? r.guardian.name : '守卫',
      enemyMax: f.level.choices.length * CFG.battle.enemyHpPerQuestion,
      enemyHp: f.level.choices.length * CFG.battle.enemyHpPerQuestion,
      hearts: maxHearts,
      maxHearts: maxHearts,
      shield: bonus.shield || 0,
      qIndex: 0,
      correct: 0,
      combo: 0,
      picked: null,
      locked: false,
      blocked: false,
      runes: {},
      result: null
    };
    ui.stage = 'battle';
    Audio.unlock();
    Audio.enter();
    Audio.bgm('battle');
    renderPanel();
  }

  function floatText(containerSel, text, cls) {
    var c = qs(containerSel);
    if (!c) return;
    var n = document.createElement('div');
    n.className = 'float-text ' + (cls || '');
    n.textContent = text;
    c.appendChild(n);
    setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 950);
  }

  function shake() {
    var root = qs('.battle');
    if (!root) return;
    root.classList.add('is-shake');
    setTimeout(function () { root.classList.remove('is-shake'); }, 420);
  }

  function flash(sel, cls) {
    var n = qs(sel);
    if (!n) return;
    n.classList.add(cls);
    setTimeout(function () { n.classList.remove(cls); }, 480);
  }

  function renderBattle() {
    var b = ui.battle;
    var f = findLevel(b.levelId);
    var lv = f.level;
    var q = lv.choices[b.qIndex];
    var ch = character();
    var locked = b.locked;
    var ok = locked && b.picked === q.answer;

    var hearts = '';
    for (var i = 0; i < b.maxHearts; i++) {
      hearts += '<span class="heart' + (i < b.hearts ? '' : ' is-empty') + '">♥</span>';
    }

    var options = q.options.map(function (text, oi) {
      var cls = 'opt';
      if (locked) {
        if (oi === q.answer) cls += ' is-right';
        else if (oi === b.picked) cls += ' is-wrong';
        else cls += ' is-dim';
      }
      return '<button type="button" class="' + cls + '" data-opt="' + oi + '"' + (locked ? ' disabled' : '') + '>'
        + '<span class="opt-key">' + (oi + 1) + '</span>'
        + '<span class="opt-text">' + esc(text) + '</span>'
        + '</button>';
    }).join('');

    var feedback = '';
    if (locked) {
      var tag = ok ? '命中' : (b.blocked ? '护甲挡下' : '被反击');
      feedback = '<div class="explain ' + (ok ? 'is-ok' : 'is-bad') + '">'
        + '<span class="explain-tag">' + tag + '</span>'
        + '<span class="explain-text"><b>正确答案：' + (q.answer + 1) + '. ' + esc(q.options[q.answer]) + '</b><br>'
        + esc(q.explain) + '</span>'
        + '</div>';
    }

    var enemyDead = b.enemyHp <= 0;
    var nextLabel = enemyDead ? '击倒守卫' : (b.qIndex + 1 < lv.choices.length ? '下一招' : '收招');

    el('panel').innerHTML = '<div class="battle" style="--rc:' + b.lineColor + '">'
      + '<header class="panel-head">'
      + '<button type="button" class="chip-btn" data-action="close">撤退</button>'
      + '<div class="panel-title">'
      + '<span class="pt-name">' + esc(lv.title) + '</span>'
      + '<span class="pt-sep">/</span>'
      + '<span class="pt-sub">第 ' + (b.qIndex + 1) + ' / ' + lv.choices.length + ' 招</span>'
      + '</div>'
      + '<div class="head-right">'
      + (b.combo >= 2 ? '<span class="combo-badge">连击 x' + b.combo + '</span>' : '')
      + '<span class="chip-btn is-static">' + (b.shield > 0 ? '护甲 ' + b.shield : '无护甲') + '</span>'
      + '</div>'
      + '</header>'
      + '<div class="arena">'
      + '<div class="fighter enemy' + (enemyDead ? ' is-down' : '') + '">'
      + '<div class="fighter-art">' + guardianSVG(b.lineColor) + '</div>'
      + '<div class="fighter-meta">'
      + '<span class="fighter-name">' + esc(b.enemyName) + '</span>'
      + '<div class="hpbar"><i style="width:' + Math.max(0, b.enemyHp / b.enemyMax * 100) + '%"></i></div>'
      + '</div>'
      + '</div>'
      + '<span class="vs">VS</span>'
      + '<div class="fighter me">'
      + '<div class="fighter-meta is-end">'
      + '<span class="fighter-name">' + esc(ch ? ch.name : '见习生') + '</span>'
      + '<div class="hearts">' + hearts + '</div>'
      + '</div>'
      + '<div class="fighter-art">' + avatarSVG(ch ? ch.color : '#4f8cff', ch ? ch.accent : '#9dc0ff', 'me-svg') + '</div>'
      + '</div>'
      + '</div>'
      + '<div class="battle-body">'
      + '<p class="q-text">' + esc(q.q) + '</p>'
      + '<div class="options">' + options + '</div>'
      + feedback
      + '</div>'
      + '<footer class="battle-foot">'
      + '<span class="tip">' + (locked
        ? (ok ? '命中！守卫掉 1 血' : (b.blocked ? '护甲替你挡下' : '被反击，掉 1 颗心'))
        : '点选项出招 · 键盘 1-' + q.options.length) + '</span>'
      + '<button type="button" class="btn-primary"' + (locked ? '' : ' hidden') + ' data-action="next">' + nextLabel + '</button>'
      + '</footer>'
      + '</div>';
  }

  function answer(oi) {
    var b = ui.battle;
    if (!b || ui.stage !== 'battle' || b.locked) return;
    var lv = findLevel(b.levelId).level;
    var q = lv.choices[b.qIndex];
    b.picked = oi;
    b.locked = true;
    b.blocked = false;

    if (oi === q.answer) {
      b.correct += 1;
      b.combo += 1;
      b.enemyHp = Math.max(0, b.enemyHp - CFG.battle.enemyHpPerQuestion);
      Audio.hit(b.combo);
      floatText('.fighter.enemy', '命中 -1', 'is-hit');
      flash('.fighter.enemy', 'is-hit');
      flash('.arena', 'is-impact');
    } else if (b.shield > 0) {
      b.shield -= 1;
      b.blocked = true;
      b.combo = 0;
      Audio.block();
      floatText('.fighter.me', '护甲挡下', 'is-block');
      flash('.fighter.me', 'is-block');
    } else {
      b.hearts = Math.max(0, b.hearts - 1);
      b.combo = 0;
      Audio.hurt();
      shake();
      floatText('.fighter.me', '-1 ♥', 'is-hurt');
      flash('.fighter.me', 'is-hurt');
    }
    renderBattle();

    if (b.hearts <= 0) {
      Audio.lose();
      setTimeout(function () {
        ui.stage = 'defeat';
        renderPanel();
      }, 800);
      return;
    }
    if (b.enemyHp <= 0) {
      Audio.ko();
      ui.stage = 'ko';
      renderPanel();
      setTimeout(function () {
        if (ui.stage !== 'ko') return;
        ui.stage = 'runes';
        renderPanel();
      }, 1600);
    }
  }

  function battleNext() {
    var b = ui.battle;
    if (!b) return;
    var lv = findLevel(b.levelId).level;
    if (b.enemyHp <= 0) {
      Audio.win();
      ui.stage = 'runes';
      renderPanel();
      return;
    }
    if (b.qIndex + 1 < lv.choices.length) {
      b.qIndex += 1;
      b.picked = null;
      b.locked = false;
      b.blocked = false;
      Audio.click();
      renderPanel();
      return;
    }
    Audio.lose();
    ui.stage = 'defeat';
    renderPanel();
  }

  /* ---------- KO 画面 ---------- */
  function renderKO() {
    var b = ui.battle;
    var r = regionById(b.regionId);
    el('panel').innerHTML = '<div class="ko" style="--rc:' + b.lineColor + '">'
      + '<div class="ko-guardian">' + guardianSVG(b.lineColor) + '</div>'
      + '<div class="ko-ring"><span class="ko-text">KO</span></div>'
      + '<p class="ko-sub">' + esc(b.enemyName) + ' 倒下了</p>'
      + (r ? '<p class="ko-tip">' + esc(r.clearLine) + '</p>' : '')
      + '</div>';
  }

  /* ---------- 技能铭文 ---------- */
  function renderRunes() {
    var b = ui.battle;
    var lv = findLevel(b.levelId).level;
    var items = lv.selfCheck.items;
    var lit = Object.keys(b.runes).filter(function (k) { return b.runes[k]; }).length;
    var need = Math.ceil(CFG.scoring.passRule.selfCheckRate * items.length - 1e-9);

    var tiles = items.map(function (text, i) {
      var on = !!b.runes[i];
      return '<button type="button" class="rune' + (on ? ' is-on' : '') + '" data-rune="' + i + '">'
        + '<span class="rune-mark">' + (on ? '✓' : (i + 1)) + '</span>'
        + '<span class="rune-text">' + esc(text) + '</span>'
        + '</button>';
    }).join('');

    el('panel').innerHTML = '<div class="runes" style="--rc:' + b.lineColor + '">'
      + '<header class="panel-head">'
      + '<span class="chip-btn is-static">守卫已击倒</span>'
      + '<div class="panel-title"><span class="pt-name">点亮你做到的</span></div>'
      + '<span class="chip-btn is-static">' + lit + ' / ' + items.length + '</span>'
      + '</header>'
      + '<p class="runes-q">' + esc(lv.selfCheck.q) + '</p>'
      + '<div class="rune-grid">' + tiles + '</div>'
      + '<footer class="battle-foot">'
      + '<span class="tip">至少点亮 ' + need + ' 项，才能带走这一层的战利品</span>'
      + '<button type="button" class="btn-primary btn-loot" data-action="settle">开启战利品</button>'
      + '</footer>'
      + '</div>';
  }

  function toggleRune(i) {
    var b = ui.battle;
    if (!b || ui.stage !== 'runes') return;
    b.runes[i] = !b.runes[i];
    Audio.rune(!!b.runes[i]);
    renderRunes();
  }

  /* ---------- 结算 + 战利品 ---------- */
  function settle() {
    var b = ui.battle;
    var f = findLevel(b.levelId);
    var lv = f.level;
    var max = maxScoreOf(lv.tier);
    var itemCount = lv.selfCheck.items.length;
    var lit = Object.keys(b.runes).filter(function (k) { return b.runes[k]; }).length;
    var selfRate = lit / itemCount;
    var need = Math.ceil(CFG.scoring.passRule.selfCheckRate * itemCount - 1e-9);
    var pass = lit >= need;
    var starCount = pass ? (CFG.battle.runeStars[lit] || 0) : 0;
    var score = Math.round(max * (CFG.scoring.weights.choice * 1 + CFG.scoring.weights.selfCheck * selfRate));

    var ch = character();
    var xpRate = (ch && ch.bonus && ch.bonus.xpRate) ? ch.bonus.xpRate : 1;
    var xpBefore = totalXp();
    var lvBefore = playerLevel(xpBefore);
    var gained = 0;

    if (pass) {
      var prevScore = state.scores[lv.id];
      var prevStars = state.stars[lv.id] || 0;
      state.scores[lv.id] = prevScore === undefined ? score : Math.max(prevScore, score);
      state.stars[lv.id] = Math.max(prevStars, starCount);
      var xpAfterLevel = Math.round(state.scores[lv.id] / 10) + state.stars[lv.id] * 10;
      gained = Math.max(0, Math.round(xpAfterLevel * xpRate) - (prevScore === undefined ? 0 : Math.round(prevScore / 10) + prevStars * 10));
      saveProgress();
    }

    b.result = {
      pass: pass,
      score: score,
      max: max,
      stars: starCount,
      lit: lit,
      itemCount: itemCount,
      best: isCleared(lv.id) ? state.scores[lv.id] : score,
      gained: gained,
      lvBefore: lvBefore,
      lvAfter: playerLevel(xpBefore + gained),
      nextLevelId: f.line.levels[f.index + 1] ? f.line.levels[f.index + 1].id : null,
      nextLevelTitle: f.line.levels[f.index + 1] ? f.line.levels[f.index + 1].title : '',
      final: pass && allCleared()
    };
    ui.stage = 'loot';
    renderPanel();
  }

  function renderLoot() {
    var b = ui.battle;
    var r = b.result;
    var stars = '';
    for (var i = 0; i < 3; i++) {
      stars += '<span class="bstar' + (i < r.stars ? ' is-on' : '') + '" style="animation-delay:' + (0.5 + i * 0.16) + 's">★</span>';
    }

    var primary = r.pass && r.final
      ? '<button type="button" class="btn-primary btn-lg btn-grad" data-action="graduate">参加毕业典礼</button>'
      : (r.pass && r.nextLevelId
        ? '<button type="button" class="btn-primary" data-action="next-level" data-next="' + r.nextLevelId + '">下一层 · ' + esc(r.nextLevelTitle) + '</button>'
        : '<button type="button" class="btn-primary" data-action="close">返回地图</button>');
    var secondary = r.pass && r.final
      ? '<button type="button" class="chip-btn" data-action="close">返回地图</button>'
      : (r.pass && r.nextLevelId
        ? '<button type="button" class="chip-btn" data-action="close">回到学舍</button>'
        : '<button type="button" class="chip-btn" data-action="retry">再打一次</button>');

    el('panel').innerHTML = '<div class="loot ' + (r.pass ? 'is-pass' : 'is-fail') + '" style="--rc:' + b.lineColor + '">'
      + '<div class="loot-stage">'
      + '<div class="chest ' + (r.pass ? 'is-open' : 'is-closed') + '">' + chestSVG(b.lineColor) + '</div>'
      + '<div class="spark spark-a"></div><div class="spark spark-b"></div><div class="spark spark-c"></div>'
      + '</div>'
      + '<div class="bstars">' + stars + '</div>'
      + '<h2 class="loot-title">' + (r.pass ? '战利品到手' : '还差一点') + '</h2>'
      + '<div class="result-grid">'
      + '<div class="cell"><span class="cell-label">本层得分</span><span class="cell-value is-pop">' + r.score + '<i> / ' + r.max + '</i></span></div>'
      + '<div class="cell"><span class="cell-label">铭文点亮</span><span class="cell-value is-pop" style="animation-delay:0.12s">' + r.lit + '<i> / ' + r.itemCount + '</i></span></div>'
      + '<div class="cell"><span class="cell-label">经验</span><span class="cell-value is-pop" style="animation-delay:0.24s">+' + r.gained + '<i> XP</i></span></div>'
      + '</div>'
      + (r.lvAfter > r.lvBefore
        ? '<p class="levelup">升级 Lv.' + r.lvBefore + ' → <b>Lv.' + r.lvAfter + '</b> · ' + titleOf(r.lvAfter) + '</p>'
        : '')
      + '<p class="loot-note">' + (r.pass
        ? (r.final ? '全部十二层试炼通关，毕业典礼已就绪。' : '进度已自动保存。')
        : '至少点亮 ' + Math.ceil(CFG.scoring.passRule.selfCheckRate * r.itemCount) + ' 项铭文才能通过。') + '</p>'
      + '<div class="result-actions">' + primary + secondary + '</div>'
      + '</div>';

    if (r.pass) {
      Audio.loot();
      for (var k = 0; k < r.stars; k++) {
        (function (idx) { setTimeout(function () { Audio.star(idx); }, 500 + idx * 160); })(k);
      }
    }
  }

  function renderDefeat() {
    var b = ui.battle;
    el('panel').innerHTML = '<div class="defeat" style="--rc:' + b.lineColor + '">'
      + '<div class="defeat-hearts">♥</div>'
      + '<h2 class="loot-title">心用完了</h2>'
      + '<p class="loot-note">被击退了。不会扣掉已有进度，看一遍解析再打一次。</p>'
      + '<div class="result-actions">'
      + '<button type="button" class="btn-primary" data-action="retry">再打一次</button>'
      + '<button type="button" class="chip-btn" data-action="close">回到学舍</button>'
      + '</div>'
      + '</div>';
  }

  /* ---------------- 毕业典礼 ---------------- */
  function openGraduation() {
    var g = CFG.world.graduation;
    var ch = character();
    var xp = totalXp();
    var lv = playerLevel(xp);
    var colors = ['#ffc53d', '#ff8a3d', '#4f8cff', '#31d68f', '#b06cf5', '#fff4c8'];
    var confetti = '';
    for (var i = 0; i < 42; i++) {
      var c = colors[i % colors.length];
      confetti += '<i class="confetti-piece" style="left:' + (Math.random() * 100).toFixed(1) + '%;background:' + c
        + ';width:' + (5 + Math.random() * 7).toFixed(1) + 'px;height:' + (9 + Math.random() * 8).toFixed(1) + 'px;'
        + 'animation-delay:' + (Math.random() * 3.2).toFixed(2) + 's;animation-duration:' + (3.6 + Math.random() * 3).toFixed(2) + 's"></i>';
    }

    var lineBadges = CFG.lines.map(function (line, idx) {
      return '<div class="gbadge" style="--bc:' + line.color + ';animation-delay:' + (0.85 + idx * 0.12) + 's">'
        + badgeSVG(line.color)
        + '<span class="gbadge-name">' + esc(line.name) + '</span>'
        + '</div>';
    }).join('');

    var chColor = ch ? ch.color : '#4f8cff';

    el('graduation').innerHTML = '<div class="grad-bg"></div>'
      + '<div class="grad-rays"></div>'
      + '<div class="grad-confetti">' + confetti + '</div>'
      + '<div class="grad-inner">'
      + '<div class="grad-left">'
      + '<p class="grad-kicker">' + esc(g.kicker) + '</p>'
      + '<div class="grad-medal">' + medalSVG(chColor) + '<span class="grad-medal-shine"></span></div>'
      + '<h1 class="grad-title">' + esc(g.title) + '</h1>'
      + '<p class="grad-sub">' + esc(g.subtitle) + '</p>'
      + '<div class="grad-stats">'
      + '<div class="gstat"><span class="gstat-label">能力分</span><span class="gstat-value">' + totalScore() + '<i> / ' + maxTotal() + '</i></span></div>'
      + '<div class="gstat"><span class="gstat-label">星级</span><span class="gstat-value">' + totalStars() + '<i> / ' + (allLevels().length * 3) + '</i></span></div>'
      + '<div class="gstat"><span class="gstat-label">试炼</span><span class="gstat-value">' + clearedCount() + '<i> / ' + allLevels().length + '</i></span></div>'
      + '<div class="gstat"><span class="gstat-label">能力线</span><span class="gstat-value">' + breadthCount() + '<i> / ' + CFG.lines.length + '</i></span></div>'
      + '</div>'
      + '<div class="grad-badges">' + lineBadges + '</div>'
      + '</div>'
      + '<div class="grad-cert">'
      + '<p class="cert-kicker">WORKBUDDY ACADEMY</p>'
      + '<h2 class="cert-title">' + esc(g.certTitle) + '</h2>'
      + '<p class="cert-to">' + esc(g.certTo) + '</p>'
      + '<p class="cert-name">' + esc(ch ? ch.name : '见习生') + '</p>'
      + '<p class="cert-meta">Lv.' + lv + ' · ' + esc(titleOf(lv)) + '</p>'
      + '<p class="cert-body">' + esc(g.certBody) + '</p>'
      + '<div class="cert-foot">'
      + '<span class="cert-dean">' + esc(g.dean) + '</span>'
      + '<div class="cert-seal"><span>' + esc(g.seal) + '</span></div>'
      + '</div>'
      + '</div>'
      + '<div class="grad-actions">'
      + '<button type="button" class="btn-primary btn-lg" data-grad="back">' + esc(g.back) + '</button>'
      + '<button type="button" class="btn-ghost" data-grad="replay">' + esc(g.replay) + '</button>'
      + '</div>'
      + '</div>';

    el('graduation').hidden = false;
    document.body.classList.add('playing');
    Audio.unlock();
    Audio.grad();
  }

  function closeGraduation() {
    el('graduation').hidden = true;
    el('graduation').innerHTML = '';
    Audio.bgm('map');
    if (!el('overlay').hidden) { closeOverlay(); return; }
    document.body.classList.remove('playing');
    renderMap();
  }

  /* ---------------- 弹层调度 ---------------- */
  function renderPanel() {
    if (ui.stage === 'scene') {
      el('panel').innerHTML = sceneHTML(regionById(ui.region));
    } else if (ui.stage === 'battle') {
      renderBattle();
    } else if (ui.stage === 'ko') {
      renderKO();
    } else if (ui.stage === 'runes') {
      renderRunes();
    } else if (ui.stage === 'loot') {
      renderLoot();
    } else if (ui.stage === 'defeat') {
      renderDefeat();
    }
  }

  function closeOverlay() {
    el('overlay').hidden = true;
    document.body.classList.remove('playing');
    el('panel').innerHTML = '';
    ui.battle = null;
    ui.stage = 'scene';
    Audio.bgm('map');
    renderMap();
  }

  /* ---------------- 事件 ---------------- */
  function bindEvents() {
    el('btn-start').addEventListener('click', function () {
      Audio.unlock();
      Audio.click();
      Audio.bgm('title');
      state.characterId = null;
      state.scores = {};
      state.stars = {};
      state.seen = {};
      state.gradSeen = false;
      state.pos = { x: CFG.world.start.x, y: CFG.world.start.y };
      saveProgress();
      ui.pickedChar = null;
      renderSelect();
      showScreen('select');
    });

    el('btn-continue').addEventListener('click', function () {
      Audio.unlock();
      Audio.click();
      Audio.bgm('map');
      showScreen('map');
      renderMap();
    });

    el('chars').addEventListener('click', function (e) {
      var card = e.target.closest('[data-char]');
      if (!card) return;
      ui.pickedChar = card.getAttribute('data-char');
      Audio.click();
      renderSelect();
    });

    el('btn-back-title').addEventListener('click', function () {
      Audio.click();
      Audio.bgm('title');
      renderTitle();
      showScreen('title');
    });

    el('btn-enter-school').addEventListener('click', function () {
      if (!ui.pickedChar) return;
      state.characterId = ui.pickedChar;
      state.pos = { x: CFG.world.start.x, y: CFG.world.start.y };
      saveProgress();
      Audio.enter();
      Audio.bgm('map');
      renderMap();
      showScreen('map');
    });

    el('map-canvas').addEventListener('click', function (e) {
      if (e.target.closest('[data-graduation]')) { openGraduation(); return; }
      var g = e.target.closest('[data-region]');
      if (!g) return;
      openRegion(g.getAttribute('data-region'));
    });

    el('btn-medal').addEventListener('click', function () {
      Audio.click();
      openGraduation();
    });

    el('graduation').addEventListener('click', function (e) {
      var b = e.target.closest('[data-grad]');
      if (!b) return;
      var act = b.getAttribute('data-grad');
      if (act === 'back') { Audio.click(); closeGraduation(); }
      else if (act === 'replay') { Audio.click(); openGraduation(); }
    });

    el('btn-sound').addEventListener('click', function () {
      state.muted = !state.muted;
      saveProgress();
      el('btn-sound').textContent = state.muted ? '声音：关' : '声音：开';
      if (!state.muted) { Audio.unlock(); Audio.click(); }
    });

    el('btn-reset').addEventListener('click', function () {
      if (!window.confirm('清空全部进度并回到选择角色？')) return;
      try { window.localStorage.removeItem(STORE); } catch (err) { /* 忽略 */ }
      state.characterId = null;
      state.scores = {};
      state.stars = {};
      state.seen = {};
      state.gradSeen = false;
      state.pos = { x: CFG.world.start.x, y: CFG.world.start.y };
      Audio.bgm('title');
      renderTitle();
      showScreen('title');
    });

    el('panel').addEventListener('click', function (e) {
      var opt = e.target.closest('[data-opt]');
      if (opt) { answer(Number(opt.getAttribute('data-opt'))); return; }

      var rune = e.target.closest('[data-rune]');
      if (rune) { toggleRune(Number(rune.getAttribute('data-rune'))); return; }

      var floor = e.target.closest('[data-level]');
      if (floor) {
        if (floor.disabled) return;
        startBattle(floor.getAttribute('data-level'));
        return;
      }

      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');

      if (action === 'close') {
        closeOverlay();
      } else if (action === 'dialog') {
        var dlg = ui.dialog;
        if (!dlg) return;
        if (dlg.i < dlg.lines.length - 1) {
          dlg.i += 1;
          Audio.click();
          renderPanel();
        } else {
          Audio.click();
        }
      } else if (action === 'next') {
        battleNext();
      } else if (action === 'settle') {
        settle();
      } else if (action === 'retry') {
        var id = ui.battle ? ui.battle.levelId : null;
        if (id) startBattle(id);
      } else if (action === 'next-level') {
        var next = btn.getAttribute('data-next');
        if (next) startBattle(next);
      } else if (action === 'graduate') {
        openGraduation();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (!el('graduation').hidden) {
        if (e.key === 'Escape') closeGraduation();
        return;
      }
      if (el('overlay').hidden) return;
      if (e.key === 'Escape') { closeOverlay(); return; }
      if (ui.stage === 'battle' && !ui.battle.locked && /^[1-4]$/.test(e.key)) {
        var lv = findLevel(ui.battle.levelId).level;
        var idx = Number(e.key) - 1;
        if (idx < lv.choices[ui.battle.qIndex].options.length) {
          e.preventDefault();
          answer(idx);
        }
      } else if (ui.stage === 'battle' && ui.battle.locked && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        battleNext();
      }
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    loadProgress();
    renderTitle();
    bindEvents();
    if (state.characterId) {
      renderMap();
      showScreen('map');
    } else {
      showScreen('title');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
