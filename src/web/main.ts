/** メェコノミー Web版 — 起動・画面の出し分け（PC／スマホ）・操作の受け付け */
import './styles/base.css';
import './styles/pc.css';
import './styles/mobile.css';
import type { RouteId, RecipeId, BreedId, ToolId, GapType, PriceStance } from '../game/types.js';
import {
  createApp, detectLayout, sheepList, startRun, closeMonth, nextMonth, chooseTool, answerPuzzle,
  newGame, loadSave, applyAuto, trucksUsed, adjustBorrow, savePrefs, save, type App, type MobileTab,
} from './state.js';
import * as V from './views.js';
import { effective, isGoldenFleece, woolBagsFor } from '../game/effects.js';
import { assignTrucks } from '../game/auto.js';
import { STAR_EXTRA_WOOL, GOLD_VALUE } from '../game/constants.js';
import { GOODS_EMOJI } from '../game/content.js';
import { OFFERS } from '../game/offers.js';
import { sfx, setMuted, popAt, comboAt, bump, vibrate, flowOverlay } from './fx.js';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Missing #app');
const appRoot = root;
const app: App = createApp();
setMuted(app.muted);

// ── 描画 ──
function render() {
  document.body.dataset.layout = app.layout;
  document.body.dataset.screen = app.screen;
  appRoot.innerHTML = app.layout === 'pc' ? renderPc() : renderMobile();
  const name = document.querySelector<HTMLInputElement>('#star-name');
  name?.addEventListener('input', () => { app.starName = name.value; });
  syncPuzzleTimer();
}

function modals(): string {
  if (!app.run) return '';
  if (app.screen === 'result') return V.puzzleModal(app);
  if (app.screen === 'command') return V.toolDraftModal(app);
  return '';
}

function renderPc(): string {
  const h = V.headerBar(app);
  switch (app.screen) {
    case 'title': return V.titleScreen(app);
    case 'setup': return `${h}<main class="pc-setup">${V.setupScreen(app)}</main>`;
    case 'command': return `${h}<main class="pc-cmd">
        <div class="col col-l">${V.eventPanel(app)}${V.moneyPanel(app)}${V.contractsPanel(app)}</div>
        <div class="col col-c">${V.pasturePanel(app)}${V.pipelinePanel(app, 'diagram')}${V.texelBox(V.commandHint(app.run!, app.plan!))}</div>
        <div class="col col-r">${V.productionPanel(app)}${V.pricePanel(app)}<div class="sticky-close">${V.closeBar(app)}</div></div>
      </main>${modals()}`;
    case 'result': {
      const p = V.resultPanels(app);
      return `${h}<main class="pc-result">
        <div class="col">${p.summary}</div>
        <div class="col">${p.companies}${V.contractsPanel(app)}</div>
        <div class="col">${p.detail}${p.news}${V.resultActions(app)}</div>
      </main>${modals()}`;
    }
    case 'yearEnd': return `${h}<main class="pc-year">${V.yearEndScreen(app)}</main>`;
  }
}

function renderMobile(): string {
  const h = V.headerBar(app);
  switch (app.screen) {
    case 'title': return V.titleScreen(app);
    case 'setup': return `${h}<main class="m-body">${V.setupScreen(app)}</main>`;
    case 'command': {
      const tab = app.mobileTab;
      const body = tab === 'farm' ? V.eventPanel(app) + V.pasturePanel(app)
        : tab === 'make' ? V.productionPanel(app) + V.pricePanel(app) + V.pipelinePanel(app, 'list')
        : tab === 'money' ? V.moneyPanel(app) + V.contractsPanel(app)
        : V.lastMonthMini(app.run!, app.lastResult);
      const tabs: [MobileTab, string][] = [['farm', '🐑 牧場'], ['make', '🏭 つくる'], ['money', '💴 お金'], ['log', '📜 報告']];
      return `${h}<main class="m-body">${body}${V.texelBox(V.commandHint(app.run!, app.plan!))}</main>
        <div class="m-bottom">${V.closeBar(app)}
          <nav class="tabbar">${tabs.map(([t, l]) => `<button type="button" data-action="set" data-key="tab" data-val="${t}" class="${t === tab ? 'on' : ''}">${l}</button>`).join('')}</nav>
        </div>${modals()}`;
    }
    case 'result': {
      const p = V.resultPanels(app);
      return `${h}<main class="m-body">${p.summary}${p.detail}${p.companies}${V.contractsPanel(app)}${p.news}</main>
        <div class="m-bottom">${V.resultActions(app)}</div>${modals()}`;
    }
    case 'yearEnd': return `${h}<main class="m-body">${V.yearEndScreen(app)}</main>`;
  }
}

