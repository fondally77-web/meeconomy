/** アプリ状態・プレイヤーの今月の計画（Plan）・保存 */
import type {
  RunState, MonthlyOrders, MonthlyResult, BreedId, RouteId, PriceStance,
  MeatRecipeId, ApparelRecipeId, GapType, ToolId,
} from '../game/types.js';
import { initRun, simulateMonth, draftBreeds } from '../game/simulateMonth.js';
import { autoOrders } from '../game/auto.js';
import { effective } from '../game/effects.js';
import { pickTool } from '../game/offers.js';
import { resolvePuzzle, type PuzzleOutcome } from '../game/puzzle/ledgerGap.js';
import { scoreRun } from '../game/scoring.js';
import { STAR_NAMES } from '../game/content.js';
import { ROUTES, RUN_MONTHS, LOAN_UNIT } from '../game/constants.js';
import type { RunResult } from '../game/types.js';

export type Screen = 'title' | 'setup' | 'command' | 'result' | 'yearEnd';
export type Layout = 'pc' | 'mobile';
export type MobileTab = 'farm' | 'make' | 'money' | 'log';
export type Bucket = 'ready' | 'cd1' | 'cd2' | 'lambs';

export interface SheepView { id: string; bucket: Bucket; star: boolean }

export interface Plan {
  shearIds: string[];           // クリックした順（金の毛玉の判定順）
  shipIds: string[];
  lambs: number;
  trucks: Record<RouteId, number>;
  meatRecipes: Partial<Record<MeatRecipeId, number>>;
  apparelRecipes: Partial<Record<ApparelRecipeId, number>>;
  meatDirect: number;
  yarnDirect: number;
  stance: PriceStance;
  offerChoice?: number;
  borrow: number;
  sponsor: 0 | 1 | 2;
}

export interface PuzzleUi {
  stage: 'find' | 'cause' | 'done';
  startedAt: number;
  pickedRow: string | null;
  elapsed: number;
  outcome?: PuzzleOutcome;
}

export interface App {
  screen: Screen;
  seed: number;
  breedChoices: BreedId[];
  setupBreed?: BreedId;
  starName: string;
  run?: RunState;
  prevRun?: RunState;
  plan?: Plan;
  lastResult?: MonthlyResult;
  puzzle?: PuzzleUi;
  final?: RunResult;
  layout: Layout;
  layoutOverride?: Layout;
  mobileTab: MobileTab;
  muted: boolean;
  shearMode: 'shear' | 'ship';
  flowing: boolean;
}

const SAVE_KEY = 'meeconomy.save.v1';
const PREF_KEY = 'meeconomy.prefs.v1';

function randomSeed() { return Math.floor(Math.random() * 1_000_000) + 1; }
function randomStarName() { return STAR_NAMES[Math.floor(Math.random() * STAR_NAMES.length)]; }

export function createApp(): App {
  const prefs = loadPrefs();
  const seed = randomSeed();
  return {
    screen: 'title', seed, breedChoices: draftBreeds(seed), starName: randomStarName(),
    layout: prefs.layoutOverride ?? detectLayout(), layoutOverride: prefs.layoutOverride,
    mobileTab: 'farm', muted: prefs.muted ?? false, shearMode: 'shear', flowing: false,
  };
}

export function detectLayout(): Layout {
  try {
    return window.matchMedia('(min-width: 960px) and (pointer: fine)').matches
      || window.matchMedia('(min-width: 1180px)').matches ? 'pc' : 'mobile';
  } catch { return 'mobile'; }
}

// ── 羊の一覧（群れバケットから表示用の個体を作る。看板羊は自分のバケットの先頭） ──
export function sheepList(run: RunState): SheepView[] {
  const out: SheepView[] = [];
  const star = run.star?.alive ? run.star : undefined;
  for (const b of ['ready', 'cd1', 'cd2', 'lambs'] as Bucket[]) {
    let n = run.flock[b];
    if (star && star.bucket === b) { out.push({ id: 'star', bucket: b, star: true }); n--; }
    for (let i = 0; i < n; i++) out.push({ id: `${b}-${i}`, bucket: b, star: false });
  }
  return out;
}

export function defaultPlan(run: RunState): Plan {
  const o = autoOrders(run);
  return {
    shearIds: [], shipIds: [], lambs: 0,
    trucks: o.truckAssignment,
    meatRecipes: o.meatRecipes, apparelRecipes: o.apparelRecipes,
    meatDirect: o.meatDirectRatio, yarnDirect: o.yarnDirectRatio,
    stance: 'standard', borrow: 0, sponsor: 0,
  };
}

/** おまかせ：生産・物流・価格と、出荷する羊の目安を埋める（毛刈りはプレイヤーの手に残す） */
export function applyAuto(run: RunState, plan: Plan): Plan {
  const o = autoOrders(run, 'balanced', plan.stance);
  const list = sheepList(run).filter(sh => sh.bucket !== 'lambs' && !sh.star && !plan.shearIds.includes(sh.id));
  const order: Bucket[] = ['cd2', 'cd1', 'ready'];
  const ship = order.flatMap(b => list.filter(sh => sh.bucket === b)).slice(0, o.sheepToShip).map(sh => sh.id);
  return {
    ...plan,
    shipIds: ship,
    lambs: o.lambsToBuy,
    trucks: o.truckAssignment,
    meatRecipes: o.meatRecipes, apparelRecipes: o.apparelRecipes,
    meatDirect: o.meatDirectRatio, yarnDirect: o.yarnDirectRatio,
  };
}

