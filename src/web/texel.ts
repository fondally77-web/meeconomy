/** テクセル（経理部の仕訳の精）のひとこと。台本03の条件セリフを実装 */
import type { RunState, MonthlyResult, EventId } from '../game/types.js';
import type { Plan } from './state.js';
import { effective } from '../game/effects.js';
import { isMeatSeason } from '../game/auto.js';
import { stockQty } from '../game/pipeline/flock.js';

const CHAT = [
  'ボクの祖先、大福帳に住んでたらしいです。',
  '羊を数えると眠くなるのに、羊のお金を数えると目が冴えるの、なぜでしょう。',
  'メェーズの応援は業務に含まれますか？',
  '在庫は、お金が姿を変えたものなんです。',
  '売った側と買った側、記録はかならず対。これ大事です。',
];

export const EVENT_INFO: Record<EventId, { name: string; emoji: string; desc: string }> = {
  none: { name: '平穏な月', emoji: '🌤️', desc: 'とくに何も起きない月' },
  feedSpike: { name: '飼料高騰', emoji: '🌾', desc: 'エサ代×1.5' },
  lambCheap: { name: '子羊相場安', emoji: '🐏', desc: '子羊が4割引き。買い時です' },
  bbqBoom: { name: 'BBQブーム', emoji: '🔥', desc: '肉ラインの客×1.4' },
  coldWave: { name: '寒波', emoji: '❄️', desc: '服ラインの客×1.5' },
  warmWinter: { name: '暖冬', emoji: '🌡️', desc: '服ラインの客×0.6。冬物が寝ます' },
  craftBoom: { name: '手芸ブーム', emoji: '🧶', desc: '糸の客×1.6・単価×1.2' },
  tvFeature: { name: 'TVで特集', emoji: '📺', desc: '全商品の客×1.2' },
  roadWork: { name: '高速道路工事', emoji: '🚧', desc: 'トラックの積載×0.8' },
  fuelSpike: { name: '燃料高騰', emoji: '⛽', desc: '燃料費×1.6' },
  shearFes: { name: '毛刈りフェス', emoji: '🎪', desc: '毛刈り班×2・刈り賃タダ' },
  lineTrouble: { name: '設備故障', emoji: '🔧', desc: 'デリカかアパレルの能力が半分に' },
  ledgerGap: { name: '帳簿ズレ発生', emoji: '📒', desc: '月末にズレ探しがあります' },
  championSale: { name: 'ありがとう優勝セール', emoji: '🎉', desc: '客×1.8・単価×0.88・応援マフラー特需' },
};

/** 指示フェーズのヒント */
export function commandHint(run: RunState, plan: Plan): string {
  const E = effective(run);
  const ev = run.activeEvent.eventId;
  if (run.month === 0 && plan.shearIds.length === 0) return 'もこもこの羊をクリックして毛を刈りましょう。毛玉がポンと出ます。';
  if (ev === 'shearFes' && plan.shearIds.length < Math.min(run.flock.ready, E.shearCap)) return '毛刈りフェスです！今月は刈り放題、しかもタダですメェ。';
  if (ev === 'warmWinter') return '暖冬。冬物の敵は寒さ不足です。世知辛い。';
  if (ev === 'lambCheap' && plan.lambs === 0) return '子羊が安いです。飼育枠に空きがあれば、買い時かも。';
  if (run.cash < 8_000) return '現金が細いです。月末に0を割ると倒産。借入か、弱気価格で在庫を現金に。';
  if (isMeatSeason(run.month) && plan.shipIds.length === 0) return '夏は肉が旬。🔪モードで何頭か出荷すると、ジンギスカンが売れます。';
  if (!isMeatSeason(run.month) && run.month >= 6 && plan.trucks['wool-apparel'] === 0) return '冬は服が旬。トラックをウール側へ回しましょう。';
  const meatStock = stockQty(run.companies.meat.stock, 'lambMeat') + stockQty(run.companies.sales.stock, 'lambMeat');
  if (meatStock > 0) return 'このラム肉、放っておくと煙になります。売るか加工するなら今月。';
  if (run.flock.ready + run.flock.cd1 + run.flock.cd2 + run.flock.lambs >= E.flockCap) return '羊舎がいっぱい。エサ代は頭数ぶんかかります。飼うのはタダじゃないんですメェ。';
  return CHAT[run.month % CHAT.length];
}

/** 月末リザルトのひとこと */
export function resultComment(run: RunState, r: MonthlyResult): string {
  if (run.bankrupt) return '大丈夫。帳簿は消えても、のれんは残ります。もう1年やりましょ。';
  if ((r.goldenFleece ?? 0) >= 2) return '金の毛玉がざくざく。今月の羊たちは輝いてました。';
  if (r.disposedBoxes > 0) return 'あぁ、お肉が煙に……。在庫はお金が姿を変えたものなんです。';
  if ((r.storageFee ?? 0) >= 400) return '売り場が服で埋まってます。腐らないけど、寝ます。倉庫代もかかります。';
  if (r.eventId === 'championSale') return '売れる！でも利幅は薄い！それが優勝セールです。';
  if (r.eliminations < 0) return '前に仲間うちで運んだ在庫が外に売れて、消していた利益が戻ってきました。';
  if (r.eliminations > 0 && r.month <= 2) return '★のところ、単純合計より連結が小さいでしょ？ 仲間どうしの売り買いは、外から見ると消えるんです。';
  if (r.consolidatedProfit < 0) return '今月は赤字。どこで詰まったか、パイプラインを見直しましょう。';
  if ((r.interest ?? 0) > 0) return `利息${(r.interest ?? 0).toLocaleString()}G。借りたお金は、ちゃんと働かせましょう。`;
  return r.consolidatedProfit > 6_000 ? 'いい月でした。この調子です、社長。' : 'こつこつ黒字。羊も帳簿も、毎日の積み重ねです。';
}
