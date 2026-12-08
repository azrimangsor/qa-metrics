/* Shared scoring + questionnaire validation. Runs in the browser and in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QAScoring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN_LEVEL = 1;
  var MAX_LEVEL = 5;
  var MAX_WEIGHT = 100;

  function round(n, dp) {
    var f = Math.pow(10, dp);
    return Math.round(n * f) / f;
  }

  /**
   * answers: { [questionId]: 1..5 | null }  (null = not applicable)
   * Domain score = Σ(questionWeight × rating) / Σ(questionWeight) over answered active questions.
   * Overall index = Σ(domainWeight × domainScore) / Σ(domainWeight) over scored domains.
   */
  function computeScores(questionnaire, answers) {
    answers = answers || {};
    var domains = [];
    var overallNum = 0;
    var overallDen = 0;

    questionnaire.domains.forEach(function (d) {
      var num = 0, den = 0, possible = 0, answered = 0, total = 0;
      d.questions.forEach(function (q) {
        if (!q.active || !(q.weight > 0)) return;
        total++;
        possible += q.weight;
        var r = answers[q.id];
        if (typeof r === 'number' && r >= MIN_LEVEL && r <= MAX_LEVEL) {
          num += q.weight * r;
          den += q.weight;
          answered++;
        }
      });
      var score = den > 0 ? num / den : null;
      if (score !== null && d.weight > 0) {
        overallNum += d.weight * score;
        overallDen += d.weight;
      }
      domains.push({
        id: d.id,
        name: d.name,
        weight: d.weight,
        score: score === null ? null : round(score, 2),
        level: score === null ? null : levelFor(questionnaire, score),
        answered: answered,
        total: total,
        coverage: possible > 0 ? round(den / possible, 2) : 0
      });
    });

    var overall = overallDen > 0 ? overallNum / overallDen : null;
    return {
      overall: overall === null ? null : round(overall, 2),
      overallLevel: overall === null ? null : levelFor(questionnaire, overall),
      domains: domains
    };
  }

  function levelFor(questionnaire, score) {
    var idx = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(score))) - 1;
    var s = questionnaire.scale && questionnaire.scale[idx];
    return s ? s.label : String(idx + 1);
  }

  function activeQuestionIds(questionnaire) {
    var ids = [];
    questionnaire.domains.forEach(function (d) {
      d.questions.forEach(function (q) { if (q.active) ids.push(q.id); });
    });
    return ids;
  }

  /** Validates that every active question has a 1..5 rating or null (N/A) and nothing else is present. */
  function validateAnswers(questionnaire, answers) {
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'Answers must be an object.';
    var ids = activeQuestionIds(questionnaire);
    var allowed = {};
    ids.forEach(function (id) { allowed[id] = true; });
    var keys = Object.keys(answers);
    for (var i = 0; i < keys.length; i++) {
      if (!allowed[keys[i]]) return 'Unknown question: ' + keys[i];
      var v = answers[keys[i]];
      if (v !== null && !(Number.isInteger(v) && v >= MIN_LEVEL && v <= MAX_LEVEL)) return 'Invalid rating for ' + keys[i];
    }
    for (var j = 0; j < ids.length; j++) {
      if (!Object.prototype.hasOwnProperty.call(answers, ids[j])) return 'Missing answer for ' + ids[j];
    }
    return null;
  }

  function isStr(v, max) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max; }
  function isWeight(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v <= MAX_WEIGHT; }

  /** Returns an array of error strings; empty array means valid. */
  function validateQuestionnaire(q) {
    var errors = [];
    if (!q || typeof q !== 'object') return ['Questionnaire must be an object.'];
    if (!isStr(q.title, 200)) errors.push('Title is required (max 200 chars).');
    if (typeof q.introduction !== 'string' || q.introduction.length > 2000) errors.push('Introduction must be text (max 2000 chars).');
    if (!Array.isArray(q.scale) || q.scale.length !== MAX_LEVEL) errors.push('Scale must have exactly 5 levels.');
    else q.scale.forEach(function (s, i) {
      if (!s || s.value !== i + 1) errors.push('Scale level ' + (i + 1) + ' must have value ' + (i + 1) + '.');
      if (!s || !isStr(s.label, 60)) errors.push('Scale level ' + (i + 1) + ' needs a label (max 60 chars).');
      if (!s || typeof s.description !== 'string' || s.description.length > 2000) errors.push('Scale level ' + (i + 1) + ' description too long.');
    });
    if (!Array.isArray(q.domains) || q.domains.length < 3) errors.push('At least 3 skill domains are needed for a spider chart.');
    if (Array.isArray(q.domains) && q.domains.length > 20) errors.push('At most 20 skill domains are allowed.');
    var seen = {};
    var anyDomainWeight = false;
    (q.domains || []).forEach(function (d, di) {
      var label = 'Domain ' + (di + 1);
      if (!d || typeof d !== 'object') { errors.push(label + ' is invalid.'); return; }
      if (!isStr(d.id, 80) || !/^[a-z0-9][a-z0-9-]*$/.test(d.id)) errors.push(label + ' id must be lowercase letters, digits and dashes.');
      else if (seen[d.id]) errors.push(label + ' id "' + d.id + '" is duplicated.');
      else seen[d.id] = true;
      if (!isStr(d.name, 80)) errors.push(label + ' needs a name (max 80 chars).');
      if (typeof d.description !== 'string' || d.description.length > 2000) errors.push(label + ' description too long.');
      if (!isWeight(d.weight)) errors.push(label + ' weight must be between 0 and ' + MAX_WEIGHT + '.');
      else if (d.weight > 0) anyDomainWeight = true;
      if (d.roleLabels !== undefined && (!Array.isArray(d.roleLabels) || d.roleLabels.length !== MAX_LEVEL || d.roleLabels.some(function (r) { return typeof r !== 'string' || r.length > 80; }))) errors.push(label + ' role labels must be 5 short texts.');
      if (!Array.isArray(d.questions) || d.questions.length === 0) { errors.push(label + ' needs at least one question.'); return; }
      if (d.questions.length > 100) errors.push(label + ' has too many questions (max 100).');
      var activeWeighted = 0;
      d.questions.forEach(function (qq, qi) {
        var ql = label + ', question ' + (qi + 1);
        if (!qq || typeof qq !== 'object') { errors.push(ql + ' is invalid.'); return; }
        if (!isStr(qq.id, 160) || !/^[a-z0-9][a-z0-9.-]*$/.test(qq.id)) errors.push(ql + ' id must be lowercase letters, digits, dots and dashes.');
        else if (seen['q:' + qq.id]) errors.push(ql + ' id "' + qq.id + '" is duplicated.');
        else seen['q:' + qq.id] = true;
        if (!isStr(qq.skill, 160)) errors.push(ql + ' needs a skill name (max 160 chars).');
        if (!isWeight(qq.weight)) errors.push(ql + ' weight must be between 0 and ' + MAX_WEIGHT + '.');
        if (typeof qq.active !== 'boolean') errors.push(ql + ' active flag must be true/false.');
        if (!Array.isArray(qq.levels) || qq.levels.length !== MAX_LEVEL || qq.levels.some(function (l) { return !isStr(l, 500); })) errors.push(ql + ' needs 5 level descriptions (max 500 chars each).');
        if (qq.active && qq.weight > 0) activeWeighted++;
      });
      if (activeWeighted === 0) errors.push(label + ' needs at least one active question with weight above 0.');
    });
    if (Array.isArray(q.domains) && q.domains.length && !anyDomainWeight) errors.push('At least one domain must have a weight above 0.');
    return errors;
  }

  return {
    MIN_LEVEL: MIN_LEVEL,
    MAX_LEVEL: MAX_LEVEL,
    MAX_WEIGHT: MAX_WEIGHT,
    computeScores: computeScores,
    validateAnswers: validateAnswers,
    validateQuestionnaire: validateQuestionnaire,
    activeQuestionIds: activeQuestionIds,
    levelFor: levelFor
  };
});
