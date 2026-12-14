'use strict';

(() => {
  const ui = id => document.getElementById(id);
  const mode = document.body.dataset.mode;
  const keys = [...document.querySelectorAll('[data-choice]')];
  const feedback = ui('status');
  const arena = ui('arena');
  const start = ui('start');
  const times = [];
  let phase = 'idle';
  let serial = 0;
  let timer = 0;
  let frame = 0;
  let tone = null;
  let audio;
  let signalAt = 0;
  let target = 'hit';
  const displayTime = ms => (ms / 1000).toFixed(3).replace('.', ',') + ' s';

  function message(value, warning = false) {
    feedback.textContent = value;
    ui('status-row').dataset.warning = String(warning);
  }

  function progress() {
    ui('streak').textContent = times.length + ' / 5 v řadě';
  }

  function cancelRound() {
    serial++;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    timer = frame = 0;
    if (tone) {
      const current = tone;
      tone = null;
      try { current.stop(); } catch { /* Tone is already over. */ }
    }
  }

  function setCue(kind, color = '') {
    if (mode === 'audio') {
      // The visible cue does not change when the beep is scheduled or sounds.
      ui('cue').textContent = 'Reagovat';
      return;
    }
    if (mode === 'visual') {
      keys[0].dataset.cue = kind;
      ui('cue').textContent = kind === 'go' ? 'Teď! Klepni' : kind === 'wait' ? 'Čekej na červenou' : 'Reagovat';
      return;
    }
    ui('stimulus').dataset.color = color;
    ui('cue').textContent = color === 'red' ? 'Červená' : color === 'blue' ? 'Modrá' : 'Čekej na barvu';
  }

  function scheduleBeep() {
    if (audio?.state !== 'running') return null;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = 1000;
    oscillator.type = 'sine';
    oscillator.connect(volume);
    volume.connect(audio.destination);
    const when = audio.currentTime + 0.045;
    volume.gain.setValueAtTime(0.0001, when);
    volume.gain.exponentialRampToValueAtTime(0.45, when + 0.004);
    volume.gain.setValueAtTime(0.45, when + 0.09);
    volume.gain.exponentialRampToValueAtTime(0.0001, when + 0.15);
    const now = performance.now();
    const deviceTime = audio.getOutputTimestamp?.();
    const estimate = deviceTime?.performanceTime + (when - deviceTime?.contextTime) * 1000;
    const otherEstimate = now + (Math.max(0, when - audio.currentTime) + (audio.baseLatency || 0) + (audio.outputLatency || 0)) * 1000;
    const onset = deviceTime?.performanceTime > 0 && estimate >= now && estimate <= now + 2000 ? estimate : otherEstimate;
    tone = oscillator;
    oscillator.onended = () => {
      if (tone === oscillator) tone = null;
      oscillator.disconnect();
      volume.disconnect();
    };
    oscillator.start(when);
    oscillator.stop(when + 0.155);
    return onset;
  }

  function showSetup(note, warning = false) {
    cancelRound();
    phase = 'idle';
    arena.hidden = true;
    start.hidden = false;
    start.disabled = false;
    start.textContent = 'Pokračovat v měření';
    message(note, warning);
  }

  function beginRound(focus = false) {
    cancelRound();
    phase = 'waiting';
    start.hidden = true;
    start.disabled = false;
    arena.hidden = false;
    keys.forEach(key => { key.disabled = false; });
    setCue('wait');
    message(mode === 'audio' ? 'Čekej na pípnutí.' : mode === 'choice' ? 'Čekej na barevný signál.' : 'Klepni až na červenou.');
    if (focus) keys[0].focus({preventScroll: true});
    const token = serial;
    const delay = 1000 + Math.random() * 2000;
    timer = setTimeout(() => {
      if (phase !== 'waiting' || token !== serial) return;
      if (mode === 'audio') {
        try {
          signalAt = scheduleBeep();
          if (signalAt === null) throw new Error('Audio is paused');
          phase = 'ready';
        } catch {
          showSetup('Zvuk se nespustil. Zkontroluj zvuk a zkus pokračovat.', true);
        }
        return;
      }
      frame = requestAnimationFrame(() => {
        if (phase !== 'waiting' || token !== serial) return;
        target = mode === 'choice' ? Math.random() < 0.5 ? 'red' : 'blue' : 'hit';
        setCue('go', target);
        signalAt = performance.now();
        phase = 'ready';
      });
    }, delay);
  }

  async function beginSession() {
    if (phase !== 'idle' && phase !== 'results') return;
    const returning = phase === 'results';
    const keyboard = document.activeElement === (returning ? ui('continue') : start);
    ui('test-panel').hidden = false;
    ui('results').hidden = true;
    if (mode === 'audio') {
      phase = 'arming';
      const token = serial;
      start.disabled = true;
      start.hidden = true;
      message('Připravuji zvuk.');
      let cutoff;
      try {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) throw new Error('No Web Audio');
        if (!audio || audio.state === 'closed') audio = new Audio();
        if (audio.state !== 'running') {
          await Promise.race([
            audio.resume(),
            new Promise((_, reject) => { cutoff = setTimeout(() => reject(new Error('Audio start timed out')), 2500); })
          ]);
        }
        if (serial !== token || phase !== 'arming') return;
        if (audio.state !== 'running') throw new Error('Audio suspended');
      } catch {
        if (serial === token && phase === 'arming') showSetup('Zvuk se nespustil. Zkontroluj zvuk a zkus pokračovat.', true);
        return;
      } finally {
        clearTimeout(cutoff);
      }
    }
    beginRound(keyboard);
  }

  function finishResults() {
    phase = 'results';
    ui('times').replaceChildren(...times.map((ms, index) => {
      const row = document.createElement('tr');
      const n = document.createElement('th');
      n.scope = 'row';
      n.textContent = String(index + 1);
      const time = document.createElement('td');
      time.textContent = displayTime(ms);
      row.append(n, time);
      return row;
    }));
    ui('average').textContent = displayTime(times.reduce((sum, ms) => sum + ms, 0) / times.length);
    ui('test-panel').hidden = true;
    ui('results').hidden = false;
    ui('results-title').focus({preventScroll: true});
    ui('results').scrollIntoView({block: 'nearest'});
  }

  function nextAfter(note, warning) {
    phase = 'between';
    setCue('neutral');
    message(note, warning);
    const token = serial;
    timer = setTimeout(() => {
      if (phase === 'between' && serial === token) beginRound();
    }, warning ? 1200 : 650);
  }

  function eventTime(event) {
    const now = performance.now();
    const time = event.timeStamp > 1e12 ? event.timeStamp - performance.timeOrigin : event.timeStamp;
    return Number.isFinite(time) && time > 0 && time <= now + 1 ? Math.min(time, now) : now;
  }

  function react(choice, when) {
    if (phase !== 'waiting' && phase !== 'ready') return;
    const early = phase === 'waiting' || when < signalAt;
    const wrong = !early && choice !== target;
    cancelRound();
    if (early || wrong) {
      times.length = 0;
      progress();
      nextAfter(early ? 'Příliš brzy. Série začíná od nuly.' : 'Špatná barva. Série začíná od nuly.', true);
      return;
    }
    times.push(Math.round(when - signalAt));
    if (times.length > 5) times.shift();
    progress();
    if (times.length === 5) {
      finishResults();
      return;
    }
    nextAfter('Správně: ' + displayTime(times.at(-1)), false);
  }

  for (const key of keys) {
    key.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      react(key.dataset.choice, eventTime(event));
    });
    key.addEventListener('click', event => {
      // Keyboard and assistive activation have no preceding pointerdown.
      if (event.detail === 0) react(key.dataset.choice, eventTime(event));
    });
    key.addEventListener('keydown', event => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    });
  }

  start.addEventListener('click', beginSession);
  ui('continue').addEventListener('click', beginSession);
  function pauseTest() {
    if (phase === 'idle' || phase === 'results') return;
    showSetup('Měření je pozastavené. Až budeš připravený, pokračuj.');
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseTest();
  });
  window.addEventListener('pagehide', pauseTest);
  progress();
})();