/** 牧場だけ差し替える（毛玉の演出を途切れさせない） */
function refreshPasture(justId?: string) {
  const grid = document.querySelector('#pasture');
  if (!grid || !app.run || !app.plan) return;
  grid.innerHTML = V.pastureGrid(app);
  const c = V.pastureCounters(app.run, app.plan);
  const set = (id: string, v: string) => { const el = document.querySelector(`#${id}`); if (el && el.textContent !== v) { el.textContent = v; bump(el); } };
  set('c-shear', c.shear); set('c-wool', c.wool); set('c-gold', c.gold); set('c-ship', c.ship);
  if (justId) grid.querySelector(`[data-id="${justId}"]`)?.classList.add('just');
  const hint = document.querySelector('.texel p');
  if (hint) hint.innerHTML = `<b>テクセル</b>${V.esc(V.commandHint(app.run, app.plan))}`;
}

// ── 毛刈り・出荷のクリック ──
let comboCount = 0;
let comboAtMs = 0;

function shake(el: Element | null) {
  if (!el) return;
  el.classList.remove('nope'); void (el as HTMLElement).offsetWidth; el.classList.add('nope');
  sfx.click();
}

function onSheep(id: string, el: HTMLElement) {
  const run = app.run, plan = app.plan;
  if (!run || !plan) return;
  const sh = sheepList(run).find(s => s.id === id);
  if (!sh) return;
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height * 0.25;
  const E = effective(run);

  if (app.shearMode === 'shear') {
    if (sh.bucket !== 'ready' || plan.shearIds.includes(id) || plan.shipIds.includes(id)) { shake(el); return; }
    if (plan.shearIds.length >= E.shearCap) { shake(el); popAt(cx, cy, '毛刈り班が手いっぱい', 'puff'); return; }
    const k = plan.shearIds.length;
    const before = woolBagsFor(k, E.woolYield) + (plan.shearIds.includes('star') ? STAR_EXTRA_WOOL : 0);
    plan.shearIds.push(id);
    const after = woolBagsFor(k + 1, E.woolYield) + (plan.shearIds.includes('star') ? STAR_EXTRA_WOOL : 0);
    const golden = isGoldenFleece(run, k, E.goldChance);
    const now = Date.now();
    comboCount = now - comboAtMs < 700 ? comboCount + 1 : 1;
    comboAtMs = now;
    const gained = after - before;
    popAt(cx, cy, gained > 0 ? `+${gained}袋` : 'ふわっ', gained > 0 ? 'wool' : 'puff');
    if (golden) window.setTimeout(() => { popAt(cx + 14, cy - 10, `+${GOLD_VALUE}G`, 'gold'); sfx.gold(); }, 140);
    comboAt(cx, cy, comboCount);
    sfx.pop(comboCount);
    vibrate(golden ? 30 : 10);
  } else {
    if (sh.bucket === 'lambs' || plan.shearIds.includes(id)) { shake(el); return; }
    const on = plan.shipIds.includes(id);
    if (!on && sh.star && run.star && !window.confirm(`${run.star.name}を本当に肉にしますか？\n品評会には出られなくなります。`)) return;
    plan.shipIds = on ? plan.shipIds.filter(x => x !== id) : [...plan.shipIds, id];
    sfx.tag();
    vibrate(8);
  }
  refreshPasture(id);
}

