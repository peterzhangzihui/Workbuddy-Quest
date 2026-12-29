/* ============================================================
 * Workbuddy Quest · 游戏逻辑（一题一屏 / 即时判定 / 连击 / 星级）
 * 依赖：js/config.js（全部文案 / 关卡 / 题目 / 数值规则）
 * ============================================================ */
(function () {
  'use strict';

  var CFG = window.WQ_CONFIG;
  var TIER = CFG.tierMeta;
  var STORE_KEY = 'workbuddy-quest:v2';

  var state = { scores: {}, stars: {}, muted: false };
  var session = null;

  /* ---------------- 小工具 ---------------- */
  function el(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function starStr(n) {
    n = Math.max(0, Math.min(3, n || 0));
    return new Array(n + 1).join('★') + new Array(3 - n + 1).join('☆');
  }

  /* ---------------- 存储 ---------------- */
  function loadProgress() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && d.scores && typeof d.scores === 'object') state.scores = d.scores;
      if (d && d.stars && typeof d.stars === 'object') state.stars = d.stars;
      state.muted = !!(d && d.muted);
    } catch (e) { /* 存储不可用时按空进度运行 */ }
  }

  function saveProgress() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({
        version: 2,
        scores: state.scores,
        stars: state.stars,
        muted: state.muted,
        updatedAt: new Date().toISOString()
      }));
    } catch (e) { /* 隐私模式等场景下不可写，忽略 */ }
  }

  /* ---------------- 音效（WebAudio 合成，无外部资源） ---------------- */
  var Audio = (function () {
    var ctx = null;
    function ac() {
      if (ctx) return ctx;
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; }
      return ctx;
    }
    function beep(freq, dur, type, vol, delay) {
      if (state.muted) return;
      var c = ac();
      if (!c) return;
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
    return {
      unlock: function () { var c = ac(); if (c && c.state === 'suspended') c.resume(); },
      click: function () { beep(520, 0.06, 'triangle', 0.05); },
      swoosh: function () { beep(300, 0.09, 'sine', 0.04); beep(470, 0.08, 'sine', 0.03, 0.06); },
      correct: function (combo) {
        var base = 620 + Math.min(combo || 1, 5) * 70;
        beep(base, 0.09, 'triangle', 0.08);
        beep(base * 1.5, 0.12, 'triangle', 0.055, 0.07);
      },
      wrong: function () { beep(190, 0.16, 'sawtooth', 0.06); beep(140, 0.2, 'sawtooth', 0.05, 0.08); },
      timeout: function () { beep(300, 0.12, 'square', 0.05); beep(200, 0.18, 'square', 0.05, 0.12); },
      tile: function (on) { beep(on ? 780 : 420, 0.05, 'sine', 0.05); },
      star: function (i) { beep(700 + i * 170, 0.14, 'triangle', 0.07, i * 0.13); },
      pass: function () { [523, 659, 784, 1047].forEach(function (f, i) { beep(f, 0.18, 'triangle', 0.07, i * 0.1); }); },
      fail: function () { [400, 320, 240].forEach(function (f, i) { beep(f, 0.16, 'sine', 0.05, i * 0.1); }); }
    };
  })();

  /* ---------------- 数据查询 ---------------- */
  function findLevel(levelId) {
    for (var i = 0; i < CFG.lines.length; i++) {
      var line = CFG.lines[i];
      for (var j = 0; j < line.levels.length; j++) {
        if (line.levels[j].id === levelId) {
          return { line: line, level: line.levels[j], index: j, lineIndex: i };
        }
      }
    }
    return null;
  }

  function allLevels() {
    var out = [];
    CFG.lines.forEach(function (line) {
      line.levels.forEach(function (lv) { out.push({ line: line, level: lv }); });
    });
    return out;
  }

  function maxScoreOf(tier) { return CFG.scoring.baseByTier[tier]; }
  function isCleared(id) { return typeof state.scores[id] === 'number'; }
  function isUnlocked(line, idx) { return idx === 0 || isCleared(line.levels[idx - 1].id); }

  function maxTotal() {
    return allLevels().reduce(function (a, it) { return a + maxScoreOf(it.level.tier); }, 0);
  }
  function totalScore() {
    return allLevels().reduce(function (a, it) { return a + (isCleared(it.level.id) ? state.scores[it.level.id] : 0); }, 0);
  }
  function breadthCount() {
    return CFG.lines.filter(function (line) {
      return line.levels.some(function (lv) { return isCleared(lv.id); });
    }).length;
  }
  function depthAvg() {
    if (!CFG.lines.length) return 0;
    var sum = 0;
    CFG.lines.forEach(function (line) {
      sum += line.levels.filter(function (lv) { return isCleared(lv.id); }).length;
    });
    return sum / CFG.lines.length;
  }
  function totalStars() {
    return allLevels().reduce(function (a, it) { return a + (state.stars[it.level.id] || 0); }, 0);
  }
  function starFor(ratio) {
    var list = CFG.scoring.stars;
    for (var i = 0; i < list.length; i++) {
      if (ratio + 1e-9 >= list[i].min) return list[i].count;
    }
    return 0;
  }
  function xpOf(levelId) {
    if (!isCleared(levelId)) return 0;
    return Math.round(state.scores[levelId] / 10) + (state.stars[levelId] || 0) * 10;
  }
  function totalXp() {
    return allLevels().reduce(function (a, it) { return a + xpOf(it.level.id); }, 0);
  }
  function playerLevel(xp) {
    return Math.floor(xp / CFG.leveling.xpPerLevel) + 1;
  }
  function titleOf(lv) {
    var titles = CFG.leveling.titles;
    for (var i = 0; i < titles.length; i++) {
      if (lv >= titles[i].min) return titles[i].name;
    }
    return titles[titles.length - 1].name;
  }

  function animateNumber(node, to) {
    var from = parseInt(node.textContent.replace(/[^\d-]/g, ''), 10);
    if (isNaN(from)) from = 0;
    if (from === to) { node.textContent = String(to); return; }
    var start = (window.performance && performance.now) ? performance.now() : Date.now();
    var dur = 620;
    function frame(t) {
      var now = (window.performance && performance.now) ? performance.now() : Date.now();
      var p = Math.min(1, (now - start) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      node.textContent = String(Math.round(from + (to - from) * eased));
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ============================================================
   * 技能轨道星图
   * ============================================================ */
  function trackHTML(line, li) {
    var clearedCount = line.levels.filter(function (lv) { return isCleared(lv.id); }).length;
    var starsInLine = line.levels.reduce(function (a, lv) { return a + (state.stars[lv.id] || 0); }, 0);
    var currentIdx = -1;
    line.levels.forEach(function (lv, i) {
      if (currentIdx < 0 && !isCleared(lv.id) && isUnlocked(line, i)) currentIdx = i;
    });

    var nodes = line.levels.map(function (lv, i) {
      var cleared = isCleared(lv.id);
      var unlocked = isUnlocked(line, i);
      var cls = cleared ? 'is-cleared' : (unlocked ? (i === currentIdx ? 'is-current' : 'is-open') : 'is-locked');
      var meta;
      if (cleared) {
        meta = '<span class="pnode-stars">' + starStr(state.stars[lv.id]) + '</span>'
          + '<span class="pnode-score">' + state.scores[lv.id] + ' 分</span>';
      } else if (unlocked) {
        meta = '<span class="pnode-score">点击开始挑战</span>';
      } else {
        meta = '<span class="pnode-score">未解锁</span>';
      }
      return '<button type="button" class="pnode ' + cls + '" data-level="' + lv.id + '"'
        + (unlocked ? '' : ' disabled') + '>'
        + '<span class="pnode-dot"><span class="pnode-code">' + TIER[lv.tier].code + '</span></span>'
        + '<span class="pnode-tier">' + TIER[lv.tier].name + '</span>'
        + '<span class="pnode-name">' + esc(lv.title) + '</span>'
        + '<span class="pnode-meta">' + meta + '</span>'
        + '</button>';
    }).join('');

    /* 连线点亮比例：0 关 0%，1 关 50%，2 关及以上 100% */
    var railFill = Math.min(clearedCount, 2) / 2 * 100;

    return '<article class="card track-card" style="--line-color:' + line.color + '">'
      + '<header class="track-head">'
      + '<span class="track-index">' + pad(li + 1) + '</span>'
      + '<div class="track-titles">'
      + '<h2 class="track-name">' + esc(line.name) + '</h2>'
      + '<p class="track-tag">' + esc(line.tag) + '</p>'
      + '</div>'
      + '<span class="track-stars">★ ' + starsInLine + ' / ' + (line.levels.length * 3) + '</span>'
      + '<span class="track-count">' + clearedCount + ' / ' + line.levels.length + ' 关</span>'
      + '</header>'
      + '<p class="track-desc">' + esc(line.desc) + '</p>'
      + '<div class="rail">'
      + '<div class="rail-line"><div class="rail-fill" style="width:' + railFill + '%"></div></div>'
      + '<div class="rail-nodes">' + nodes + '</div>'
      + '</div>'
      + '</article>';
  }

  function renderMap() {
    var xp = totalXp();
    var lvl = playerLevel(xp);
    var into = xp % CFG.leveling.xpPerLevel;

    el('app-subtitle').textContent = CFG.meta.subtitle;
    el('content-notice').textContent = CFG.meta.contentNotice;
    el('player-title').textContent = titleOf(lvl);
    el('avatar-lv').textContent = lvl;
    el('xp-level').textContent = lvl;
    el('xp-fill').style.width = (into / CFG.leveling.xpPerLevel * 100) + '%';
    el('xp-text').textContent = into + ' / ' + CFG.leveling.xpPerLevel + ' XP';
    el('btn-sound').textContent = state.muted ? '音效：关' : '音效：开';

    animateNumber(el('stat-score'), totalScore());
    el('stat-score-max').textContent = '/ ' + maxTotal();
    el('stat-breadth').textContent = breadthCount();
    el('stat-breadth-max').textContent = '/ ' + CFG.lines.length;
    el('stat-depth').textContent = depthAvg().toFixed(1);
    el('stat-stars').textContent = totalStars();
    el('stat-stars-max').textContent = '/ ' + (3 * allLevels().length);

    el('tracks').innerHTML = CFG.lines.map(trackHTML).join('');
    el('foot').innerHTML = '<span>' + esc(CFG.meta.footNote) + '</span>'
      + '<span>进度自动保存在本机浏览器；点击正在脉冲的节点开始挑战。</span>';
  }

  /* ============================================================
   * 挑战流程
   * ============================================================ */
  var timer = { id: null, left: 0, total: 0 };

  function stopTimer() {
    if (timer.id) { clearInterval(timer.id); timer.id = null; }
  }

  function paintTimer() {
    var fill = qs('#timer-fill');
    var num = qs('#timer-left');
    if (!fill) return;
    var ratio = timer.total ? Math.max(0, timer.left) / timer.total : 0;
    fill.style.width = (ratio * 100) + '%';
    fill.classList.toggle('is-low', ratio <= 0.3);
    if (num) num.textContent = Math.ceil(Math.max(0, timer.left)) + 's';
  }

  function startTimer(seconds) {
    stopTimer();
    timer.total = seconds;
    timer.left = seconds;
    paintTimer();
    timer.id = setInterval(function () {
      timer.left = Math.max(0, timer.left - 0.1);
      paintTimer();
      if (timer.left <= 0) {
        stopTimer();
        timeUp();
      }
    }, 100);
  }

  function openChallenge(levelId) {
    var f = findLevel(levelId);
    if (!f || !isUnlocked(f.line, f.index)) return;
    stopTimer();
    session = {
      levelId: levelId,
      stage: 'choice',
      qIndex: 0,
      combo: 0,
      maxCombo: 0,
      correct: 0,
      wrong: 0,
      picked: null,
      locked: false,
      timedOut: false,
      usedTime: 0,
      timeLeft: CFG.scoring.secondsPerChoice,
      checked: {},
      note: '',
      result: null
    };
    el('overlay').hidden = false;
    document.body.classList.add('playing');
    Audio.unlock();
    Audio.swoosh();
    renderStage();
  }

  function closeChallenge() {
    stopTimer();
    session = null;
    el('overlay').hidden = true;
    document.body.classList.remove('playing');
    el('stage').innerHTML = '';
    renderMap();
  }

  function stageHead(f, stepText) {
    var lv = f.level;
    return '<div class="stage-head">'
      + '<button type="button" class="chip-btn" data-action="exit">退出</button>'
      + '<div class="stage-title">'
      + '<span class="stage-line" style="--line-color:' + f.line.color + '">' + esc(f.line.name) + '</span>'
      + '<span class="stage-sep">/</span>'
      + '<span class="stage-tier">' + TIER[lv.tier].name + ' · ' + TIER[lv.tier].code + '</span>'
      + '<span class="stage-sep">/</span>'
      + '<span class="stage-level">' + esc(lv.title) + '</span>'
      + '</div>'
      + '<div class="stage-hud">'
      + '<span class="combo' + (session.combo >= 2 ? ' is-hot' : '') + '">连击 x' + session.combo + '</span>'
      + '<span class="stage-step">' + stepText + '</span>'
      + '</div>'
      + '</div>';
  }

  function renderStage() {
    var f = findLevel(session.levelId);
    if (!f) return;
    if (session.stage === 'choice') renderChoiceStage(f);
    else if (session.stage === 'self') renderSelfStage(f);
    else renderResultStage(f);
  }

  /* ---------- 阶段一：一题一屏的选择题 ---------- */
  function renderChoiceStage(f) {
    var lv = f.level;
    var q = lv.choices[session.qIndex];
    var locked = session.locked;
    var picked = session.picked;
    var ok = locked && picked === q.answer;
    var stepText = (session.qIndex + 1) + ' / ' + (lv.choices.length + 1);
    var pct = locked ? Math.max(0, session.timeLeft) / CFG.scoring.secondsPerChoice * 100 : 100;

    var options = q.options.map(function (text, oi) {
      var cls = 'opt-card';
      if (locked) {
        if (oi === q.answer) cls += ' is-right';
        else if (oi === picked) cls += ' is-wrong';
        else cls += ' is-dim';
      }
      return '<button type="button" class="' + cls + '" data-opt="' + oi + '"' + (locked ? ' disabled' : '') + '>'
        + '<span class="opt-key">' + (oi + 1) + '</span>'
        + '<span class="opt-text">' + esc(text) + '</span>'
        + '</button>';
    }).join('');

    var feedback = '';
    if (locked) {
      feedback = '<div class="explain ' + (ok ? 'is-ok' : 'is-bad') + '">'
        + '<span class="explain-tag">' + (ok ? '正确' : (session.timedOut ? '超时' : '错误')) + '</span>'
        + '<span class="explain-text"><b>正确答案：' + (q.answer + 1) + '. ' + esc(q.options[q.answer]) + '</b><br>'
        + esc(q.explain) + '</span>'
        + '</div>';
    }

    el('stage').innerHTML = stageHead(f, stepText)
      + '<div class="timer-row">'
      + '<div class="timer"><div class="timer-fill' + (locked && pct <= 30 ? ' is-low' : '') + '" id="timer-fill" style="width:' + pct + '%"></div></div>'
      + '<span class="timer-num" id="timer-left">' + (locked ? '' : CFG.scoring.secondsPerChoice + 's') + '</span>'
      + '</div>'
      + '<div class="prompt-card">'
      + '<span class="prompt-tag">第 ' + (session.qIndex + 1) + ' 题 · 选择题</span>'
      + '<p class="prompt-text">' + esc(q.q) + '</p>'
      + '</div>'
      + '<div class="options">' + options + '</div>'
      + feedback
      + '<div class="stage-foot">'
      + '<span class="stage-tip">' + (locked
        ? (ok ? '连击 +1，保持手感' : '连击中断，看完解析继续')
        : '点击选项立即判定 · 也可按键盘 1-4') + '</span>'
      + '<button type="button" class="btn-primary"' + (locked ? '' : ' hidden') + ' data-action="next">'
      + (session.qIndex + 1 < lv.choices.length ? '下一题' : '进入实操环节')
      + '</button>'
      + '</div>';

    if (locked) {
      stopTimer();
    } else {
      startTimer(CFG.scoring.secondsPerChoice);
    }
  }

  function floatBadge(text, tone) {
    var stage = el('stage');
    var node = document.createElement('div');
    node.className = 'float-badge' + (tone ? ' ' + tone : '');
    node.textContent = text;
    stage.appendChild(node);
    setTimeout(function () {
      if (node.parentNode) node.parentNode.removeChild(node);
    }, 950);
  }

  function pickOption(oi) {
    if (!session || session.stage !== 'choice' || session.locked) return;
    var f = findLevel(session.levelId);
    var lv = f.level;
    var q = lv.choices[session.qIndex];
    stopTimer();
    session.timeLeft = timer.left;
    session.usedTime += Math.max(0, CFG.scoring.secondsPerChoice - timer.left);
    session.picked = oi;
    session.locked = true;
    session.timedOut = false;

    if (oi === q.answer) {
      session.correct += 1;
      session.combo += 1;
      session.maxCombo = Math.max(session.maxCombo, session.combo);
      Audio.correct(session.combo);
      renderStage();
      floatBadge(session.combo >= 2 ? '连击 x' + session.combo : '正确 +1', 'is-ok');
    } else {
      session.wrong += 1;
      session.combo = 0;
      Audio.wrong();
      renderStage();
      floatBadge('连击中断', 'is-bad');
    }
  }

  function timeUp() {
    if (!session || session.stage !== 'choice' || session.locked) return;
    session.timeLeft = 0;
    session.usedTime += CFG.scoring.secondsPerChoice;
    session.picked = null;
    session.locked = true;
    session.timedOut = true;
    session.combo = 0;
    Audio.timeout();
    renderStage();
    floatBadge('超时', 'is-bad');
  }

  function goNext() {
    if (!session) return;
    var f = findLevel(session.levelId);
    var lv = f.level;
    if (session.qIndex + 1 < lv.choices.length) {
      session.qIndex += 1;
      session.picked = null;
      session.locked = false;
      session.timedOut = false;
      Audio.click();
      renderStage();
    } else {
      session.stage = 'self';
      Audio.click();
      renderStage();
    }
  }

  /* ---------- 阶段二：点亮式实操确认 ---------- */
  function renderSelfStage(f) {
    stopTimer();
    var lv = f.level;
    var items = lv.selfCheck.items;
    var checkedCount = Object.keys(session.checked).filter(function (k) { return session.checked[k]; }).length;
    var need = Math.ceil(CFG.scoring.passRule.selfCheckRate * items.length - 1e-9);

    var tiles = items.map(function (text, i) {
      var on = !!session.checked[i];
      return '<button type="button" class="tile' + (on ? ' is-on' : '') + '" data-tile="' + i + '">'
        + '<span class="tile-mark">' + (on ? '✓' : (i + 1)) + '</span>'
        + '<span class="tile-text">' + esc(text) + '</span>'
        + '</button>';
    }).join('');

    el('stage').innerHTML = stageHead(f, (lv.choices.length + 1) + ' / ' + (lv.choices.length + 1))
      + '<div class="prompt-card is-self">'
      + '<span class="prompt-tag">实操确认 · 点亮你真的做到的</span>'
      + '<p class="prompt-text">' + esc(lv.selfCheck.q) + '</p>'
      + '</div>'
      + '<div class="tiles">' + tiles + '</div>'
      + '<div class="self-bar">'
      + '<span class="self-count">已点亮 <b>' + checkedCount + '</b> / ' + items.length + ' · 通关需 ≥ ' + need + '</span>'
      + '<input type="text" class="note-input" id="self-note" placeholder="记一句你的做法（可选，不评分）" value="' + esc(session.note) + '">'
      + '</div>'
      + '<div class="stage-foot">'
      + '<span class="stage-tip">选择题已答对 ' + session.correct + ' / ' + lv.choices.length
      + ' · 最高连击 x' + session.maxCombo + '</span>'
      + '<button type="button" class="btn-primary" data-action="finish">结算</button>'
      + '</div>';
  }

  function toggleTile(i) {
    if (!session || session.stage !== 'self') return;
    var f = findLevel(session.levelId);
    var items = f.level.selfCheck.items;
    session.checked[i] = !session.checked[i];
    var on = !!session.checked[i];
    var tile = qs('.tile[data-tile="' + i + '"]');
    if (tile) {
      tile.classList.toggle('is-on', on);
      var mark = qs('.tile-mark', tile);
      if (mark) mark.textContent = on ? '✓' : String(Number(i) + 1);
    }
    var count = Object.keys(session.checked).filter(function (k) { return session.checked[k]; }).length;
    var countNode = qs('.self-count');
    if (countNode) {
      countNode.innerHTML = '已点亮 <b>' + count + '</b> / ' + items.length
        + ' · 通关需 ≥ ' + Math.ceil(CFG.scoring.passRule.selfCheckRate * items.length - 1e-9);
    }
    Audio.tile(on);
  }

  /* ---------- 阶段三：星级结算 ---------- */
  function finishLevel() {
    if (!session || session.stage !== 'self') return;
    stopTimer();
    var f = findLevel(session.levelId);
    var lv = f.level;
    var max = maxScoreOf(lv.tier);
    var itemCount = lv.selfCheck.items.length;
    var checkedCount = Object.keys(session.checked).filter(function (k) { return session.checked[k]; }).length;
    var choiceRate = session.correct / lv.choices.length;
    var selfRate = checkedCount / itemCount;
    var score = Math.round(max * (CFG.scoring.weights.choice * choiceRate
      + CFG.scoring.weights.selfCheck * selfRate));
    var pass = choiceRate >= CFG.scoring.passRule.choiceRate - 1e-9
      && selfRate >= CFG.scoring.passRule.selfCheckRate - 1e-9;
    var starCount = pass ? starFor(score / max) : 0;
    var speed = pass && session.usedTime <= CFG.scoring.secondsPerChoice * lv.choices.length * CFG.scoring.speedRatio;
    var nextLv = f.line.levels[f.index + 1] || null;

    var xpBefore = xpOf(lv.id);
    if (pass) {
      var prevScore = state.scores[lv.id];
      var prevStars = state.stars[lv.id] || 0;
      state.scores[lv.id] = prevScore === undefined ? score : Math.max(prevScore, score);
      state.stars[lv.id] = Math.max(prevStars, starCount);
      saveProgress();
    }
    var gainedXp = xpOf(lv.id) - xpBefore;

    session.result = {
      pass: pass,
      score: score,
      max: max,
      starCount: starCount,
      best: isCleared(lv.id) ? state.scores[lv.id] : score,
      bestStars: state.stars[lv.id] || 0,
      correct: session.correct,
      questionCount: lv.choices.length,
      checked: checkedCount,
      itemCount: itemCount,
      speed: speed,
      gainedXp: gainedXp,
      nextLevelId: nextLv ? nextLv.id : null,
      nextLevelTitle: nextLv ? nextLv.title : ''
    };
    session.stage = 'result';
    renderStage();
  }

  function renderResultStage(f) {
    var r = session.result;
    var lv = f.level;
    var stars = '';
    for (var i = 0; i < 3; i++) {
      stars += '<span class="star' + (i < r.starCount ? ' is-on' : '')
        + '" style="animation-delay:' + (0.12 + i * 0.14) + 's">★</span>';
    }

    var primary;
    if (r.pass && r.nextLevelId) {
      primary = '<button type="button" class="btn-primary" data-action="next" data-next="'
        + r.nextLevelId + '">下一关 · ' + esc(r.nextLevelTitle) + '</button>';
    } else if (r.pass) {
      primary = '<button type="button" class="btn-primary" data-action="exit">返回星图</button>';
    } else {
      primary = '<button type="button" class="btn-primary" data-action="retry">重来一次</button>';
    }

    var message = r.pass
      ? (r.nextLevelId ? '已解锁下一级：' + r.nextLevelTitle : '这条能力线已完全掌握。')
      : '选择题需全部答对，且实操点亮 ≥ ' + Math.round(CFG.scoring.passRule.selfCheckRate * 100) + '%。';

    el('stage').innerHTML = '<div class="result-stage ' + (r.pass ? 'is-pass' : 'is-fail') + '">'
      + '<div class="result-head">'
      + '<span class="result-badge">' + (r.pass ? '通关' : '未达标') + '</span>'
      + '<h2 class="result-title">' + esc(lv.title) + '</h2>'
      + (r.speed ? '<span class="speed-badge">极速通关</span>' : '')
      + '</div>'
      + '<div class="stars">' + stars + '</div>'
      + '<div class="result-grid">'
      + '<div class="result-cell"><span class="cell-label">本次得分</span><span class="cell-value">'
      + r.score + '<i> / ' + r.max + '</i></span></div>'
      + '<div class="result-cell"><span class="cell-label">选择题</span><span class="cell-value">'
      + r.correct + '<i> / ' + r.questionCount + '</i></span></div>'
      + '<div class="result-cell"><span class="cell-label">实操点亮</span><span class="cell-value">'
      + r.checked + '<i> / ' + r.itemCount + '</i></span></div>'
      + '<div class="result-cell"><span class="cell-label">历史最高</span><span class="cell-value">'
      + r.best + '<i> 分 · ' + r.bestStars + ' 星</i></span></div>'
      + '</div>'
      + '<div class="result-xp">' + (r.gainedXp > 0 ? '+' + r.gainedXp + ' XP' : '本次未获得 XP') + '</div>'
      + '<p class="result-text">' + esc(message) + '</p>'
      + '<div class="result-actions">'
      + primary
      + (r.pass ? '<button type="button" class="chip-btn" data-action="retry">再挑战一次</button>' : '')
      + (r.pass ? '<button type="button" class="chip-btn" data-action="exit">返回星图</button>' : '')
      + '</div>'
      + '</div>';

    if (r.pass) {
      Audio.pass();
      for (var k = 0; k < r.starCount; k++) {
        (function (idx) {
          setTimeout(function () { Audio.star(idx); }, 240 + idx * 140);
        })(k);
      }
    } else {
      Audio.fail();
    }
  }

  /* ============================================================
   * 事件绑定
   * ============================================================ */
  function bindEvents() {
    el('tracks').addEventListener('click', function (e) {
      var node = e.target.closest('.pnode');
      if (!node || node.disabled) return;
      Audio.unlock();
      Audio.click();
      openChallenge(node.getAttribute('data-level'));
    });

    el('btn-sound').addEventListener('click', function () {
      state.muted = !state.muted;
      saveProgress();
      el('btn-sound').textContent = state.muted ? '音效：关' : '音效：开';
      if (!state.muted) { Audio.unlock(); Audio.click(); }
    });

    el('btn-reset').addEventListener('click', function () {
      if (!window.confirm('确定清空全部进度（分数、星级、XP）吗？此操作不可撤销。')) return;
      state.scores = {};
      state.stars = {};
      saveProgress();
      renderMap();
      Audio.click();
    });

    el('stage').addEventListener('click', function (e) {
      var opt = e.target.closest('[data-opt]');
      if (opt) { pickOption(Number(opt.getAttribute('data-opt'))); return; }

      var tile = e.target.closest('[data-tile]');
      if (tile) { toggleTile(Number(tile.getAttribute('data-tile'))); return; }

      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'exit') closeChallenge();
      else if (action === 'next' && btn.hasAttribute('data-next')) openChallenge(btn.getAttribute('data-next'));
      else if (action === 'next') goNext();
      else if (action === 'finish') finishLevel();
      else if (action === 'retry') { var id = session.levelId; openChallenge(id); }
    });

    el('stage').addEventListener('input', function (e) {
      if (e.target.id === 'self-note' && session) session.note = e.target.value;
    });

    document.addEventListener('keydown', function (e) {
      if (!session) return;
      if (e.key === 'Escape') { closeChallenge(); return; }
      if (session.stage === 'choice') {
        if (!session.locked && /^[1-4]$/.test(e.key)) {
          var f = findLevel(session.levelId);
          var idx = Number(e.key) - 1;
          if (idx < f.level.choices[session.qIndex].options.length) {
            e.preventDefault();
            pickOption(idx);
          }
        } else if (session.locked && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          goNext();
        }
      } else if (session.stage === 'self' && e.key === 'Enter') {
        e.preventDefault();
        finishLevel();
      }
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    loadProgress();
    renderMap();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
