/** v0.6 オファー（選べるイベントカード）と道具ドラフト。
 *  月初に0〜1枚提示され、プレイヤーの選択は MonthlyOrders.offerChoice で simulateMonth に渡る。 */
import type { RunState, OfferId, Mod, Contract, GoodsId, CompanyId, ToolId } from './types.js';
import type { Rng } from './rng.js';
import { OFFER_CHANCE, TOOL_DRAFT_MONTHS } from './constants.js';
import { TOOL_IDS } from './content.js';
import { stockQty } from './pipeline/flock.js';

export interface OfferApi {
  s: RunState;
  month: number;
  /** 外部への支払い（連結の費用） */
  pay(amount: number, label: string): void;
  addMod(m: Omit<Mod, 'fromMonth'> & { fromMonth?: number }): void;
  addContract(c: Omit<Contract, 'id' | 'delivered' | 'status'>): void;
  /** 羊をreadyに加える（飼育枠で頭打ち）。実際に増えた頭数を返す */
  addSheep(n: number, unitPrice: number): number;
  /** 指定会社の在庫を外部に即売りする。売れた数を返す */
  sellStock(goodsId: GoodsId, from: CompanyId[], unitPrice: number): number;
  addSponsorPoints(n: number): void;
  note(t: string): void;
}