function shearNext() {
  if (app.screen !== 'command' || !app.run || !app.plan || app.run.toolDraft?.length) return;
  app.shearMode = 'shear';
  const target = sheepList(app.run).find(s => s.bucket === 'ready' && !app.plan!.shearIds.includes(s.id) && !app.plan!.shipIds.includes(s.id));
  const el = target && document.querySelector<HTMLElement>(`#pasture [data-id="${target.id}"]`);
  if (target && el) onSheep(target.id, el);
}

async function shearAll() {
  const run = app.run, plan = app.plan;
  if (!run || !plan) return;
  app.shearMode = 'shear';
  const E = effective(run);
  const targets = sheepList(run).filter(s => s.bucket === 'ready' && !plan.shearIds.includes(s.id) && !plan.shipIds.includes(s.id))
    .slice(0, Math.max(0, E.shearCap - plan.shearIds.length));
  for (const t of targets) {
    const el = document.querySelector<HTMLElement>(`#pasture [data-id="${t.id}"]`);
    if (el) onSheep(t.id, el);
    await new Promise(r => window.setTimeout(r, 110));
  }
}

// ── 月を締める ──
async function doClose() {
  if (!app.run || !app.plan || app.flowing) return;
  app.flowing = true;
  sfx.close();
  const run = app.run;
  const icons = [
    ...Array(Math.min(5, app.plan.shearIds.length)).fill(GOODS_EMOJI.wool),
    ...Array(Math.min(3, app.plan.shipIds.length)).fill(GOODS_EMOJI.sheep),
    ...run.companies.sales.stock.slice(0, 4).map(l => GOODS_EMOJI[l.goodsId]),
    '🚚', '🪙', '🪙',
  ];
  await flowOverlay(icons);
  closeMonth(app);
  app.flowing = false;
  const r = app.lastResult;
  if (r && r.consolidatedProfit >= 0) sfx.good(); else sfx.bad();
  window.scrollTo(0, 0);
  render();
}

// ── パズルのタイマー ──
let timer: number | undefined;
function syncPuzzleTimer() {
  const pz = app.puzzle, p = app.run?.puzzle;
  if (!pz || !p || pz.stage === 'done' || app.screen !== 'result') {
    if (timer) { window.clearInterval(timer); timer = undefined; }
    return;
  }
  if (timer) return;
  timer = window.setInterval(() => {
    const cur = app.puzzle, pp = app.run?.puzzle;
    if (!cur || !pp || cur.stage === 'done') { window.clearInterval(timer); timer = undefined; return; }
    const left = Math.max(0, Math.ceil(pp.timeLimitSec - (Date.now() - cur.startedAt) / 1000));
    const el = document.querySelector('#pz-timer');
    if (el) el.textContent = String(left);
    if (left <= 0) {
      window.clearInterval(timer); timer = undefined;
      answerPuzzle(app, null);
      sfx.bad();
      render();
    }
  }, 250);
}

// ── 操作の受け付け（イベント委譲） ──
function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

function onStep(key: string, d: number) {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  if (key === 'lambs') {
    const total = run.flock.ready + run.flock.cd1 + run.flock.cd2 + run.flock.lambs;
    plan.lambs = clamp(plan.lambs + d, 0, Math.max(0, E.flockCap - total));
  } else if (key.startsWith('truck:')) {
    const r = key.slice(6) as RouteId;
    const cur = plan.trucks[r] ?? 0;
    if (d > 0 && trucksUsed(plan) >= E.trucks) return;
    plan.trucks = { ...plan.trucks, [r]: clamp(cur + d, 0, E.trucks) };
  } else if (key.startsWith('meat:') || key.startsWith('app:')) {
    const meat = key.startsWith('meat:');
    const r = key.split(':')[1] as RecipeId;
    const book = (meat ? plan.meatRecipes : plan.apparelRecipes) as Partial<Record<RecipeId, number>>;
    const sum = Object.values(book).reduce((t, v) => t + (v ?? 0), 0);
    const cap = meat ? E.caps.delica : E.caps.apparel;
    if (d > 0 && sum >= cap) return;
    book[r] = clamp((book[r] ?? 0) + d, 0, cap);
  }
}

