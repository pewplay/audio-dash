/* Audio Dash — PewPlay original.
   Fly through a tunnel shaped by music: three songs composed and played
   from code with WebAudio, or your own audio file analysed on your device.
   Hold anywhere to rise, release to fall. Zero-bar HUD: track top-left,
   big time top-centre, red fullscreen + pause/sound top-right.
   No assets, no network. */
(function () {
  'use strict';
  var GAME_ID = 'audio-dash';
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (window.matchMedia && matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

  /* ---------- Original tracks, composed as data and played from code ---------- */
  // chords: [semitone offset from root, 1 = minor]; lead: semitone offsets, null = rest (16 steps/bar)
  var TRACKS = [
    { id: 'first-light', name: 'First Light', bpm: 96, bars: 32, root: 45, wave: 'triangle',
      desc: 'First Light — a gentle 96 BPM sunrise groove, about 80 seconds. Wide, forgiving tunnel.',
      chords: [[0, 1], [8, 0], [3, 0], [10, 0]],
      lead: [12, null, 15, null, 19, null, 15, null, 17, null, 15, 12, null, 10, 12, null],
      bass: [0, null, null, 0, null, null, 12, null, 0, null, null, 0, null, 10, null, null], seed: 1.7 },
    { id: 'metro-rain', name: 'Metro Rain', bpm: 116, bars: 36, root: 43, wave: 'square',
      desc: 'Metro Rain — a busier 116 BPM city pulse, about 75 seconds. The tunnel twists more.',
      chords: [[0, 1], [0, 1], [8, 0], [5, 1]],
      lead: [19, null, 17, 15, null, 17, null, 22, 19, null, 17, 15, 14, null, 15, null],
      bass: [0, null, 0, null, 12, null, 0, null, 0, null, 0, null, 15, null, 12, null], seed: 4.2 },
    { id: 'solar-sprint', name: 'Solar Sprint', bpm: 138, bars: 40, root: 47, wave: 'sawtooth',
      desc: 'Solar Sprint — a fast 138 BPM dash, about 70 seconds. Loud drops squeeze the gap hard.',
      chords: [[0, 1], [10, 0], [8, 0], [10, 0]],
      lead: [24, 22, null, 19, 22, null, 19, 17, 19, null, 22, 24, null, 22, 19, null],
      bass: [0, 0, null, 0, null, 0, 12, null, 0, 0, null, 0, null, 10, 12, null], seed: 7.9 }
  ];
  var GAPS = { wide: 0.215, normal: 0.188, narrow: 0.163 };
  var COL = 0.1; // seconds per tunnel column

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fmt(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function smooth(arr, win) {
    var out = new Array(arr.length), half = Math.floor(win / 2), sum = 0, i, j;
    for (i = 0; i < arr.length; i++) {
      sum = 0; var n = 0;
      for (j = Math.max(0, i - half); j <= Math.min(arr.length - 1, i + half); j++) { sum += arr[j]; n++; }
      out[i] = sum / n;
    }
    return out;
  }

  /* Build tunnel columns {center, half, amp} for a built-in track. */
  function trackColumns(track, gapKey) {
    var dur = track.bars * 4 * 60 / track.bpm;
    var n = Math.ceil(dur / COL) + 2;
    var center = [], amp = [], i, t;
    var stepDur = 60 / track.bpm / 4;
    for (i = 0; i < n; i++) {
      t = i * COL;
      var frac = t / dur;
      var section = frac < 0.125 ? 0.45 : frac < 0.375 ? 0.72 : frac < 0.625 ? 0.88 : frac < 0.875 ? 1 : 0.55;
      var beat = (t / (60 / track.bpm)) % 1;
      var pulse = Math.exp(-beat * 6);
      var step = Math.floor(t / stepDur) % 16;
      var leadOn = track.lead[step] !== null ? 1 : 0;
      amp.push(clamp(0.16 + 0.5 * section + 0.34 * pulse * section + 0.12 * leadOn, 0, 1));
      var leadNorm = leadOn ? (track.lead[step] - 17) / 14 : 0;
      center.push(0.5 + 0.135 * Math.sin(t * 0.62 + track.seed) + 0.065 * Math.sin(t * 1.13 + track.seed * 2) - 0.05 * leadNorm);
    }
    center = smooth(center, 15); amp = smooth(amp, 3);
    return finishColumns(center, amp, dur, gapKey);
  }

  /* Tunnel from a decoded audio buffer: loudness squeezes the gap,
     brightness (zero-crossing rate) steers the tunnel up and down. */
  function bufferColumns(buffer, gapKey) {
    var dur = buffer.duration, n = Math.ceil(dur / COL) + 2;
    var ch = buffer.getChannelData(0);
    var ch2 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    var sr = buffer.sampleRate, per = Math.floor(sr * COL);
    var rawAmp = [], bright = [], i, j;
    for (i = 0; i < n; i++) {
      var start = i * per, sum = 0, cross = 0, prev = 0, cnt = 0;
      var step = Math.max(1, Math.floor(per / 2205));
      for (j = start; j < Math.min(ch.length, start + per); j += step) {
        var v = ch2 ? (ch[j] + ch2[j]) / 2 : ch[j];
        sum += v * v; cnt++;
        if ((v >= 0) !== (prev >= 0)) cross++;
        prev = v;
      }
      rawAmp.push(cnt ? Math.sqrt(sum / cnt) : 0);
      bright.push(cnt ? cross / cnt : 0);
    }
    var sorted = rawAmp.slice().sort(function (a, b) { return a - b; });
    var ref = sorted[Math.floor(sorted.length * 0.95)] || 1;
    var bSorted = bright.slice().sort(function (a, b) { return a - b; });
    var bRef = bSorted[Math.floor(bSorted.length * 0.9)] || 1;
    var amp = smooth(rawAmp.map(function (v) { return clamp(v / ref, 0, 1); }), 3);
    var center = smooth(bright.map(function (v) { return 0.66 - 0.34 * clamp(v / bRef, 0, 1); }), 25);
    // keep the tunnel reachable: limit how fast the centre can move
    for (i = 1; i < center.length; i++) center[i] = center[i - 1] + clamp(center[i] - center[i - 1], -0.035, 0.035);
    return finishColumns(center, amp, dur, gapKey);
  }

  function finishColumns(center, amp, dur, gapKey) {
    var base = GAPS[gapKey] || GAPS.normal, cols = [], i;
    for (i = 0; i < center.length; i++) {
      var t = i * COL, frac = clamp(t / dur, 0, 1);
      var half = Math.max(0.108, base - 0.03 * frac - 0.042 * amp[i]);
      var c = clamp(center[i], half + 0.03, 1 - half - 0.03);
      if (t < 3.5) { var k = t / 3.5; c = 0.5 + (c - 0.5) * k; half = 0.44 + (half - 0.44) * k; }
      if (dur - t < 2) half = Math.min(0.42, half + (2 - (dur - t)) * 0.1);
      cols.push({ c: c, h: half, a: amp[i] });
    }
    return { cols: cols, dur: dur };
  }
  function colAt(t) {
    var i = clamp(Math.floor(t / COL), 0, run.cols.length - 1);
    var j = Math.min(run.cols.length - 1, i + 1), f = clamp(t / COL - i, 0, 1);
    var a = run.cols[i], b = run.cols[j];
    return { c: a.c + (b.c - a.c) * f, h: a.h + (b.h - a.h) * f, a: a.a + (b.a - a.a) * f };
  }

  /* ---------- Audio engine (all sounds generated) ---------- */
  var actx = null, master = null, noiseBuf = null;
  var muted = !!store.get('muted', false);
  function ensureAudio() {
    if (actx) { if (actx.state === 'suspended' && state !== 'paused') actx.resume(); return actx; }
    var AC = window.AudioContext || window.webkitAudioContext;
    actx = new AC();
    var comp = actx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 6;
    master = actx.createGain(); master.gain.value = muted ? 0 : 0.9;
    master.connect(comp); comp.connect(actx.destination);
    noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return actx;
  }
  function env(g, t, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
  }
  function tone(type, freq, t, dec, peak, dest) {
    var o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    env(g, t, peak, dec); o.connect(g); g.connect(dest || master);
    o.start(t); o.stop(t + dec + 0.05);
    return o;
  }
  function noise(t, dec, peak, filterType, freq, q) {
    var s = actx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    var f = actx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q || 0.8;
    var g = actx.createGain(); env(g, t, peak, dec);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t, Math.random()); s.stop(t + dec + 0.05);
  }
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  var schedTimer = null, nextStep = 0, nextStepTime = 0;
  function scheduleStep(track, step, t) {
    var bar = Math.floor(step / 16), s = step % 16;
    if (bar >= track.bars) return;
    var frac = bar / track.bars;
    var section = frac < 0.125 ? 0 : frac < 0.375 ? 1 : frac < 0.625 ? 2 : frac < 0.875 ? 3 : 1;
    var chord = track.chords[bar % track.chords.length];
    var root = track.root + chord[0];
    var third = chord[1] ? 3 : 4;
    if (s === 0) { // pad
      [0, third, 7, 12].forEach(function (iv) {
        var o = tone('triangle', midiHz(root + 12 + iv), t, 60 / track.bpm * 4, 0.045);
        o.detune.value = (iv % 2 ? 4 : -4);
      });
    }
    if (section >= 1 && s % 4 === 0) { // kick
      var k = tone('sine', 130, t, 0.24, 0.5);
      k.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    }
    if (section >= 2 && (s === 4 || s === 12)) noise(t, 0.16, 0.16, 'bandpass', 1900, 0.7); // snare
    if (section >= 1 && s % 4 === 2) noise(t, 0.05, 0.07, 'highpass', 7500); // hat
    if (section >= 3 && s % 2 === 1) noise(t, 0.03, 0.035, 'highpass', 9000);
    var b = track.bass[s];
    if (section >= 1 && b !== null) {
      var f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 620; f.connect(master);
      tone('sawtooth', midiHz(root + b), t, 0.22, 0.14, f);
    }
    var lead = track.lead[s];
    if (lead !== null && (section >= 1 || s % 4 === 0)) {
      var note = root + 12 + lead + (bar % 8 >= 6 ? 0 : 0);
      tone(track.wave, midiHz(note), t, 0.34, track.wave === 'sawtooth' ? 0.055 : 0.09);
      if (section >= 3) tone('triangle', midiHz(note + 12), t, 0.2, 0.03);
    }
  }
  function startScheduler(track, startAt) {
    stopScheduler();
    nextStep = 0; nextStepTime = startAt;
    var stepDur = 60 / track.bpm / 4;
    schedTimer = setInterval(function () {
      while (nextStepTime < actx.currentTime + 0.18 && nextStep < track.bars * 16) {
        scheduleStep(track, nextStep, nextStepTime);
        nextStep++; nextStepTime += stepDur;
      }
    }, 25);
  }
  function stopScheduler() { if (schedTimer) { clearInterval(schedTimer); schedTimer = null; } }
  function crashSound() {
    if (!actx) return;
    var t = actx.currentTime;
    noise(t, 0.4, 0.25, 'lowpass', 900);
    var o = tone('sawtooth', 320, t, 0.5, 0.12);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.45);
  }
  function fanfare() {
    if (!actx) return;
    var t = actx.currentTime;
    [60, 64, 67, 72].forEach(function (m, i) { tone('triangle', midiHz(m), t + i * 0.13, 0.5, 0.12); });
  }

  /* ---------- Game state ---------- */
  var canvas = $('board'), ctx = canvas.getContext('2d');
  var state = 'menu'; // menu | playing | paused | over
  var run = null;     // {cols,dur,name,key,track?,buffer?,source?,startAt}
  var ship = { y: 0.5, vy: 0 };
  var holds = {};
  var trail = [], particles = [];
  var lastTs = 0, raf = 0, elapsed = 0;
  var selTrack = clamp(store.get('track', 0), 0, 2);
  var selGap = store.get('gap', 'normal'); if (!GAPS[selGap]) selGap = 'normal';
  var theme = (window.PewPlayTheme && PewPlayTheme.get()) || 'dark';
  window.addEventListener('pewplay-theme', function (e) { theme = (e.detail && e.detail.theme) || theme; draw(); });

  function bestKey(key) { return 'best:' + key; }
  function getBest(key) { return store.get(bestKey(key), 0) || 0; }
  function holding() { for (var k in holds) if (holds[k]) return true; return false; }

  function refreshStart() {
    document.querySelectorAll('[data-track]').forEach(function (b) {
      var on = +b.dataset.track === selTrack;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    document.querySelectorAll('[data-gap]').forEach(function (b) {
      var on = b.dataset.gap === selGap;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    var tr = TRACKS[selTrack];
    $('track-desc').textContent = tr.desc + ' Best: ' + fmt(getBest(tr.id)) + '.';
    var parts = TRACKS.map(function (x) { return x.name + ' ' + fmt(getBest(x.id)); });
    $('record').textContent = 'Best times — ' + parts.join(' · ');
  }
  document.querySelectorAll('[data-track]').forEach(function (b) {
    b.addEventListener('click', function () { selTrack = +b.dataset.track; store.set('track', selTrack); refreshStart(); b.blur(); });
  });
  document.querySelectorAll('[data-gap]').forEach(function (b) {
    b.addEventListener('click', function () { selGap = b.dataset.gap; store.set('gap', selGap); refreshStart(); b.blur(); });
  });

  function show(el, on) { el.classList.toggle('hidden', !on); }
  function showHud(on) {
    show($('hud-mode'), on); show($('scoreboard'), on); show($('hint'), on);
  }
  function openMenu() {
    stopRunAudio();
    state = 'menu'; holds = {};
    show($('overlay'), false); showHud(false); show($('start'), true);
    refreshStart();
  }
  function stopRunAudio() {
    stopScheduler();
    if (run && run.source) { try { run.source.onended = null; run.source.stop(); } catch (e) {} run.source = null; }
    if (actx && actx.state === 'suspended') actx.resume();
  }

  function beginRun(data) {
    ensureAudio();
    stopRunAudio();
    run = data;
    ship = { y: 0.5, vy: 0 }; trail = []; particles = []; holds = {};
    elapsed = 0;
    run.startAt = actx.currentTime + 0.35;
    if (run.track) startScheduler(run.track, run.startAt);
    if (run.buffer) {
      var src = actx.createBufferSource(); src.buffer = run.buffer; src.connect(master);
      src.start(run.startAt); run.source = src;
    }
    if (master) { master.gain.cancelScheduledValues(actx.currentTime); master.gain.value = muted ? 0 : 0.9; }
    $('hud-mode-name').textContent = run.name;
    $('hud-mode-sub').textContent =
      (run.gap ? run.gap.charAt(0).toUpperCase() + run.gap.slice(1) + ' tunnel' : 'Normal tunnel') +
      (run.track ? ' · ' + run.track.bpm + ' BPM' : ' · your song');
    $('best').textContent = fmt(getBest(run.key));
    $('time').textContent = '0:00';
    $('progress-fill').style.width = '0%';
    show($('start'), false); show($('overlay'), false); showHud(true);
    state = 'playing';
    resize();
    $('live').textContent = run.name + ' started. Hold to rise, release to fall.';
    lastTs = performance.now();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  $('btn-play').addEventListener('click', function () {
    var tr = TRACKS[selTrack];
    var built = trackColumns(tr, selGap);
    beginRun({ cols: built.cols, dur: built.dur, name: tr.name, key: tr.id, track: tr, gap: selGap });
  });

  $('btn-upload').addEventListener('click', function () { $('file').click(); });
  $('file').addEventListener('change', function () {
    var file = $('file').files && $('file').files[0];
    $('file').value = '';
    if (!file) return;
    ensureAudio();
    $('upload-note').textContent = 'Reading “' + file.name + '”…';
    file.arrayBuffer().then(function (buf) { return actx.decodeAudioData(buf); }).then(function (buffer) {
      if (buffer.duration < 8) {
        $('upload-note').textContent = 'That song is too short — pick one of at least 8 seconds.';
        return;
      }
      var name = file.name.replace(/\.[^.]+$/, '');
      var built = bufferColumns(buffer, selGap);
      $('upload-note').textContent = 'MP3, WAV, OGG or M4A. Best time is saved per song name.';
      beginRun({ cols: built.cols, dur: built.dur, name: name, key: 'upload:' + name.toLowerCase(), buffer: buffer, gap: selGap });
    }).catch(function () {
      $('upload-note').textContent = 'Sorry, that file could not be read as audio. Try MP3, WAV, OGG or M4A.';
    });
  });

  function endRun(finished) {
    state = 'over'; holds = {};
    var t = finished ? run.dur : Math.max(0, elapsed);
    var best = getBest(run.key), isBest = t > best;
    if (isBest) { best = t; store.set(bestKey(run.key), Math.round(t * 10) / 10); }
    $('best').textContent = fmt(best);
    stopScheduler();
    if (run.source) { try { run.source.stop(); } catch (e) {} run.source = null; }
    if (finished) fanfare(); else { crashSound(); burst(); }
    var pct = Math.round(clamp(t / run.dur, 0, 1) * 100);
    $('ov-title').textContent = finished ? 'Song complete' : 'Crashed';
    $('ov-text').textContent = finished
      ? 'You rode “' + run.name + '” to the very end — ' + fmt(t) + (isBest ? ', a new best!' : '. Best: ' + fmt(best) + '.')
      : 'You survived ' + fmt(t) + ' of “' + run.name + '” (' + pct + '%)' + (isBest ? ' — a new best!' : '. Best: ' + fmt(best) + '.');
    $('ov-primary').textContent = 'Play again';
    show($('overlay'), true);
    $('live').textContent = $('ov-text').textContent;
    $('ov-primary').focus();
    draw();
  }
  function burst() {
    if (reduced) return;
    for (var i = 0; i < 26; i++) {
      var a = Math.random() * Math.PI * 2, sp = 0.15 + Math.random() * 0.5;
      particles.push({ x: shipX(), y: ship.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.7 });
    }
  }

  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused'; holds = {};
    if (actx) actx.suspend();
    $('ov-title').textContent = 'Paused';
    $('ov-text').textContent = '“' + run.name + '” is paused at ' + fmt(elapsed) + '. Hold to rise, release to fall.';
    $('ov-primary').textContent = 'Resume';
    show($('overlay'), true);
    $('ov-primary').focus();
  }
  function resumeGame() {
    if (state !== 'paused') return;
    show($('overlay'), false);
    state = 'playing';
    if (actx) actx.resume();
    lastTs = performance.now();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  $('btn-pause').addEventListener('click', function () { this.blur(); if (state === 'playing') pauseGame(); });
  $('ov-primary').addEventListener('click', function () {
    this.blur();
    if (state === 'paused') resumeGame();
    else if (state === 'over' && run) {
      var again = { cols: run.cols, dur: run.dur, name: run.name, key: run.key, track: run.track, buffer: run.buffer, gap: run.gap };
      beginRun(again);
    }
  });
  $('ov-secondary').addEventListener('click', function () { this.blur(); openMenu(); });

  function refreshSound() {
    $('btn-sound').setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    $('btn-sound').setAttribute('aria-pressed', String(!muted));
    $('btn-sound').querySelector('.wave').style.opacity = muted ? '0.25' : '1';
    if (master && actx) master.gain.setTargetAtTime(muted ? 0 : 0.9, actx.currentTime, 0.03);
  }
  $('btn-sound').addEventListener('click', function () {
    muted = !muted; store.set('muted', muted); refreshSound(); this.blur();
  });

  /* ---------- Input: one hold, many ways to press it ---------- */
  function setHold(id, on) { holds[id] = on; }
  canvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType !== 'mouse') document.body.classList.add('touch');
    if (state !== 'playing') return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    setHold('canvas:' + e.pointerId, true);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) {
    canvas.addEventListener(ev, function (e) { setHold('canvas:' + e.pointerId, false); });
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (state === 'playing') { e.preventDefault(); pauseGame(); }
      else if (state === 'paused') { e.preventDefault(); resumeGame(); }
      return;
    }
    if (state !== 'playing') return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      if (!e.repeat) setHold('key:' + e.code, true);
    }
  });
  window.addEventListener('keyup', function (e) { setHold('key:' + e.code, false); });
  window.addEventListener('blur', function () { holds = {}; });
  document.addEventListener('visibilitychange', function () { if (document.hidden) pauseGame(); });

  /* ---------- Loop & drawing ---------- */
  var W = 0, H = 0, DPR = 1;
  function resize() {
    var r = canvas.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(280, r.width); H = Math.max(200, r.height);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    draw();
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(function () { if (state !== 'menu') resize(); }).observe(canvas);
  function shipX() { return W * (W < H ? 0.3 : 0.27); }

  function frame(ts) {
    if (state !== 'playing') return;
    var dt = clamp((ts - lastTs) / 1000, 0, 0.05); lastTs = ts;
    elapsed = actx ? clamp(actx.currentTime - run.startAt, 0, run.dur) : elapsed + dt;
    if (elapsed < 3.2) { // get ready: ship rides the centre, no crash yet
      var readyCol = colAt(elapsed);
      ship.y += (readyCol.c - ship.y) * Math.min(1, dt * 3);
      ship.vy = 0;
    } else {
    // physics in fixed substeps so a slow frame cannot tunnel through a bar
    var steps = Math.max(1, Math.ceil(dt / (1 / 240))), sdt = dt / steps, i;
    for (i = 0; i < steps; i++) {
      ship.vy += (holding() ? -2.2 : 1.5) * sdt;
      ship.vy *= Math.exp(-1.35 * sdt);
      ship.vy = clamp(ship.vy, -0.7, 0.7);
      ship.y += ship.vy * sdt;
    }
    }
    trail.push(ship.y); if (trail.length > 26) trail.shift();
    $('time').textContent = fmt(elapsed);
    $('progress-fill').style.width = (clamp(elapsed / run.dur, 0, 1) * 100) + '%';
    var here = colAt(elapsed), r = 0.017;
    if (elapsed >= run.dur - 0.02) { draw(); endRun(true); return; }
    if (elapsed > 3.2 && (ship.y - r < here.c - here.h || ship.y + r > here.c + here.h)) { draw(); endRun(false); return; }
    draw();
    raf = requestAnimationFrame(frame);
  }

  var PAL = {
    dark: { bgTop: '#0e2a33', bgBot: '#17453f', grid: 'rgba(253,243,223,.09)', top: '#2ea8a0', bottom: '#e86a4e', hot: '#f2c14e', line: '#f2c14e', ship: '#ff6b5e', sun: 'rgba(242,193,78,.20)', ink: '#fdf3df' },
    light: { bgTop: '#fdf0d7', bgBot: '#f6cf96', grid: 'rgba(120,85,30,.12)', top: '#17857c', bottom: '#e86a4e', hot: '#d93a22', line: '#c98a12', ship: '#e0483a', sun: 'rgba(242,193,78,.45)', ink: '#22332e' }
  };
  function draw() {
    if (!W || !H) return;
    var p = PAL[theme] || PAL.dark;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, p.bgTop); bgGrad.addColorStop(1, p.bgBot);
    ctx.fillStyle = bgGrad; ctx.fillRect(0, 0, W, H);
    // low sun glow behind the tunnel, drifting slowly with the song
    var sunX = W * 0.82, sunY = H * 0.3, sunR = Math.max(W, H) * 0.34;
    var sunGrad = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR);
    sunGrad.addColorStop(0, p.sun); sunGrad.addColorStop(1, 'rgba(242,193,78,0)');
    ctx.fillStyle = sunGrad; ctx.fillRect(0, 0, W, H);
    if (!run) return;
    var t = state === 'menu' ? 0 : elapsed;
    var windowSec = W < H ? 5.6 : 7.2;
    var sx = shipX(), pxPerSec = W / windowSec;
    // beat grid
    ctx.strokeStyle = p.grid; ctx.lineWidth = 1;
    var firstBeat = Math.ceil((t - sx / pxPerSec));
    for (var bt = firstBeat; bt < t + windowSec; bt++) {
      var bx = sx + (bt - t) * pxPerSec;
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx, H); ctx.stroke();
    }
    // waveform bars
    var barW = Math.max(8, W / 74), gap = 6;
    for (var x = -barW; x < W + barW; x += barW + gap) {
      var bt2 = t + (x + barW / 2 - sx) / pxPerSec;
      if (bt2 < -0.2 || bt2 > run.dur + 0.2) continue;
      var col = colAt(clamp(bt2, 0, run.dur));
      var topY = (col.c - col.h) * H, botY = (col.c + col.h) * H;
      var hot = col.a > 0.82;
      ctx.fillStyle = hot ? p.hot : p.top;
      roundBar(x, -6, barW, topY + 6, true);
      ctx.fillStyle = hot ? p.hot : p.bottom;
      roundBar(x, botY, barW, H - botY + 6, false);
    }
    // centre guide
    ctx.strokeStyle = p.line; ctx.lineWidth = 2.5; ctx.setLineDash([2, 7]); ctx.lineCap = 'round';
    ctx.beginPath();
    for (var gx = 0; gx <= W; gx += 14) {
      var gt = t + (gx - sx) / pxPerSec;
      var gy = colAt(clamp(gt, 0, run.dur)).c * H;
      if (gx === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy);
    }
    ctx.stroke(); ctx.setLineDash([]);
    // trail
    if (!reduced && trail.length > 1) {
      ctx.strokeStyle = p.ship; ctx.globalAlpha = 0.35; ctx.lineWidth = 3; ctx.lineJoin = 'round';
      ctx.beginPath();
      trail.forEach(function (y, i) {
        var tx = sx - (trail.length - 1 - i) * 5;
        if (i === 0) ctx.moveTo(tx, y * H); else ctx.lineTo(tx, y * H);
      });
      ctx.stroke(); ctx.globalAlpha = 1;
    }
    // particles
    particles = particles.filter(function (pt) { return pt.life > 0; });
    particles.forEach(function (pt) {
      pt.life -= 0.016; pt.x += pt.vx * 8; pt.y += pt.vy * 0.016;
      ctx.globalAlpha = clamp(pt.life, 0, 1); ctx.fillStyle = p.ship;
      ctx.beginPath(); ctx.arc(pt.x, pt.y * H, 4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
    // ship: coral dart with white core, tilted by vertical speed
    var sy = ship.y * H, tilt = clamp(ship.vy * 0.55, -0.5, 0.5);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(tilt);
    ctx.fillStyle = p.ship;
    ctx.beginPath();
    ctx.moveTo(21, 0); ctx.lineTo(-15, -12); ctx.lineTo(-7, 0); ctx.lineTo(-15, 12); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,252,244,.9)'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(2, 0, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (elapsed < 3.5 && state === 'playing') {
      ctx.fillStyle = p.ink;
      ctx.font = '800 ' + Math.max(17, Math.min(26, W * 0.026)) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(elapsed < 3.2 ? 'Get ready…' : holding() ? 'Rising…' : 'Hold to rise · release to fall', W / 2, H - 62);
    }
  }
  function roundBar(x, y, w, h, hang) {
    if (h <= 0) return;
    var r = Math.min(w / 2, h, 8);
    ctx.beginPath();
    if (hang) { // bar hanging from the top: rounded lower end
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    } else { // bar rising from the bottom: rounded upper end
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h);
    }
    ctx.closePath(); ctx.fill();
  }

  /* ---------- Fullscreen: red button inside the game, also in menu ----------
     Safari on iPhone has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', function () { syncFs(); resize(); });
  document.addEventListener('webkitfullscreenchange', function () { syncFs(); resize(); });
  btnFs.addEventListener('click', function () {
    this.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  refreshStart(); refreshSound(); resize();
  // small read-only handle for automated checks
  window.AudioDash = {
    state: function () {
      var here = run ? colAt(elapsed) : null;
      return { state: state, t: elapsed, dur: run ? run.dur : 0, y: ship.y, vy: ship.vy,
               center: here ? here.c : 0.5, half: here ? here.h : 0.4, name: run ? run.name : null };
    }
  };
})();
