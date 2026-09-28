/** バッチ検証：ボット×シードのランク分布・黒字率・倒産率（npx tsx sim/batch.ts [N]） */
import { initRun, simulateMonth } from '../src/game/simulateMonth.js';
import { scoreRun } from '../src/game/scoring.js';
import { autoOrders, type BotStyle } from '../src/game/auto.js';
import { pickTool } from '../src/game/offers.js';
import { effective } from '../src/game/effects.js';
import type { PriceStance } from '../src/game/types.js';

const N = Number(process.argv[2] ?? 300);

/** fullOut：需要を見ずに能力いっぱいで1商品だけ作る（作りすぎの検証用） */
function run(style: BotStyle | 'fullOut', stance: PriceStance, seed: number, tools: boolean) {
  let s = initRun(seed);
  for (let i = 0; i < 12 && !s.bankrupt; i++) {
    if (tools && s.toolDraft?.length) s = pickTool(s, s.toolDraft[0]);
    const o = autoOrders(s, style === 'fullOut' ? 'balanced' : style, stance);
    if (style === 'fullOut') {
      const E = effective(s);
      o.meatRecipes = { genghis: E.caps.delica };
      o.apparelRecipes = { muffler: E.caps.apparel };
      o.sheepToShip = Math.min(4, s.flock.cd1 + s.flock.cd2);
      o.lambsToBuy = 3;
    }
    s = simulateMonth(s, o).next;
  }
  return scoreRun(s, seed);
}

const cases: [string, BotStyle | 'fullOut', PriceStance, boolean][] = [
  ['idle（おまかせ）', 'idle', 'standard', false],
  ['balanced 標準', 'balanced', 'standard', false],
  ['balanced 強気', 'balanced', 'aggressive', false],
  ['balanced 弱気', 'balanced', 'discount', false],
  ['balanced 標準＋道具', 'balanced', 'standard', true],
  ['meatOnly', 'meatOnly', 'standard', false],
  ['woolOnly', 'woolOnly', 'standard', false],
  ['作りすぎ 強気', 'fullOut', 'aggressive', false],
  ['作りすぎ 標準', 'fullOut', 'standard', false],
  ['作りすぎ 弱気', 'fullOut', 'discount', false],
];

for (const [label, style, stance, tools] of cases) {
  const ranks: Record<string, number> = {};
  let profitSum = 0, black = 0;
  for (let seed = 1; seed <= N; seed++) {
    const r = run(style, stance, seed, tools);
    ranks[r.rank] = (ranks[r.rank] ?? 0) + 1;
    profitSum += r.consolidatedProfitTotal;
    if (r.consolidatedProfitTotal > 0) black++;
  }
  const dist = ['SS', 'S', 'A', 'B', 'C', 'FAIL'].map(k => `${k}:${ranks[k] ?? 0}`).join(' ');
  console.log(`${label.padEnd(18)} 平均連結 ${Math.round(profitSum / N).toLocaleString().padStart(8)}G  黒字率 ${(black / N * 100).toFixed(0).padStart(3)}%  ${dist}`);
}