function onSet(key: string, val: string) {
  const run = app.run, plan = app.plan;
  if (key === 'tab') { app.mobileTab = val as MobileTab; window.scrollTo(0, 0); return; }
  if (key === 'mode') { app.shearMode = val as App['shearMode']; return; }
  if (!run || !plan) return;
  const E = effective(run);
  if (key === 'stance') plan.stance = val as PriceStance;
  else if (key === 'meatDirect') plan.meatDirect = Number(val);
  else if (key === 'yarnDirect') plan.yarnDirect = Number(val);
  else if (key === 'sponsor') plan.sponsor = Number(val) as 0 | 1 | 2;
  else if (key === 'preset') {
    if (val === 'auto') { const a = applyAuto(run, plan); plan.trucks = a.trucks; }
    else plan.trucks = assignTrucks(E.trucks, val as 'meat' | 'wool');
  }
}

appRoot.addEventListener('click', ev => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  const a = el.dataset.action;
  if (!a) return;
  switch (a) {
    case 'sheep': onSheep(el.dataset.id!, el); return;
    case 'shearAll': void shearAll(); return;
    case 'close': void doClose(); return;
  }
  sfx.click();
  switch (a) {
    case 'newGame': newGame(app); break;
    case 'retrySame': newGame(app, true); break;
    case 'continue': if (!loadSave(app)) newGame(app); break;
    case 'title': app.screen = 'title'; break;
    case 'layout':
      app.layout = app.layout === 'pc' ? 'mobile' : 'pc';
      app.layoutOverride = app.layout;
      savePrefs(app);
      break;
    case 'mute': app.muted = !app.muted; setMuted(app.muted); savePrefs(app); break;
    case 'breed': app.setupBreed = el.dataset.id as BreedId; break;
    case 'start': startRun(app); break;
    case 'resetFarm': if (app.plan) { app.plan.shearIds = []; app.plan.shipIds = []; } break;
    case 'auto': if (app.run && app.plan) app.plan = applyAuto(app.run, app.plan); break;
    case 'step': onStep(el.dataset.key!, Number(el.dataset.d)); break;
    case 'set': onSet(el.dataset.key!, el.dataset.val!); break;
    case 'offer': if (app.run?.offer && app.plan) {
      const i = Number(el.dataset.idx);
      const skipIdx = OFFERS[app.run.offer].choices.length - 1;
      app.plan.offerChoice = i === skipIdx ? undefined : i;
    } break;
    case 'borrow': adjustBorrow(app, Number(el.dataset.d) as 1 | -1); break;
    case 'tool': chooseTool(app, (el.dataset.id || null) as ToolId | null); break;
    case 'next': nextMonth(app); window.scrollTo(0, 0); break;
    case 'pickRow':
      if (app.puzzle?.stage === 'find') { app.puzzle.pickedRow = el.dataset.id!; app.puzzle.stage = 'cause'; }
      break;
    case 'cause':
      answerPuzzle(app, el.dataset.id as GapType);
      if (app.puzzle?.outcome?.rowCorrect) sfx.good(); else sfx.bad();
      break;
    case 'pzClose': app.puzzle = undefined; save(app); break;
    default: return;
  }
  if (app.plan) save(app);
  render();
});

window.addEventListener('keydown', ev => {
  if ((ev.target as HTMLElement).tagName === 'INPUT') return;
  if (app.layout !== 'pc') return;
  const modalOpen = !!document.querySelector('.modal');
  if (app.screen === 'command' && !modalOpen) {
    if (ev.key === 's' || ev.key === 'S') { ev.preventDefault(); shearNext(); }
    if (ev.key === 'Enter') { ev.preventDefault(); void doClose(); }
  } else if (app.screen === 'result' && !modalOpen && ev.key === 'Enter') {
    ev.preventDefault(); nextMonth(app); render();
  }
});

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  if (app.layoutOverride) return;
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    const next = detectLayout();
    if (next !== app.layout) { app.layout = next; render(); }
  }, 150);
});

render();
