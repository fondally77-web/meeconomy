/** v0.6 ラン内ビルド要素：品種・道具・看板羊の名前 */
import type { BreedId, ToolId, RecipeId } from './types.js';

export interface BreedDef {
  name: string; emoji: string; blurb: string; perks: string[];
  woolYield: number;      // 毛刈り1頭あたりの羊毛袋（端数は累積で切り捨て）
  meatPerSheep: number;   // と畜1頭あたりのラム肉箱
  feedMul: number;
  startSheep: number;     // 初期のready頭数への加算
  flockCapAdd: number;
  goldChanceAdd: number;
  apparelPriceMul: number;
}

export const BREEDS: Record<BreedId, BreedDef> = {
  merino: {
    name: 'メリノ', emoji: '☁️', blurb: '毛の女王。もこもこすぎて前が見えない。',
    perks: ['毛刈りで羊毛1.5倍', 'エサ代+10%'],
    woolYield: 1.5, meatPerSheep: 2, feedMul: 1.1, startSheep: 0, flockCapAdd: 0, goldChanceAdd: 0, apparelPriceMul: 1,
  },
  suffolk: {
    name: 'サフォーク', emoji: '🖤', blurb: '顔の黒い肉用種。ジンギスカン界の主役。',
    perks: ['と畜でラム肉1.5倍', '羊毛は半分'],
    woolYield: 0.5, meatPerSheep: 3, feedMul: 1, startSheep: 0, flockCapAdd: 0, goldChanceAdd: 0, apparelPriceMul: 1,
  },
  corriedale: {
    name: 'コリデール', emoji: '🐑', blurb: '毛も肉もそこそこの優等生。',
    perks: ['最初から羊+2頭', 'クセがなく扱いやすい'],
    woolYield: 1, meatPerSheep: 2, feedMul: 1, startSheep: 2, flockCapAdd: 0, goldChanceAdd: 0, apparelPriceMul: 1,
  },
  blackface: {
    name: 'ブラックフェイス', emoji: '⛰️', blurb: '山育ちで粗食に強い。毛はやや硬め。',
    perks: ['エサ代−30%', '羊毛−20%'],
    woolYield: 0.8, meatPerSheep: 2, feedMul: 0.7, startSheep: 0, flockCapAdd: 0, goldChanceAdd: 0, apparelPriceMul: 1,
  },
  jacob: {
    name: 'ジャコブ', emoji: '✨', blurb: '4本角のまだら羊。気まぐれだが毛が映える。',
    perks: ['金の毛玉が出やすい', '服の単価+10%', '飼育枠−2'],
    woolYield: 1, meatPerSheep: 2, feedMul: 1, startSheep: 0, flockCapAdd: -2, goldChanceAdd: 0.15, apparelPriceMul: 1.1,
  },
};
export const BREED_IDS = Object.keys(BREEDS) as BreedId[];

export interface ToolDef { name: string; emoji: string; desc: string }
export const TOOLS: Record<ToolId, ToolDef> = {
  goldShears:    { name: '金の毛刈りバサミ', emoji: '✂️', desc: '金の毛玉が出る確率が大きく上がる' },
  coolBox:       { name: '大きな保冷箱', emoji: '🧊', desc: '肉系の鮮度が1ヶ月のびる' },
  flyer:         { name: '看板屋のチラシ', emoji: '📣', desc: '両ラインの需要+10%' },
  feedBag:       { name: '節約エサ袋', emoji: '🌾', desc: 'エサ代−20%' },
  spareTruck:    { name: '中古トラック', emoji: '🚚', desc: 'トラック+1台' },
  sewingMaster:  { name: 'ミシンの達人', emoji: '🧵', desc: 'アパレルの縫製能力+3' },
  smokehouse:    { name: '燻製小屋', emoji: '🍖', desc: 'デリカの加工能力+3' },
  sheepdog:      { name: '牧羊犬ボーダー', emoji: '🐕', desc: '飼育枠+4・毛刈り班+2' },
  priceGun:      { name: '値札マシン', emoji: '🏷️', desc: '強気価格でも客が逃げにくい（需要×0.7→×0.85）' },
  cheerFlag:     { name: '応援団の大旗', emoji: '🚩', desc: 'メェーズのチーム力+10' },
  magnifier:     { name: '経理の虫眼鏡', emoji: '🔍', desc: 'ズレ探しの時間+20秒・報奨2倍' },
  spinningWheel: { name: '年代物の糸車', emoji: '🎡', desc: 'ウールの紡績能力+4' },
  coatPattern:   { name: '高級コートの型紙', emoji: '🧥', desc: 'レシピ「高級ウールコート」解放' },
  chopKnife:     { name: '骨付き肉の包丁', emoji: '🔪', desc: 'レシピ「高級ラムチョップ」解放' },
};
export const TOOL_IDS = Object.keys(TOOLS) as ToolId[];

/** 最初から作れるレシピ（高級品は道具で解放） */
export const BASE_RECIPES: RecipeId[] = ['genghis', 'lambSausage', 'lambCurry', 'muffler', 'sweater', 'blanket'];

export const STAR_NAMES = ['モコ', 'メリー', 'ふわり', 'ウルル', 'ラムネ', 'コットン', 'ひつじ丸', 'メェ子', 'わたあめ', 'ポンチョ'];

export const GOODS_LABEL: Record<string, string> = {
  sheep: '羊', wool: '羊毛', yarn: '糸', lambMeat: 'ラム肉',
  genghis: 'ジンギスカン', lambSausage: 'ラムソーセージ', lambCurry: 'ラムカレー', lambChop: 'ラムチョップ',
  muffler: 'マフラー', sweater: 'セーター', blanket: 'ブランケット', coat: 'ウールコート',
};
export const GOODS_EMOJI: Record<string, string> = {
  sheep: '🐑', wool: '🧶', yarn: '🪡', lambMeat: '🥩',
  genghis: '🍲', lambSausage: '🌭', lambCurry: '🍛', lambChop: '🍖',
  muffler: '🧣', sweater: '👕', blanket: '🛏️', coat: '🧥',
};
export const COMPANY_LABEL: Record<string, string> = {
  farm: 'ファーム', meat: 'ミート', delica: 'デリカ', wool: 'ウール',
  apparel: 'アパレル', sales: 'セールス', logi: 'ロジ', hq: '本社',
};
export const COMPANY_EMOJI: Record<string, string> = {
  farm: '🐑', meat: '🥩', delica: '🍖', wool: '🧶', apparel: '👕', sales: '🏪', logi: '🚚', hq: '☁️',
};