export function toOrders(run: RunState, plan: Plan): MonthlyOrders {
  const E = effective(run);
  const list = sheepList(run);
  const byId = new Map(list.map(s => [s.id, s]));
  const shipFrom = { ready: 0, cd1: 0, cd2: 0 };
  for (const id of plan.shipIds) {
    const b = byId.get(id)?.bucket;
    if (b && b !== 'lambs') shipFrom[b]++;
  }
  return {
    lambsToBuy: plan.lambs,
    sheepToShear: plan.shearIds.length,
    shearStar: plan.shearIds.includes('star'),
    sheepToShip: plan.shipIds.length,
    shipStar: plan.shipIds.includes('star'),
    shipFrom,
    slaughterQty: E.caps.meat,
    meatDirectRatio: plan.meatDirect,
    spinQty: E.caps.wool,
    yarnDirectRatio: plan.yarnDirect,
    meatRecipes: plan.meatRecipes,
    apparelRecipes: plan.apparelRecipes,
    priceStance: plan.stance,
    truckAssignment: plan.trucks,
    offerChoice: plan.offerChoice,
    borrow: plan.borrow,
    sponsor: run.month <= 5 ? plan.sponsor : 0,
  };
}

export function trucksUsed(plan: Plan): number {
  return ROUTES.reduce((t, r) => t + (plan.trucks[r] ?? 0), 0);
}

// ── 進行 ──
export function startRun(app: App) {
  if (!app.setupBreed) return;
  app.run = initRun(app.seed, { breed: app.setupBreed, starName: app.starName.trim() || randomStarName() });
  app.plan = defaultPlan(app.run);
  app.lastResult = undefined;
  app.final = undefined;
  app.screen = 'command';
  app.mobileTab = 'farm';
  save(app);
}

export function closeMonth(app: App) {
  if (!app.run || !app.plan) return;
  const { next, result } = simulateMonth(app.run, toOrders(app.run, app.plan));
  app.prevRun = app.run;
  app.run = next;
  app.lastResult = result;
  app.plan = undefined;
  app.puzzle = next.puzzle && !next.puzzle.solved
    ? { stage: 'find', startedAt: Date.now(), pickedRow: null, elapsed: 0 }
    : undefined;
  app.screen = 'result';
  save(app);
}

export function nextMonth(app: App) {
  const run = app.run;
  if (!run) return;
  if (run.bankrupt || run.month >= RUN_MONTHS) {
    app.final = scoreRun(run, run.seed ?? app.seed);
    app.screen = 'yearEnd';
    save(app);
    return;
  }
  app.plan = defaultPlan(run);
  app.screen = 'command';
  app.mobileTab = 'farm';
  app.shearMode = 'shear';
  save(app);
}

export function chooseTool(app: App, tool: ToolId | null) {
  if (!app.run) return;
  app.run = tool ? pickTool(app.run, tool) : { ...app.run, toolDraft: undefined };
  app.plan = defaultPlan(app.run);
  save(app);
}

export function answerPuzzle(app: App, cause: GapType | null) {
  if (!app.run || !app.puzzle) return;
  const elapsed = (Date.now() - app.puzzle.startedAt) / 1000;
  const { next, outcome } = resolvePuzzle(app.run, app.puzzle.pickedRow, cause, elapsed);
  app.run = next;
  app.puzzle = { ...app.puzzle, stage: 'done', outcome, elapsed };
  save(app);
}

export function newGame(app: App, sameSeed = false) {
  if (!sameSeed) app.seed = randomSeed();
  app.breedChoices = draftBreeds(app.seed);
  app.setupBreed = undefined;
  app.starName = randomStarName();
  app.run = undefined; app.plan = undefined; app.lastResult = undefined; app.final = undefined; app.puzzle = undefined;
  app.screen = 'setup';
  clearSave();
}

export function adjustBorrow(app: App, dir: 1 | -1) {
  const run = app.run, plan = app.plan;
  if (!run?.finance || !plan) return;
  const f = run.finance;
  const next = plan.borrow + dir * LOAN_UNIT;
  const max = f.limit - f.loan;
  const min = -Math.min(f.loan, Math.max(0, Math.floor(run.cash / LOAN_UNIT) * LOAN_UNIT));
  plan.borrow = Math.max(min, Math.min(max, next));
}

// ── 保存（ブラウザ内。失敗しても遊べる） ──
export function save(app: App) {
  try {
    if (!app.run) return;
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      v: 1, seed: app.seed, run: app.run, plan: app.plan, lastResult: app.lastResult,
      screen: app.screen === 'title' ? 'command' : app.screen, puzzle: app.puzzle, final: app.final,
    }));
  } catch { /* 保存できない環境では何もしない */ }
}
export function hasSave(): boolean {
  try { return !!localStorage.getItem(SAVE_KEY); } catch { return false; }
}
export function loadSave(app: App): boolean {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const d = JSON.parse(raw);
    if (d.v !== 1 || !d.run) return false;
    app.seed = d.seed; app.run = d.run; app.plan = d.plan ?? defaultPlan(d.run);
    app.lastResult = d.lastResult; app.puzzle = d.puzzle; app.final = d.final;
    app.screen = d.screen ?? 'command';
    if (app.puzzle && app.puzzle.stage !== 'done') app.puzzle.startedAt = Date.now() - app.puzzle.elapsed * 1000;
    return true;
  } catch { return false; }
}
export function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* noop */ }
}
function loadPrefs(): { layoutOverride?: Layout; muted?: boolean } {
  try { return JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}'); } catch { return {}; }
}
export function savePrefs(app: App) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ layoutOverride: app.layoutOverride, muted: app.muted })); } catch { /* noop */ }
}