export interface OfferChoiceDef {
  label: string;
  detail: string;
  cost?: number;
  apply?: (api: OfferApi) => void;
}
export interface OfferDef {
  who: string;
  emoji: string;
  title: string;
  text: string;
  months?: number[];
  weight: number;
  needs?: (s: RunState) => boolean;
  choices: OfferChoiceDef[];
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SKIP: OfferChoiceDef = { label: '見送る', detail: '何もしない' };

export const OFFERS: Record<OfferId, OfferDef> = {
  tvSpecial: {
    who: 'TV局', emoji: '📺', title: 'ジンギスカン特集のお誘い', weight: 10, months: range(1, 6),
    text: '「特集に出てみません？ 反響はすごいですよ。撮影でキッチンは少し止まりますけど」',
    choices: [
      {
        label: '出演する', detail: '肉ラインの需要×1.5（今月と来月）／今月デリカ能力−2',
        apply: api => {
          api.addMod({ kind: 'demandMul', value: 1.5, line: 'meatLine', untilMonth: api.month + 1, label: 'TV特集' });
          api.addMod({ kind: 'delicaCapAdd', value: -2, untilMonth: api.month, label: '撮影中' });
        },
      },
      SKIP,
    ],
  },
  neighborFarm: {
    who: '隣町の牧場主', emoji: '🧑‍🌾', title: '羊を引き取ってほしい', weight: 9,
    months: range(0, 8),
    text: '「店じまいするんで、うちの羊3頭を1,500Gで譲りたい。いい子たちだよ」',
    choices: [
      {
        label: '引き取る', detail: '−1,500Gで羊+3頭（飼育枠に入る分だけ）', cost: 1_500,
        apply: api => { api.addSheep(3, 500); },
      },
      SKIP,
    ],
  },
  craftOrder: {
    who: '手芸店', emoji: '🧵', title: '糸の大口注文', weight: 9, months: range(0, 10),
    text: '「糸を10巻、来月末までに。1巻900Gで買います。納められなかったら違約金ね」',
    choices: [
      {
        label: '受ける', detail: '糸10巻を900G/巻で納品（来月末まで）／未達は違約金3,000G',
        apply: api => api.addContract({
          label: '手芸店：糸10巻', goodsIds: ['yarn'], qty: 10, unitPrice: 900,
          deadlineMonth: api.month + 1, penalty: 3_000,
        }),
      },
      SKIP,
    ],
  },
  deptStore: {
    who: '老舗百貨店', emoji: '🏬', title: '冬の催事', weight: 10, months: range(5, 9),
    text: '「催事にセーターかブランケットを4着。1着6,000Gでいかが？」',
    choices: [
      {
        label: '受ける', detail: 'セーター/ブランケット計4着を6,000G/着で（来月末まで）／未達は違約金4,000G',
        apply: api => api.addContract({
          label: '百貨店：冬物4着', goodsIds: ['sweater', 'blanket'], qty: 4, unitPrice: 6_000,
          deadlineMonth: api.month + 1, penalty: 4_000,
        }),
      },
      SKIP,
    ],
  },
  bbqFest: {
    who: 'BBQフェス実行委員会', emoji: '🔥', title: '屋台の出店枠', weight: 10, months: range(2, 5),
    text: '「屋台でジンギスカン6セット。今月中なら1セット4,200Gで引き取ります！」',
    choices: [
      {
        label: '出店する', detail: 'ジンギスカン6セットを4,200Gで（今月末まで）／未達は違約金3,000G',
        apply: api => api.addContract({
          label: 'BBQフェス：ジンギスカン6', goodsIds: ['genghis'], qty: 6, unitPrice: 4_200,
          deadlineMonth: api.month, penalty: 3_000,
        }),
      },
      SKIP,
    ],
  },
  feedFutures: {
    who: '飼料問屋', emoji: '🌾', title: 'エサの先物契約', weight: 8, months: range(0, 8),
    text: '「いま2,000G払ってくれたら、3ヶ月エサ代を4割引きにしますよ」',
    choices: [
      {
        label: '契約する', detail: '−2,000G／3ヶ月間エサ代×0.6', cost: 2_000,
        apply: api => {
          api.pay(2_000, 'エサ先物');
          api.addMod({ kind: 'feedMul', value: 0.6, untilMonth: api.month + 2, label: 'エサ先物' });
        },
      },
      SKIP,
    ],
  },
  truckRental: {
    who: '運送会社', emoji: '🚛', title: 'トラック貸します', weight: 9,
    text: '「今月だけ1台、1,200Gでどうです？ 運転手付き」',
    choices: [
      {
        label: '借りる', detail: '−1,200G／今月トラック+1台', cost: 1_200,
        apply: api => {
          api.pay(1_200, 'トラックレンタル');
          api.addMod({ kind: 'extraTrucks', value: 1, untilMonth: api.month, label: 'レンタルトラック' });
        },
      },
      SKIP,
    ],
  },
  shearMaster: {
    who: '毛刈り名人ヨーゼフ', emoji: '💈', title: '腕を貸そうか', weight: 7,
    text: '「600Gで今月手伝うよ。1日で羊を丸裸にしてみせる」',
    choices: [
      {
        label: '頼む', detail: '−600G／今月の毛刈り班+4頭', cost: 600,
        apply: api => {
          api.pay(600, '毛刈り名人');
          api.addMod({ kind: 'shearCapAdd', value: 4, untilMonth: api.month, label: '毛刈り名人' });
        },
      },
      SKIP,
    ],
  },
  coldStorage: {
    who: '冷蔵倉庫', emoji: '🧊', title: '空きが出ました', weight: 7, months: range(0, 10),
    text: '「1,000Gで2ヶ月、冷蔵スペースを貸せます。お肉が長もちしますよ」',
    choices: [
      {
        label: '借りる', detail: '−1,000G／2ヶ月間、肉の鮮度+1ヶ月', cost: 1_000,
        apply: api => {
          api.pay(1_000, '冷蔵倉庫');
          api.addMod({ kind: 'freshAdd', value: 1, untilMonth: api.month + 1, label: '冷蔵倉庫' });
        },
      },
      SKIP,
    ],
  },
  influencer: {
    who: 'インフルエンサー', emoji: '🤳', title: '紹介してあげる', weight: 8,
    text: '「ちょっと安くしてくれたら、フォロワーに紹介しますよ〜」',
    choices: [
      {
        label: '紹介してもらう', detail: '今月、両ラインの需要×1.4・単価×0.9',
        apply: api => {
          api.addMod({ kind: 'demandMul', value: 1.4, untilMonth: api.month, label: 'インフルエンサー' });
          api.addMod({ kind: 'priceMul', value: 0.9, untilMonth: api.month, label: 'インフルエンサー' });
        },
      },
      SKIP,
    ],
  },
  woolAuction: {
    who: '羊毛オークション', emoji: '🔨', title: '羊毛を買い取ります', weight: 8,
    needs: s => stockQty(s.companies.farm.stock, 'wool') + stockQty(s.companies.wool.stock, 'wool') > 0,
    text: '「倉庫の羊毛、1袋700Gで全部引き取りますよ。現金即払い」',
    choices: [
      {
        label: '全部売る', detail: 'ファームとウールの羊毛を700G/袋で即現金化',
        apply: api => { api.sellStock('wool', ['farm', 'wool'], 700); },
      },
      SKIP,
    ],
  },
  farmTour: {
    who: 'こども牧場体験', emoji: '🎒', title: '協賛のお願い', weight: 7, months: range(0, 5),
    text: '「1,500Gの協賛で、子どもたちがメェーズの応援団に。ファンが増えますよ」',
    choices: [
      {
        label: '協賛する', detail: '−1,500G／メェーズ応援ポイント+1・今月の需要×1.1', cost: 1_500,
        apply: api => {
          api.pay(1_500, '牧場体験協賛');
          api.addSponsorPoints(1);
          api.addMod({ kind: 'demandMul', value: 1.1, untilMonth: api.month, label: '牧場体験' });
        },
      },
      SKIP,
    ],
  },
};

export function drawOffer(s: RunState, rng: Rng): OfferId | undefined {
  if (s.month === 0) return undefined; // 初月はチュートリアル的に静かに
  if (rng.next() >= OFFER_CHANCE) return undefined;
  const cands = (Object.entries(OFFERS) as [OfferId, OfferDef][])
    .filter(([, d]) => (!d.months || d.months.includes(s.month)) && (!d.needs || d.needs(s)));
  const total = cands.reduce((t, [, d]) => t + d.weight, 0);
  let r = rng.next() * total;
  for (const [id, d] of cands) { r -= d.weight; if (r <= 0) return id; }
  return cands.at(-1)?.[0];
}

export function draftTools(s: RunState, rng: Rng): ToolId[] | undefined {
  if (!TOOL_DRAFT_MONTHS.includes(s.month)) return undefined;
  const owned = new Set(s.tools ?? []);
  const pool = TOOL_IDS.filter(t => !owned.has(t));
  const out: ToolId[] = [];
  while (out.length < 3 && pool.length > 0) {
    out.push(pool.splice(Math.floor(rng.next() * pool.length), 1)[0]);
  }
  return out;
}

/** 道具を1つ選ぶ（ドラフト中のみ有効） */
export function pickTool(s: RunState, tool: ToolId): RunState {
  if (!s.toolDraft?.includes(tool)) return s;
  return { ...s, tools: [...(s.tools ?? []), tool], toolDraft: undefined };
}
