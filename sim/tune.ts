/** 需要係数の探索（npx tsx sim/tune.ts f/aggD/disD ...）
 *  f: 商品別需要の倍率、aggD/disD: 強気/弱気の需要係数 */
import * as C from '../src/game/constants.js';
import { GOODS_DEMAND } from '../src/game/market.js';
import { initRun, simulateMonth } from '../src/game/simulateMonth.js';
import { scoreRun } from '../src/game/scoring.js';
import { autoOrders, type BotStyle } from '../src/game/auto.js';
import type { PriceStance } from '../src/game/types.js';

const N = 120;
const base = { ...GOODS_DEMAND };
function avg(style: BotStyle, stance: PriceStance) {
  let t = 0, fail = 0;
  for (let seed = 1; seed <= N; seed++) {
    let s = initRun(seed);
    for (let i = 0; i < 12 && !s.bankrupt; i++) s = simulateMonth(s, autoOrders(s, style, stance)).next;
    const r = scoreRun(s, seed); t += r.consolidatedProfitTotal; if (r.rank === 'FAIL') fail++;
  }
  return `${Math.round(t / N / 100) / 10}k${fail ? `(F${fail})` : ''}`;
}
for (const arg of process.argv.slice(2)) {
  const [f, ad, dd] = arg.split('/').map(Number);
  for (const k of Object.keys(base)) (GOODS_DEMAND as any)[k] = (base as any)[k] * f;
  C.STANCE.aggressive.demand = ad; C.STANCE.discount.demand = dd;
  console.log(`${arg}: std ${avg('balanced','standard')} agg ${avg('balanced','aggressive')} dis ${avg('balanced','discount')} | idle ${avg('idle','standard')} meat ${avg('meatOnly','standard')} wool ${avg('woolOnly','standard')}`);
}
