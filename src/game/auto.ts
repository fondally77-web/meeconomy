/** おまかせ指示（UIの「おまかせ」ボタンとsimボットの共通ロジック） */
import type { MonthlyOrders, RunState, PriceStance, RouteId, RecipeId, MarketLine } from './types.js';
import { ROUTES, RECIPES } from './constants.js';
import { effective } from './effects.js';
import { expectedDemand } from './market.js';
import { stockQty } from './pipeline/flock.js';

export type BotStyle = 'balanced' | 'meatOnly' | 'woolOnly' | 'idle';

export const MEAT_ROUTES: RouteId[] = ['farm-meat', 'meat-delica', 'delica-sales', 'meat-sales'];
export const WOOL_ROUTES: RouteId[] = ['farm-wool', 'wool-apparel', 'apparel-sales'];

/** トラックを主力ラインから順に割り当てる */
export function assignTrucks(trucks: number, focus: 'meat' | 'wool'): Record<RouteId, number> {
  const out = Object.fromEntries(ROUTES.map(r => [r, 0])) as Record<RouteId, number>;
  const order = focus === 'meat'
    ? [...MEAT_ROUTES.slice(0, 3), ...WOOL_ROUTES, 'meat-sales' as RouteId]
    : [...WOOL_ROUTES, ...MEAT_ROUTES.slice(0, 3), 'meat-sales' as RouteId];
  for (let i = 0; i < trucks; i++) out[order[i % order.length]]++;
  return out;
}

export function isMeatSeason(month: number): boolean {
  return month >= 2 && month <= 5; // 6-9月
}

/** 見込み需要に合わせて、利幅の大きいレシピから能力を割り振る */
export function planRecipes(s: RunState, line: MarketLine, stance: PriceStance, cap: number): Partial<Record<RecipeId, number>> {
  const E = effective(s);
  const rs = E.recipes
    .filter(r => RECIPES[r].line === line)
    .sort((a, b) => (RECIPES[b].marketPrice - RECIPES[b].fee) / RECIPES[b].inputQty
      - (RECIPES[a].marketPrice - RECIPES[a].fee) / RECIPES[a].inputQty);
  const out: Partial<Record<RecipeId, number>> = {};
  let left = cap;
  for (const r of rs) {
    const want = Math.max(0, Math.ceil(expectedDemand(s, r, stance, E)) - stockQty(s.companies.sales.stock, r));
    const n = Math.min(want, left);
    if (n > 0) { out[r] = n; left -= n; }
  }
  return out;
}

export function autoOrders(s: RunState, style: BotStyle = 'balanced', priceStance: PriceStance = 'standard'): MonthlyOrders {
  const E = effective(s);
  const m = s.month;
  const meatFocus = style === 'meatOnly' ? true : style === 'woolOnly' ? false : isMeatSeason(m);
  const total = s.flock.ready + s.flock.cd1 + s.flock.cd2 + s.flock.lambs;
  const room = Math.max(0, E.flockCap - total);
  const lambs = style === 'idle' ? Math.min(1, room) : s.cash > 12_000 ? Math.min(3, room) : 0;
  const ship = style === 'meatOnly' ? Math.min(E.caps.meat, s.flock.ready + s.flock.cd1 + s.flock.cd2)
    : style === 'woolOnly' ? 0
    : meatFocus ? Math.min(3, s.flock.cd1 + s.flock.cd2 + Math.max(0, s.flock.ready - E.shearCap)) : 0;
  return {
    lambsToBuy: lambs,
    sheepToShear: style === 'meatOnly' ? 0 : Math.min(s.flock.ready, E.shearCap),
    sheepToShip: ship,
    slaughterQty: E.caps.meat,
    meatDirectRatio: meatFocus ? 0.3 : 0,
    spinQty: E.caps.wool,
    yarnDirectRatio: meatFocus ? 0 : 0.1,
    meatRecipes: planRecipes(s, 'meatLine', priceStance, E.caps.delica),
    apparelRecipes: planRecipes(s, 'apparelLine', priceStance, E.caps.apparel),
    priceStance,
    truckAssignment: assignTrucks(E.trucks, meatFocus ? 'meat' : 'wool'),
  };
}
