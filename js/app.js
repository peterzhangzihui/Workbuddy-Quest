/* ============================================================
 * Workbuddy Quest · 玩法逻辑与界面渲染（MVP）
 * 依赖：js/config.js（全部文案 / 关卡 / 题目）
 * ============================================================ */
(function () {
  'use strict';

  var CFG = window.WQ_CONFIG;
  var STORE_KEY = 'workbuddy-quest:v1';

  var state = {
    scores: {},   // { levelId: 历史最高得分 }
    drafts: {},   // { levelId: { choices:{题号:选项}, checks:{项号:true}, note:'' } }
    levelId: null,
    result: null  // 本次提交的判定结果
  };

  /* ---------------- 小工具 ---------------- */
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  /* ---------------- 进度存储 ---------------- */
  function loadProgress() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return {};
      var data = JSON.parse(raw);
      if (data && data.scores && typeof data.scores === 'object') return data.scores;
      return {};
    } catch (e) {
      return {}; // 存储不可用时降级为仅本次会话有效
    }
  }

  function saveProgress() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({
        version: CFG.version,
        scores: state.scores,
        updatedAt: new Date().toISOString()
      }));
    } catch (e) { /* 忽略：隐私模式等场景下不可写 */ }
  }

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

  function maxScore(tier) { return CFG.scoring.baseByTier[tier]; }
  function isCleared(id) { return typeof state.scores[id] === 'number'; }
  function isUnlocked(line, idx) { return idx === 0 || isCleared(line.levels[idx - 1].id); }

  function allLevels() {
    var out = [];
    CFG.lines.forEach(function (line) {
      line.levels.forEach(function (lv) { out.push({ line: line, level: lv }); });
    });
    return out;
  }

  function maxTotal() {
    return allLevels().reduce(function (sum, item) { return sum + maxScore(item.level.tier); }, 0);
  }
  function totalScore() {
    return allLevels().reduce(function (sum, item) {
      return sum + (isCleared(item.level.id) ? state.scores[item.level.id] : 0);
    }, 0);
  }
  function clearedLevelCount() {
    return allLevels().filter(function (item) { return isCleared(item.level.id); }).length;
  }
  function breadthCount() {
    return CFG.lines.filter(function (line) {
      return line.levels.some(function (lv) { return isCleared(lv.id); });
    }).length;
  }
  function depthAvg() {
    var sum = 0;
    CFG.lines.forEach(function (line) {
      var n = line.levels.filter(function (lv) { return isCleared(lv.id); }).length;
      sum += n;
    });
    return CFG.lines.length ? sum / CFG.lines.length : 0;
  }
  function pickRank(ratio) {
    var hit = CFG.ranks[CFG.ranks.length - 1];
    CFG.ranks.forEach(function (r) { if (ratio + 1e-9 >= r.min) { if (r.min >= hit.min) hit = r; } });
    return hit;
  }

  function getDraft(levelId) {
    if (!state.drafts[levelId]) state.drafts[levelId] = { choices: {}, checks: {}, note: '' };
    var d = state.drafts[levelId];
    d.choices = d.choices || {};
    d.checks = d.checks || {};
    d.note = typeof d.note === 'string' ? d.note : '';
    return d;
  }

  /* ---------------- 视图切换 ---------------- */
  function showView(name) {
    el('view-map').hidden = name !== 'map';
    el('view-level').hidden = name !== 'level';
    window.scrollTo(0, 0);
  }

  /* ============================================================
   * 视图一：能力地图
   * ============================================================ */
  function statHTML(label, value, unit, hint) {
    return '<div class="stat">'
      + '<span class="stat-label">' + esc(label) + '</span>'
      + '<span class="stat-value">' + esc(value)
      + (unit ? '<span class="stat-unit">' + esc(unit) + '</span>' : '') + '</span>'
      + '<span class="stat-hint">' + esc(hint) + '</span>'
      + '</div>';
  }

  function nodeHTML(line, lv, idx) {
    var cleared = isCleared(lv.id);
    var unlocked = isUnlocked(line, idx);
    var cls = cleared ? 'is-cleared' : (unlocked ? 'is-open' : 'is-locked');
    var statusText = cleared ? '已通关' : (unlocked ? '可挑战' : '未解锁');
    var right = cleared
      ? '得分 ' + state.scores[lv.id] + ' / ' + maxScore(lv.tier)
      : '满分 ' + maxScore(lv.tier);
    return '<button type="button" class="node ' + cls + '" data-level="' + lv.id + '"'
      + (unlocked ? '' : ' disabled') + '>'
      + '<span class="node-tier">' + CFG.tierMeta[lv.tier].name + ' · ' + CFG.tierMeta[lv.tier].code + '</span>'
      + '<span class="node-title">' + esc(lv.title) + '</span>'
      + '<span class="node-status">' + statusText + '</span>'
      + '<span class="node-score">' + esc(right) + '</span>'
      + '</button>';
  }

  function renderMap() {
    el('app-title').textContent = CFG.meta.title;
    el('app-subtitle').textContent = CFG.meta.subtitle;
    el('content-notice').textContent = CFG.meta.contentNotice;

    var total = totalScore();
    var maxT = maxTotal();
    var totalLevels = allLevels().length;
    var ratio = maxT ? total / maxT : 0;

    el('stats').innerHTML =
      statHTML('总体能力分', String(total), ' / ' + maxT, '满分 ' + maxT + ' 分')
      + statHTML('广度（已通关线条数）', String(breadthCount()), ' / ' + CFG.lines.length, '能力线共 ' + CFG.lines.length + ' 条')
      + statHTML('深度（各线平均级别）', depthAvg().toFixed(1), ' / 3', '每条线低 / 中 / 高三阶')
      + statHTML('已通关关卡', String(clearedLevelCount()), ' / ' + totalLevels, '共 ' + totalLevels + ' 关');

    var rank = pickRank(ratio);
    var nextRank = null;
    CFG.ranks.forEach(function (r) {
      if (r.min > ratio + 1e-9 && (!nextRank || r.min < nextRank.min)) nextRank = r;
    });
    el('rank-value').textContent = rank.name;
    el('rank-fill').style.width = (ratio > 0 ? Math.max(ratio * 100, 2) : 0) + '%';
    el('rank-hint').textContent = nextRank
      ? '距「' + nextRank.name + '」还差 ' + Math.ceil(nextRank.min * maxT - total) + ' 分'
      : '已达成最高评级：全部通关，完全掌握工具。';

    el('lines').innerHTML = CFG.lines.map(function (line, li) {
      var clearedInLine = line.levels.filter(function (lv) { return isCleared(lv.id); }).length;
      var nextLv = null;
      line.levels.forEach(function (lv, i) {
        if (!nextLv && isUnlocked(line, i) && !isCleared(lv.id)) nextLv = lv;
      });
      var depthText = line.levels.map(function (lv) {
        return CFG.tierMeta[lv.tier].name + (isCleared(lv.id) ? ' 已通关' : ' 未通关');
      }).join(' · ');
      var nextText = nextLv
        ? '下一步：' + nextLv.title
        : (clearedInLine === line.levels.length ? '本线已完全掌握' : '');

      return '<article class="card line-card" style="--line-color:' + line.color + '">'
        + '<header class="line-head">'
        + '<span class="line-index">' + pad(li + 1) + '</span>'
        + '<div class="line-titles">'
        + '<h2 class="line-name">' + esc(line.name) + '</h2>'
        + '<p class="line-tag">' + esc(line.tag) + '</p>'
        + '</div>'
        + '<span class="line-count">' + clearedInLine + ' / ' + line.levels.length + ' 关</span>'
        + '</header>'
        + '<p class="line-desc">' + esc(line.desc) + '</p>'
        + '<div class="node-row">' + line.levels.map(function (lv, i) { return nodeHTML(line, lv, i); }).join('') + '</div>'
        + '<footer class="line-foot">'
        + '<span class="line-depth">深度：' + esc(depthText) + '</span>'
        + '<span class="line-next">' + esc(nextText) + '</span>'
        + '</footer>'
        + '</article>';
    }).join('');

    el('foot').innerHTML =
      '<span>' + esc(CFG.meta.footNote) + '</span>'
      + '<span>进度自动保存在本机浏览器（localStorage），刷新页面不会丢失。</span>';
  }

  /* ============================================================
   * 视图二：关卡挑战
   * ============================================================ */
  function openLevel(levelId) {
    var found = findLevel(levelId);
    if (!found) return;
    if (!isUnlocked(found.line, found.index)) return;
    state.levelId = levelId;
    state.result = null;
    renderLevel();
    showView('level');
  }

  function renderLevel() {
    var found = findLevel(state.levelId);
    if (!found) return;
    var line = found.line, lv = found.level, idx = found.index;
    var max = maxScore(lv.tier);
    var cleared = isCleared(lv.id);

    el('level-crumb').innerHTML =
      '<span class="crumb-line" style="--line-color:' + line.color + '">' + esc(line.name) + '</span>'
      + '<span class="crumb-sep">/</span>'
      + '<span>' + CFG.tierMeta[lv.tier].name + ' · ' + CFG.tierMeta[lv.tier].code + '</span>'
      + '<span class="crumb-sep">/</span>'
      + '<span class="crumb-title">' + esc(lv.title) + '</span>';
    el('level-top-score').innerHTML =
      '<span class="top-score-label">本关满分</span><span class="top-score-value">' + max + '</span>';

    el('level-head').innerHTML =
      '<div class="level-head-top">'
      + '<span class="pill" style="--line-color:' + line.color + '">' + esc(line.name) + ' · ' + CFG.tierMeta[lv.tier].name + '</span>'
      + (cleared ? '<span class="pill pill-done">已通关</span>' : '<span class="pill pill-ghost">未通关</span>')
      + '</div>'
      + '<h2 class="level-title">' + esc(lv.title) + '</h2>'
      + '<p class="level-goal"><span class="goal-label">学习目标</span>' + esc(lv.goal) + '</p>'
      + '<div class="level-meta">'
      + '<div class="meta-item"><span class="meta-label">历史最高得分</span><span class="meta-value">'
      + (cleared ? state.scores[lv.id] + ' / ' + max : '—') + '</span></div>'
      + '<div class="meta-item"><span class="meta-label">选择题</span><span class="meta-value">'
      + lv.choices.length + ' 题 · 占 60%</span></div>'
      + '<div class="meta-item"><span class="meta-label">简答自评</span><span class="meta-value">'
      + lv.selfCheck.items.length + ' 项 · 占 40%</span></div>'
      + '</div>';

    renderQuestions(found);
    renderSide(found);
    renderSubmitBar(found);
    renderResult(found);
  }

  function renderQuestions(found) {
    var lv = found.level;
    var draft = getDraft(lv.id);
    var r = state.result;
    // 只有真正提交过（有 score）才展示答案解析，避免未作答时误报错误
    var judged = !!r && typeof r.score === 'number';
    var max = maxScore(lv.tier);
    var perQ = Math.round(max * CFG.scoring.weights.choice / lv.choices.length);
    var perItem = Math.round(max * CFG.scoring.weights.selfCheck / lv.selfCheck.items.length);
    var html = '';

    lv.choices.forEach(function (q, qi) {
      var chosen = draft.choices[qi];
      var missing = r && r.missing && r.missing.indexOf(qi) >= 0;
      html += '<div class="card q-card' + (missing ? ' is-missing' : '') + '" data-q="' + qi + '">'
        + '<div class="q-head">'
        + '<span class="q-index">Q' + (qi + 1) + '</span>'
        + '<span class="q-type">选择题</span>'
        + '<span class="q-score">' + perQ + ' 分</span>'
        + '</div>'
        + '<p class="q-text">' + esc(q.q) + '</p>'
        + '<div class="opts">';

      q.options.forEach(function (opt, oi) {
        var key = 'choice-' + qi + '-' + oi;
        var cls = 'opt';
        if (judged) {
          if (oi === q.answer) cls += ' is-right';
          else if (chosen === oi) cls += ' is-wrong';
        } else if (chosen === oi) {
          cls += ' is-active';
        }
        html += '<label class="' + cls + '" for="' + key + '">'
          + '<input type="radio" id="' + key + '" name="choice-' + qi + '" value="' + oi + '"'
          + (chosen === oi ? ' checked' : '') + '>'
          + '<span class="opt-key">' + String.fromCharCode(65 + oi) + '</span>'
          + '<span class="opt-text">' + esc(opt) + '</span>'
          + '</label>';
      });

      html += '</div>';

      if (judged) {
        var ok = chosen === q.answer;
        html += '<div class="feedback ' + (ok ? 'is-ok' : 'is-bad') + '">'
          + '<span class="feedback-tag">' + (ok ? '回答正确' : '回答错误') + '</span>'
          + '<span class="feedback-text">正确答案：' + String.fromCharCode(65 + q.answer) + '. '
          + esc(q.options[q.answer]) + '<br>解析：' + esc(q.explain) + '</span>'
          + '</div>';
      }

      html += '</div>';
    });

    /* 简答自评 */
    var sc = lv.selfCheck;
    var checkedCount = Object.keys(draft.checks).filter(function (k) { return draft.checks[k]; }).length;
    html += '<div class="card q-card q-self" data-q="self">'
      + '<div class="q-head">'
      + '<span class="q-index">Q' + (lv.choices.length + 1) + '</span>'
      + '<span class="q-type">简答自评</span>'
      + '<span class="q-score">' + (max - perQ * lv.choices.length) + ' 分 · 每项约 ' + perItem + ' 分</span>'
      + '</div>'
      + '<p class="q-text">' + esc(sc.q) + '</p>'
      + '<textarea class="note" id="self-note" rows="4" placeholder="写下你的回答（仅保存在本机，不参与机器评分）">'
      + esc(draft.note) + '</textarea>'
      + '<div class="self-head">'
      + '<span class="self-hint">勾选你确实做到的自评项（达成 ≥ 60% 视为达标）</span>'
      + '<span class="self-count">已勾选 ' + checkedCount + ' / ' + sc.items.length + '</span>'
      + '</div>'
      + '<div class="checks">';

    sc.items.forEach(function (item, ii) {
      html += '<label class="check">'
        + '<input type="checkbox" data-self="' + ii + '"' + (draft.checks[ii] ? ' checked' : '') + '>'
        + '<span class="check-text">' + esc(item) + '</span>'
        + '</label>';
    });

    html += '</div>';

    if (judged) {
      var rate = r.checked / sc.items.length;
      var pass = rate >= CFG.scoring.passRule.selfCheckRate - 1e-9;
      html += '<div class="feedback ' + (pass ? 'is-ok' : 'is-bad') + '">'
        + '<span class="feedback-tag">' + (pass ? '自评达标' : '自评未达标') + '</span>'
        + '<span class="feedback-text">达成率 ' + Math.round(rate * 100) + '%，通关要求 ≥ '
        + Math.round(CFG.scoring.passRule.selfCheckRate * 100) + '%。未做到的项目请回到实际工作里练一遍再回来重评。</span>'
        + '</div>';
    }

    html += '</div>';

    el('questions').innerHTML = html;
  }

  function renderSide(found) {
    var line = found.line, lv = found.level;
    var max = maxScore(lv.tier);

    el('side-rules').innerHTML =
      '<h3 class="side-title">得分规则</h3>'
      + '<div class="rule-rows">'
      + ruleRow('本关满分', max + ' 分')
      + ruleRow('选择题', '占 60%（共 ' + Math.round(max * CFG.scoring.weights.choice) + ' 分）')
      + ruleRow('简答自评', '占 40%（共 ' + Math.round(max * CFG.scoring.weights.selfCheck) + ' 分）')
      + ruleRow('通关条件', '选择全对 + 自评 ≥ ' + Math.round(CFG.scoring.passRule.selfCheckRate * 100) + '%')
      + '</div>'
      + '<p class="side-note">重复挑战只保留历史最高分，分数不会因重玩而下降。</p>';

    var rows = line.levels.map(function (item, i) {
      var cleared = isCleared(item.id);
      var unlocked = isUnlocked(line, i);
      var statusText = cleared ? '已通关' : (unlocked ? '可挑战' : '未解锁');
      return '<div class="side-row' + (item.id === state.levelId ? ' is-current' : '') + '">'
        + '<span class="side-cell">' + CFG.tierMeta[item.tier].name + '</span>'
        + '<span class="side-cell side-cell-status">' + statusText + '</span>'
        + '<span class="side-cell side-cell-score">' + (cleared ? state.scores[item.id] + ' / ' + maxScore(item.tier) : '—') + '</span>'
        + '</div>';
    }).join('');

    el('side-progress').innerHTML =
      '<h3 class="side-title">本线进度</h3>'
      + '<div class="side-row side-row-head">'
      + '<span class="side-cell">级别</span><span class="side-cell">状态</span><span class="side-cell side-cell-score">得分</span>'
      + '</div>'
      + rows
      + '<p class="side-note">通关当前级别后自动解锁下一级别。</p>';
  }

  function ruleRow(label, value) {
    return '<div class="rule-row"><span class="rule-label">' + esc(label) + '</span>'
      + '<span class="rule-value">' + esc(value) + '</span></div>';
  }

  function renderSubmitBar(found) {
    var lv = found.level;
    el('submit-bar').innerHTML =
      '<div class="submit-info" id="submit-hint">'
      + '选择题需全部答对，自评达成率 ≥ ' + Math.round(CFG.scoring.passRule.selfCheckRate * 100) + '% 即通关。'
      + '</div>'
      + '<div class="submit-actions">'
      + '<button type="button" class="btn btn-primary" data-action="submit">提交判定</button>'
      + '</div>';
  }

  function renderResult(found) {
    var line = found.line, lv = found.level, idx = found.index;
    var box = el('result');
    var r = state.result;
    if (!r || typeof r.score !== 'number') { box.hidden = true; box.innerHTML = ''; return; }

    var nextLv = line.levels[idx + 1] || null;
    var passText = r.pass
      ? (r.clearedNow ? '本关首次通关，下一级别已解锁。' : '本关已通关（本次得分未超过历史最高分，分数保留最高）。')
      : '未达标：选择题需全部答对，且自评达成率 ≥ ' + Math.round(CFG.scoring.passRule.selfCheckRate * 100) + '%。';

    box.className = 'card result ' + (r.pass ? 'is-pass' : 'is-fail');
    box.hidden = false;
    box.innerHTML =
      '<div class="result-head">'
      + '<span class="result-badge">' + (r.pass ? '通关' : '未通关') + '</span>'
      + '<h3 class="result-title">' + esc(lv.title) + '</h3>'
      + '</div>'
      + '<div class="result-stats">'
      + resultStat('本次得分', r.score + ' / ' + r.max)
      + resultStat('选择题', r.correct + ' / ' + r.questionCount + ' 正确')
      + resultStat('自评达成', r.checked + ' / ' + r.itemCount + ' 项')
      + resultStat('历史最高', state.scores[lv.id] !== undefined ? String(state.scores[lv.id]) : '—')
      + '</div>'
      + '<p class="result-text">' + esc(passText) + '</p>'
      + '<div class="result-actions">'
      + '<button type="button" class="btn btn-ghost" data-action="back">返回地图</button>'
      + (nextLv && isCleared(lv.id)
        ? '<button type="button" class="btn btn-primary" data-action="next" data-next="' + nextLv.id + '">挑战下一关：'
        + esc(nextLv.title) + '</button>'
        : '')
      + '<button type="button" class="btn btn-ghost" data-action="retry">再挑战一次</button>'
      + '</div>';
  }

  function resultStat(label, value) {
    return '<div class="result-stat"><span class="stat-label">' + esc(label) + '</span>'
      + '<span class="stat-value">' + esc(value) + '</span></div>';
  }

  /* ---------------- 提交判定 ---------------- */
  function setHint(text, isWarn) {
    var hint = el('submit-hint');
    if (!hint) return;
    hint.textContent = text;
    hint.className = 'submit-info' + (isWarn ? ' is-warn' : '');
  }

  function submitLevel() {
    var found = findLevel(state.levelId);
    if (!found) return;
    var lv = found.level;
    var draft = getDraft(lv.id);
    var missing = [];
    lv.choices.forEach(function (q, qi) {
      if (typeof draft.choices[qi] !== 'number') missing.push(qi);
    });

    if (missing.length) {
      state.result = { missing: missing };
      renderQuestions(found);
      setHint('还有 ' + missing.length + ' 道选择题未作答，请先完成再提交。', true);
      var first = document.querySelector('.q-card.is-missing');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    var correct = 0;
    lv.choices.forEach(function (q, qi) {
      if (draft.choices[qi] === q.answer) correct += 1;
    });
    var checked = lv.selfCheck.items.filter(function (_, ii) { return !!draft.checks[ii]; }).length;
    var choiceRate = correct / lv.choices.length;
    var selfRate = checked / lv.selfCheck.items.length;
    var max = maxScore(lv.tier);
    var score = Math.round(max * (CFG.scoring.weights.choice * choiceRate + CFG.scoring.weights.selfCheck * selfRate));
    var pass = choiceRate >= CFG.scoring.passRule.choiceRate - 1e-9
      && selfRate >= CFG.scoring.passRule.selfCheckRate - 1e-9;

    var prev = state.scores[lv.id];
    var clearedNow = false;
    if (pass) {
      if (prev === undefined || score > prev) { state.scores[lv.id] = score; saveProgress(); }
      clearedNow = prev === undefined;
    }

    state.result = {
      pass: pass,
      score: score,
      max: max,
      correct: correct,
      questionCount: lv.choices.length,
      checked: checked,
      itemCount: lv.selfCheck.items.length,
      clearedNow: clearedNow,
      missing: []
    };

    renderQuestions(found);
    renderSide(found);
    renderResult(found);
    setHint(pass ? '已通关，可继续挑战下一关或返回地图查看总能力分。' : '未达标，可查看解析后再次提交。', !pass);
    el('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    /* 地图：点击关卡节点 */
    el('lines').addEventListener('click', function (e) {
      var node = e.target.closest('.node');
      if (!node || node.disabled) return;
      openLevel(node.getAttribute('data-level'));
    });

    /* 地图：重置进度 */
    el('btn-reset').addEventListener('click', function () {
      if (!window.confirm('确定要清空全部闯关进度吗？此操作不可撤销。')) return;
      state.scores = {};
      state.drafts = {};
      saveProgress();
      renderMap();
    });

    /* 关卡：返回 */
    el('btn-back').addEventListener('click', function () {
      state.result = null;
      renderMap();
      showView('map');
    });

    /* 关卡：选项 / 自评 / 备注 */
    var questions = el('questions');

    questions.addEventListener('change', function (e) {
      var t = e.target;
      var draft = getDraft(state.levelId);
      if (t.name && t.name.indexOf('choice-') === 0) {
        var qi = Number(t.name.split('-')[1]);
        draft.choices[qi] = Number(t.value);
      } else if (t.hasAttribute('data-self')) {
        draft.checks[Number(t.getAttribute('data-self'))] = t.checked;
      } else {
        return;
      }
      // 答案改动后旧判定失效，避免误导
      state.result = null;
      el('result').hidden = true;
      renderQuestions(findLevel(state.levelId));
      setHint('答案已更新，请重新提交判定。', false);
    });

    questions.addEventListener('input', function (e) {
      if (e.target.id !== 'self-note') return;
      getDraft(state.levelId).note = e.target.value;
    });

    /* 结果区按钮 */
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'submit') {
        submitLevel();
      } else if (action === 'back') {
        state.result = null;
        renderMap();
        showView('map');
      } else if (action === 'next') {
        openLevel(btn.getAttribute('data-next'));
      } else if (action === 'retry') {
        var draft = getDraft(state.levelId);
        draft.choices = {};
        draft.checks = {};
        state.result = null;
        renderLevel();
        el('level-head').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    state.scores = loadProgress();
    renderMap();
    bindEvents();
    showView('map');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
