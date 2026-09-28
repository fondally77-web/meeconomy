/** 効果の合算：品種・道具・オファー由来の一時効果・イベントを1か所で解決する。
 *  UI（指示フェーズの上限表示）と simulateMonth が同じ値を使うための単一ソース。 */
import type { RunState, EngineOptions, MarketLine, PriceStance, RecipeId, CompanyId, ModKind } from './types.js';
import * as C from './constants.js';
import { BREEDS, BASE_RECIPES } from './content.js';
import { mulberry32 } from './rng.js';

export interface Effective {
  shearCap: number; shearFee: number;
  flockCap: number;
  trucks: number; truckLoad: number;
  caps: Record<CompanyId, number>;
  feedUnit: number; lambPrice: number;
  freshLife: number;
  goldChance: number;
  woolYield: number; meatPerSheep: number;
  demandMul: Record<MarketLine, number>;
  priceMul: Record<MarketLine, number>;
  stance: Record<PriceStance, { price: number; demand: number }>;
  recipes: RecipeId[];
  puzzleTime: number; puzzleRewardMul: number;
  teamPowerAdd: number;
}

function activeMods(s: RunState, kind: ModKind, month: number, line?: MarketLine) {
  return (s.mods ?? []).filter(m =>
    m.kind === kind && m.fromMonth <= month && month <= m.untilMonth && (!line || !m.line || m.line === line));
}
export function modSum(s: RunState, kind: ModKind, month = s.month, line?: MarketLine): number {
  return activeMods(s, kind, month, line).reduce((t, m) => t + m.value, 0);
}
export function modMul(s: RunState, kind: ModKind, month = s.month, line?: MarketLine): number {
  return activeMods(s, kind, month, line).reduce((t, m) => t * m.value, 1);
}

export function effective(s: RunState, opts: EngineOptions = {}, month = s.month): Effective {
  const tools = new Set(s.tools ?? []);
  const breed = s.breed ? BREEDS[s.breed] : undefined;
  const ev = s.activeEvent?.eventId ?? 'none';

  let shearCap = (opts.shearCapacity ?? C.SHEAR_CAPACITY) + (tools.has('sheepdog') ? 2 : 0) + modSum(s, 'shearCapAdd', month);
  if (ev === 'shearFes') shearCap *= 2;

  const caps = { ...C.COMPANY_CAPACITY };
  for (const cid of Object.keys(caps) as CompanyId[]) caps[cid] = s.companies[cid]?.capacity ?? caps[cid];
  if (tools.has('sewingMaster')) caps.apparel += 3;
  if (tools.has('smokehouse')) caps.delica += 3;
  if (tools.has('spinningWheel')) caps.wool += 4;
  caps.delica = Math.max(0, caps.delica + modSum(s, 'delicaCapAdd', month));

  const demandMul = { meatLine: 1, apparelLine: 1 } as Record<MarketLine, number>;
  const priceMul = { meatLine: 1, apparelLine: 1 } as Record<MarketLine, number>;
  for (const line of ['meatLine', 'apparelLine'] as MarketLine[]) {
    demandMul[line] *= modMul(s, 'demandMul', month, line) * (tools.has('flyer') ? 1.1 : 1);
    priceMul[line] *= modMul(s, 'priceMul', month, line);
  }
  if (breed) priceMul.apparelLine *= breed.apparelPriceMul;

  const stance = structuredClone(C.STANCE);
  if (tools.has('priceGun')) stance.aggressive.demand = 0.85;

  const recipes = [...BASE_RECIPES];
  if (tools.has('coatPattern')) recipes.push('coat');
  if (tools.has('chopKnife')) recipes.push('lambChop');

  return {
    shearCap,
    shearFee: ev === 'shearFes' ? 0 : C.SHEAR_FEE,
    flockCap: s.flock.capacity + (tools.has('sheepdog') ? 4 : 0) + (breed?.flockCapAdd ?? 0),
    trucks: s.logi.trucks + (tools.has('spareTruck') ? 1 : 0) + modSum(s, 'extraTrucks', month),
    truckLoad: s.logi.capacityPerTruck,
    caps,
    feedUnit: Math.round(C.FEED_PER_SHEEP * (ev === 'feedSpike' ? 1.5 : 1) * (breed?.feedMul ?? 1)
      * (tools.has('feedBag') ? 0.8 : 1) * modMul(s, 'feedMul', month)),
    lambPrice: Math.round(C.LAMB_PRICE * (ev === 'lambCheap' ? 0.6 : 1)),
    freshLife: (opts.freshLifeMeat ?? C.FRESH_LIFE_MEAT) + (opts.fridge ? 1 : 0)
      + (tools.has('coolBox') ? 1 : 0) + modSum(s, 'freshAdd', month),
    goldChance: C.GOLD_CHANCE + (tools.has('goldShears') ? 0.2 : 0) + (breed?.goldChanceAdd ?? 0),
    woolYield: breed?.woolYield ?? 1,
    meatPerSheep: breed?.meatPerSheep ?? C.MEAT_PER_SHEEP,
    demandMul, priceMul, stance, recipes,
    puzzleTime: C.PUZZLE_TIME_LIMIT + (tools.has('magnifier') ? 20 : 0),
    puzzleRewardMul: tools.has('magnifier') ? 2 : 1,
    teamPowerAdd: tools.has('cheerFlag') ? 10 : 0,
  };
}

/** k番目（0始まり）に刈った羊が金の毛玉を落とすか。
 *  UIのクリック演出とエンジンで同じ結果になる決定的関数。 */
export function isGoldenFleece(s: RunState, k: number, chance = effective(s).goldChance): boolean {
  const r = mulberry32((s.rngState ^ Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(s.month + 7, 0x85ebca6b)) >>> 0);
  r.next();
  return r.next() < chance;
}

/** n頭刈った時点の羊毛袋数（品種の端数は累積で切り捨て） */
export function woolBagsFor(sheared: number, yieldPerSheep: number): number {
  return Math.floor(sheared * yieldPerSheep + 1e-9);
}
