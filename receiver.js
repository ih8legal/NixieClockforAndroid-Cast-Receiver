/*
 * Nixie Clock web receiver for Google Cast.
 *
 * The Android app sends the "cast" clock settings over a custom message channel; this page renders
 * the clock itself (so it keeps running even if the phone leaves). It is a port of
 * NixieClockView.kt. Without Cast (opened in a normal browser) it uses the defaults below, which
 * can be overridden with URL parameters, e.g. ?effect=4&wave=1&showSeconds=1
 *
 * Digit images: "Nixie Digits 1.0" by jrandomnoob, CC BY 3.0 (see NOTICE.md).
 */
(() => {
  'use strict';

  const NAMESPACE = 'urn:x-cast:com.ih8legal.nixieclock';

  const DEFAULTS = {
    use24h: false,
    leadingZero: false,
    showSeconds: false,
    blinkColons: true,
    drift: true,
    brightness: 100,
    effect: 0, // 0 instant, 1 crossfade, 2 slot roll, 3 full sweep, 4 count up, 5 count down
    wave: false,
    animSpeed: 100,
    antiPoison: 0, // minutes, 0 = off
    nightMode: 0, // 0 off, 1 schedule
    nightDim: 15,
    nightStart: 22,
    nightEnd: 7,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  const cfg = Object.assign({}, DEFAULTS);
  try {
    const saved = localStorage.getItem('nixieConfig');
    if (saved) Object.assign(cfg, JSON.parse(saved));
  } catch (e) { /* storage unavailable */ }
  applyUrlParams();

  function applyUrlParams() {
    const params = new URLSearchParams(location.search);
    for (const key of Object.keys(DEFAULTS)) {
      if (!params.has(key)) continue;
      const raw = params.get(key);
      const type = typeof DEFAULTS[key];
      if (type === 'boolean') cfg[key] = raw === '1' || raw === 'true';
      else if (type === 'number') cfg[key] = Number(raw);
      else cfg[key] = raw;
    }
  }

  // ---- Constants (same geometry as the Android view; source images are 384x512) ----
  const COLON = -1;
  const BLANK = -1;
  const HIDDEN = -2;
  const UNSET = -3;
  const KIND_NONE = 0;
  const KIND_FADE = 1;
  const KIND_ROLL = 2;
  const IMG_H = 512;
  const DIGIT_W = 384;
  const DOT_W = 256;
  const DIGIT_ADVANCE = 236;
  const COLON_ADVANCE = 112;
  const DOT_OFFSET_Y = 78;
  const COLON_DIM = 0.15;
  const FADE_MS = 400;
  const STEP_MS = 60;
  const WAVE_MS = 110;
  const DEMO_MS = 2500;
  const NIGHT_PREVIEW_MS = 4000;
  const TOTAL_IMAGES = 11;

  // ---- Images ----
  const canvas = document.getElementById('clock');
  const g = canvas.getContext('2d');
  let loaded = 0;
  const digits = [];
  let dot = null;

  function loadImage(src) {
    const img = new Image();
    img.onload = () => {
      loaded += 1;
      if (loaded === TOTAL_IMAGES) update();
    };
    img.src = src;
    return img;
  }
  for (let i = 0; i < 10; i += 1) digits.push(loadImage(`img/nixie_${i}.png`));
  dot = loadImage('img/nixie_dot.png');

  // ---- Time in the phone's time zone ----
  let formatter = null;
  let formatterZone = null;
  function timeParts(date) {
    if (formatterZone !== cfg.timeZone) {
      formatterZone = cfg.timeZone;
      const options = { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' };
      try {
        formatter = new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: cfg.timeZone }, options));
      } catch (e) {
        formatter = new Intl.DateTimeFormat('en-GB', options);
      }
    }
    const parts = formatter.formatToParts(date);
    const get = (type) => parseInt(parts.find((p) => p.type === type).value, 10);
    return { hour: get('hour') % 24, minute: get('minute'), second: get('second') };
  }

  // ---- Tubes ----
  const tubes = [];
  for (let i = 0; i < 6; i += 1) tubes.push({ target: UNSET, prev: BLANK, startMs: 0, kind: KIND_NONE, steps: [] });
  const want = new Array(6).fill(HIDDEN);
  const demoDigits = new Array(6).fill(0);
  let demoUntil = 0;
  let nightPreviewUntil = 0;
  let cycleRequested = false;
  let lastMinuteKey = -1;
  let stepMs = STEP_MS;
  let fadeMs = FADE_MS;
  let waveMs = WAVE_MS;

  function fillWanted(t, nowMs) {
    let hour = t.hour;
    if (!cfg.use24h) {
      hour %= 12;
      if (hour === 0) hour = 12;
    }
    want[0] = cfg.leadingZero || hour >= 10 ? Math.floor(hour / 10) : BLANK;
    want[1] = hour % 10;
    want[2] = Math.floor(t.minute / 10);
    want[3] = t.minute % 10;
    if (cfg.showSeconds) {
      want[4] = Math.floor(t.second / 10);
      want[5] = t.second % 10;
    } else {
      want[4] = HIDDEN;
      want[5] = HIDDEN;
    }
    if (nowMs < demoUntil) {
      for (let i = 0; i < 6; i += 1) if (want[i] >= 0) want[i] = demoDigits[i];
    }
  }

  function stagger(order) {
    return cfg.wave ? order * waveMs : 0;
  }

  function begin(tube, to, effect, startMs) {
    tube.prev = tube.target;
    tube.target = to;
    tube.startMs = startMs;
    tube.kind = KIND_NONE;
    if (to === BLANK) return;
    switch (effect) {
      case 1:
        tube.kind = KIND_FADE;
        break;
      case 2: {
        const from = tube.prev;
        const count = from >= 0 ? (to - from + 10) % 10 : 0;
        if (count > 0) {
          tube.steps = Array.from({ length: count }, (_, i) => (from + 1 + i) % 10);
          tube.kind = KIND_ROLL;
        }
        break;
      }
      case 3:
        tube.steps = Array.from({ length: 10 }, (_, i) => i);
        if (to !== 9) tube.steps.push(to);
        tube.kind = KIND_ROLL;
        break;
      case 4:
        tube.steps = Array.from({ length: to + 1 }, (_, i) => i);
        tube.kind = KIND_ROLL;
        break;
      case 5:
        tube.steps = Array.from({ length: 10 - to }, (_, i) => 9 - i);
        tube.kind = KIND_ROLL;
        break;
      default:
        break;
    }
  }

  function syncTubes(nowMs, minute) {
    const minuteKey = Math.floor(nowMs / 60000);
    const minuteChanged = lastMinuteKey !== -1 && minuteKey !== lastMinuteKey;
    lastMinuteKey = minuteKey;
    const interval = cfg.antiPoison;
    const cycle = cycleRequested || (minuteChanged && interval > 0 && minute % interval === 0);
    cycleRequested = false;

    let order = 0;
    for (let i = 0; i < 6; i += 1) {
      const tube = tubes[i];
      const target = want[i];
      if (target === HIDDEN) {
        tube.target = UNSET;
        tube.kind = KIND_NONE;
      } else if (tube.target === UNSET) {
        tube.target = target;
      } else if (cycle && target >= 0) {
        begin(tube, target, 3, nowMs + stagger(order++));
      } else if (target !== tube.target) {
        begin(tube, target, cfg.effect, nowMs + stagger(order++));
      }
    }
  }

  function nightFactor(t, nowMs) {
    const dim = cfg.nightDim / 100;
    if (nowMs < nightPreviewUntil) return dim;
    if (cfg.nightMode !== 1) return 1;
    const start = cfg.nightStart;
    const end = cfg.nightEnd;
    let dark;
    if (start === end) dark = false;
    else if (start < end) dark = t.hour >= start && t.hour < end;
    else dark = t.hour >= start || t.hour < end;
    return dark ? dim : 1;
  }

  // ---- Drawing ----
  let brightness = 1;
  let frameScale = 1;
  let frameTop = 0;
  let frameClockH = 0;

  function glyph(digit, cx, alpha) {
    if (digit < 0) return;
    g.globalAlpha = Math.max(0, Math.min(1, brightness * alpha));
    g.drawImage(digits[digit], cx - (DIGIT_W * frameScale) / 2, frameTop, DIGIT_W * frameScale, frameClockH);
  }

  function drawTube(tube, cx, nowMs) {
    const t = nowMs - tube.startMs;
    if (tube.kind === KIND_FADE) {
      if (t < 0) {
        glyph(tube.prev, cx, 1);
      } else if (t >= fadeMs) {
        tube.kind = KIND_NONE;
        glyph(tube.target, cx, 1);
      } else {
        const e = t / fadeMs;
        const smooth = e * e * (3 - 2 * e);
        glyph(tube.prev, cx, 1 - smooth);
        glyph(tube.target, cx, smooth);
      }
    } else if (tube.kind === KIND_ROLL) {
      if (t < 0) {
        glyph(tube.prev, cx, 1);
      } else {
        const index = Math.floor(t / stepMs);
        if (index >= tube.steps.length) {
          tube.kind = KIND_NONE;
          glyph(tube.target, cx, 1);
        } else {
          glyph(tube.steps[index], cx, 1);
        }
      }
    } else {
      glyph(tube.target, cx, 1);
    }
    return tube.kind !== KIND_NONE;
  }

  /** Draws one frame. Returns true while an animation is running. */
  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(window.innerWidth * dpr);
    const H = Math.round(window.innerHeight * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    g.globalAlpha = 1;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    if (loaded < TOTAL_IMAGES) return false;

    const nowMs = Date.now();
    const t = timeParts(new Date(nowMs));

    const speed = Math.max(cfg.animSpeed / 100, 0.1);
    stepMs = Math.max(Math.floor(STEP_MS / speed), 8);
    fadeMs = Math.max(Math.floor(FADE_MS / speed), 16);
    waveMs = Math.max(Math.floor(WAVE_MS / speed), 8);

    fillWanted(t, nowMs);
    syncTubes(nowMs, t.minute);

    const tokens = [];
    let totalUnits = 0;
    for (let i = 0; i < 6; i += 1) {
      if (want[i] < 0) continue;
      if (i === 2 || i === 4) {
        tokens.push(COLON);
        totalUnits += COLON_ADVANCE;
      }
      tokens.push(i);
      totalUnits += DIGIT_ADVANCE;
    }

    const scale = Math.min((W * 0.9) / totalUnits, (H * 0.8) / IMG_H);
    const clockW = totalUnits * scale;
    const clockH = IMG_H * scale;
    let left = Math.round((W - clockW) / 2);
    let top = Math.round((H - clockH) / 2);
    if (cfg.drift) {
      const minuteOfDay = t.hour * 60 + t.minute;
      left += (minuteOfDay % 3) - 1;
      top += (Math.floor(minuteOfDay / 3) % 3) - 1;
    }

    brightness = (cfg.brightness / 100) * nightFactor(t, nowMs);
    frameScale = scale;
    frameTop = top;
    frameClockH = clockH;
    const colonOn = !cfg.blinkColons || nowMs % 1000 < 500;

    let animating = false;
    let x = left;
    for (const token of tokens) {
      if (token === COLON) {
        const cx = x + (COLON_ADVANCE * scale) / 2;
        g.globalAlpha = Math.max(0, Math.min(1, brightness * (colonOn ? 1 : COLON_DIM)));
        for (const k of [-1, 1]) {
          const cy = top + clockH / 2 + k * DOT_OFFSET_Y * scale;
          g.drawImage(dot, cx - (DOT_W * scale) / 2, cy - clockH / 2, DOT_W * scale, clockH);
        }
        x += COLON_ADVANCE * scale;
      } else {
        const cx = x + (DIGIT_ADVANCE * scale) / 2;
        if (drawTube(tubes[token], cx, nowMs)) animating = true;
        x += DIGIT_ADVANCE * scale;
      }
    }
    g.globalAlpha = 1;
    return animating;
  }

  // ---- Update loop: animation frames while animating, otherwise one tick per blink/second/minute ----
  let timer = 0;
  let raf = 0;

  function nextDelay() {
    const ms = Date.now();
    let delay;
    if (cfg.blinkColons) delay = 500 - (ms % 500);
    else if (cfg.showSeconds) delay = 1000 - (ms % 1000);
    else delay = 60000 - (ms % 60000);
    return delay + 5;
  }

  function update() {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    const animating = draw();
    if (animating) raf = requestAnimationFrame(update);
    else timer = setTimeout(update, nextDelay());
  }

  function kick(ms) {
    setTimeout(update, ms);
  }

  // ---- Settings and commands from the phone ----
  function onMessage(event) {
    let data = event.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch (e) {
        return;
      }
    }
    if (!data || typeof data !== 'object') return;

    if (data.command === 'demo') {
      for (let i = 0; i < 6; i += 1) demoDigits[i] = Math.floor(Math.random() * 10);
      demoDigits[0] = 1;
      demoDigits[1] = 1 + Math.floor(Math.random() * 2);
      demoDigits[2] = Math.floor(Math.random() * 6);
      demoDigits[4] = Math.floor(Math.random() * 6);
      demoUntil = Date.now() + DEMO_MS;
      update();
      kick(DEMO_MS + 50);
    } else if (data.command === 'cycle') {
      cycleRequested = true;
      update();
    } else if (data.command === 'night') {
      nightPreviewUntil = Date.now() + NIGHT_PREVIEW_MS;
      update();
      kick(NIGHT_PREVIEW_MS + 50);
    } else {
      for (const key of Object.keys(DEFAULTS)) {
        if (key in data) cfg[key] = data[key];
      }
      try {
        localStorage.setItem('nixieConfig', JSON.stringify(cfg));
      } catch (e) { /* storage unavailable */ }
      update();
    }
  }

  // ---- Cast receiver start-up (skipped when opened in a normal browser) ----
  if (window.cast && cast.framework) {
    const context = cast.framework.CastReceiverContext.getInstance();
    context.addCustomMessageListener(NAMESPACE, onMessage);

    const hello = () => {
      try {
        context.sendCustomMessage(NAMESPACE, undefined, { hello: true });
      } catch (e) { /* no sender yet */ }
    };
    context.addEventListener(cast.framework.system.EventType.READY, hello);
    context.addEventListener(cast.framework.system.EventType.SENDER_CONNECTED, hello);

    const options = new cast.framework.CastReceiverOptions();
    options.disableIdleTimeout = true; // keep showing the clock; the phone's "Stop casting" ends it
    options.maxInactivity = 3600;
    options.customNamespaces = {};
    options.customNamespaces[NAMESPACE] = cast.framework.system.MessageType.JSON;
    context.start(options);
  }

  window.addEventListener('resize', update);
  update();
})();
