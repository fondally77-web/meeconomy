/** 演出：効果音（WebAudio）・毛玉ポップ・コンボ表示 */

let ctx: AudioContext | null = null;
let muted = false;
export function setMuted(v: boolean) { muted = v; }

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch { return null; }
}

function tone(freq: number, to: number, dur: number, type: OscillatorType = 'square', gain = 0.05, delay = 0) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export const sfx = {
  pop(combo = 1) { tone(520 + Math.min(combo, 8) * 40, 900 + Math.min(combo, 8) * 60, 0.09, 'square', 0.04); },
  gold() { [0, 0.07, 0.14].forEach((d, i) => tone(880 + i * 220, 1320 + i * 220, 0.12, 'triangle', 0.05, d)); },
  tag() { tone(300, 180, 0.12, 'sawtooth', 0.03); },
  click() { tone(700, 700, 0.03, 'square', 0.025); },
  close() { [0, 0.1, 0.2].forEach((d, i) => tone(392 + i * 130, 392 + i * 130, 0.1, 'square', 0.035, d)); },
  good() { [0, 0.08, 0.16, 0.24].forEach((d, i) => tone(523 * (1 + i * 0.25), 523 * (1 + i * 0.25), 0.1, 'triangle', 0.05, d)); },
  bad() { tone(220, 110, 0.3, 'sawtooth', 0.04); },
};

export function vibrate(ms = 12) {
  try { navigator.vibrate?.(ms); } catch { /* 非対応端末 */ }
}

/** 画面座標に毛玉を出して、上へ跳ねさせて消す */
export function popAt(x: number, y: number, label: string, kind: 'wool' | 'gold' | 'puff' = 'wool') {
  const el = document.createElement('div');
  el.className = `fx-pop fx-${kind}`;
  el.innerHTML = kind === 'gold'
    ? `<span class="fx-ball">✨</span><b>${label}</b>`
    : kind === 'puff'
      ? `<span class="fx-ball">💨</span><b>${label}</b>`
      : `<span class="fx-ball fx-yarn"></span><b>${label}</b>`;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 60)}px`);
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 1100);
}

export function comboAt(x: number, y: number, n: number) {
  if (n < 2) return;
  const el = document.createElement('div');
  el.className = 'fx-combo';
  el.textContent = `${n}コンボ！`;
  el.style.left = `${x}px`;
  el.style.top = `${y - 40}px`;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 800);
}

export function bump(el: Element | null) {
  if (!el) return;
  el.classList.remove('bump');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('bump');
}

/** 月を締めたときの「流れる」演出（在庫が右へ流れていく） */
export function flowOverlay(icons: string[], ms = 1300): Promise<void> {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'fx-flow';
    el.innerHTML = `<div class="fx-flow-lane">${icons.slice(0, 14).map((ic, i) =>
      `<span style="animation-delay:${(i * 0.07).toFixed(2)}s">${ic}</span>`).join('')}</div>
      <p>今月の荷物が流れています…</p>`;
    document.body.appendChild(el);
    window.setTimeout(() => { el.classList.add('out'); }, ms - 250);
    window.setTimeout(() => { el.remove(); resolve(); }, ms);
  });
}
