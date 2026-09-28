/** v0.6 市場：商品ごとの月間需要（見込み客数）。
 *  ライン単位の大きな需要だと何を作っても売り切れてしまい、価格・品揃えの判断が効かないため、
 *  商品ごとに小さな需要を持たせる。UIの「見込み客」表示と販売処理が同じ関数を使う。 */
import type { RunState, GoodsId, PriceStance, MarketLine } from './types.js';
import * as C from './constants.js';
import { effective, type Effective } from './effects.js';

/** 季節係数1.0・順位4位・標準価格のときの月間需要（個） */
export const GOODS_DEMAND: Partial<Record<GoodsId, number>> = {
  lambMeat: 1.2, genghis: 1.8, lambSausage: 1.2, lambCurry: 1.2, lambChop: 0.6,
  yarn: 1.2, muffler: 1.8, sweater: 1.2, blanket: 0.9, coat: 0.5,
};

export const SELLABLE: GoodsId[] = Object.keys(GOODS_DEMAND) as GoodsId[];

export function eventDemandMul(s: RunState, line: MarketLine, goodsId?: GoodsId): number {
  const ev = s.activeEvent.eventId;
  let m = 1;
  if (ev === 'championSale') m *= 1.8;
  if (ev === 'bbqBoom' && line === 'meatLine') m *= 1.4;
  if (ev === 'coldWave' && line === 'apparelLine') m *= 1.5;
  if (ev === 'warmWinter' && line === 'apparelLine') m *= 0.6;
  if (ev === 'tvFeature') m *= 1.2;
  if (ev === 'craftBoom' && goodsId === 'yarn') m *= 1.6;
  return m;
}

/** 期待需要（小数）。販売時は確率的に丸める */
export function expectedDemand(
  s: RunState, goodsId: GoodsId, stance: PriceStance, E: Effective = effective(s),
): number {
  const line = C.GOODS_LINE[goodsId];
  const base = GOODS_DEMAND[goodsId];
  if (!line || !base) return 0;
  const season = C.SEASON_FACTOR(s.month)[line];
  let d = base * season * s.ballpark.brandFactor * eventDemandMul(s, line, goodsId)
    * E.stance[stance].demand * E.demandMul[line];
  if (s.activeEvent.eventId === 'championSale' && goodsId === 'muffler') d += 6; // 応援マフラー特需
  return d;
}

/** 販売単価 */
export function sellPrice(s: RunState, goodsId: GoodsId, stance: PriceStance, E: Effective = effective(s)): number {
  const line = C.GOODS_LINE[goodsId];
  if (!line) return 0;
  const ev = s.activeEvent.eventId;
  let price = C.RECIPES[goodsId as keyof typeof C.RECIPES]?.marketPrice ?? C.DIRECT_MARKET_PRICE[goodsId] ?? 0;
  price *= E.stance[stance].price * E.priceMul[line];
  if (ev === 'championSale') price *= 0.88;
  if (ev === 'championSale' && goodsId === 'muffler') price *= 1.1;
  if (ev === 'craftBoom' && goodsId === 'yarn') price *= 1.2;
  return Math.round(price);
}
