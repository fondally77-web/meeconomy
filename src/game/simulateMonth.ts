/** simulateMonth — 1ヶ月ぶんの経済シミュレーション本体。
 *  手順：⓪借入/返済・オファー・スポンサー ①メェーズ更新 ②効果の合算（イベントは前月末に抽選済み）
 *       ③ファーム（導入/エサ/毛刈り/出荷） ④上流→下流へ 輸送＆生産（トラック制約）
 *       ⑤納品契約→外部販売→倉庫代 ⑥固定費・利息 ⑦鮮度・廃棄 ⑧契約期限・群れシフト
 *       ⑨ズレ探し・品評会・融資審査 ⑩月次結果 ⑪翌月の準備（イベント・オファー・道具ドラフト）
 *  会計方針：
 *   - 会社視点P/Lは振替価格ベース（unitCost）、連結は真実原価（groupCost）で算出
 *   - 内部売買は TRANSFER 仕訳（売手：売上/原価、買手：在庫。現金は動かない）
 *   - 輸送は荷主が運賃をロジへ（内部）、ロジが燃料を外部へ支払う
 *   - 借入・返済は損益に影響しない（利息のみ費用）
 */
import type {
  RunState, MonthlyOrders, MonthlyResult, CompanyId, GoodsId, RouteId,
  StockLot, JournalLine, EngineOptions, MarketLine, RecipeId, BreedId,
} from './types.js';
import * as C from './constants.js';
import { makeEntry, monthlyPL } from './accounting/journal.js';
import { mergeLot, takeFromStock, stockQty, shiftFlock, shipSheep, totalSheep } from './pipeline/flock.js';
import { mulberry32, type Rng } from './rng.js';
import { SELLABLE, expectedDemand, sellPrice } from './market.js';
import { updateBallpark, rollEvent } from './ballpark.js';
import { generatePuzzle } from './puzzle/ledgerGap.js';
import { effective, isGoldenFleece, woolBagsFor, type Effective } from './effects.js';
import { OFFERS, drawOffer, draftTools, type OfferApi } from './offers.js';
import { BREEDS, BREED_IDS } from './content.js';

const ROUTE_ENDS: Record<RouteId, [CompanyId, CompanyId]> = {
  'farm-meat': ['farm', 'meat'], 'farm-wool': ['farm', 'wool'],
  'meat-delica': ['meat', 'delica'], 'meat-sales': ['meat', 'sales'],
  'delica-sales': ['delica', 'sales'], 'wool-apparel': ['wool', 'apparel'],
  'apparel-sales': ['apparel', 'sales'],
};

interface Ctx {
  s: RunState; month: number; opts: EngineOptions; E: Effective;
  cashIn: number; cashOut: number;
  routeUsed: Record<RouteId, number>;
  routeCap: Record<RouteId, number>;
  soldBoxes: number; disposed: number;
  lineRevenue: Record<MarketLine, number>;
  lineGroupCogs: Record<MarketLine, number>;
  extRevenue: number; extGroupCogs: number; extExpense: number;
  transfers: { route: RouteId; goodsId: GoodsId; qty: number; unitPrice: number }[];
  notes: string[];
  goldenFleece: number; storageFee: number; interest: number;
}

function post(ctx: Ctx, type: Parameters<typeof makeEntry>[1]['type'], docId: string, lines: JournalLine[]) {
  ctx.s.journal.push(makeEntry(ctx.month, { type, docId }, lines.filter(l => l.amount > 0)));
}
function cashOut(ctx: Ctx, amount: number) { ctx.s.cash -= amount; ctx.cashOut += amount; }
function cashIn(ctx: Ctx, amount: number) { ctx.s.cash += amount; ctx.cashIn += amount; }

/** 外部への雑費（オファー・スポンサー・違約金） */
function payExternal(ctx: Ctx, amount: number, label: string, type: 'OFFER'|'SPONSOR'|'CONTRACT' = 'OFFER') {
  if (amount <= 0) return;
  post(ctx, type, label, [
    { account: 'otherExpense', side: 'debit', amount, companyId: 'hq' },
    { account: 'cash', side: 'credit', amount, companyId: 'hq' },
  ]);
  cashOut(ctx, amount);
  ctx.extExpense += amount;
}

/** 外部からの雑収入（金の毛玉・品評会の賞金など） */
function receiveBonus(ctx: Ctx, amount: number, label: string, companyId: CompanyId) {
  if (amount <= 0) return;
  post(ctx, 'BONUS', label, [
    { account: 'cash', side: 'debit', amount, companyId },
    { account: 'bonusIncome', side: 'credit', amount, companyId },
  ]);
  cashIn(ctx, amount);
  ctx.extRevenue += amount;
}

/** 外部販売の記帳（在庫を出して現金を受け取る） */
function bookSale(ctx: Ctx, company: CompanyId, goodsId: GoodsId, qty: number, unitPrice: number, line?: MarketLine): number {
  const taken = takeFromStock(ctx.s.companies[company].stock, goodsId, qty);
  if (taken.qty <= 0) return 0;
  const revenue = unitPrice * taken.qty;
  const cogs = taken.unitCost * taken.qty;
  const groupCogs = taken.groupCost * taken.qty;
  post(ctx, 'SELL', goodsId, [
    { account: 'cash', side: 'debit', amount: revenue, companyId: company },
    { account: 'sales', side: 'credit', amount: revenue, companyId: company, goodsId },
    { account: 'cogs', side: 'debit', amount: cogs, companyId: company, goodsId },
    { account: 'inventory', side: 'credit', amount: cogs, companyId: company, goodsId },
  ]);
  cashIn(ctx, revenue);
  ctx.soldBoxes += taken.qty;
  ctx.extRevenue += revenue;
  ctx.extGroupCogs += groupCogs;
  const l = line ?? C.GOODS_LINE[goodsId];
  if (l) { ctx.lineRevenue[l] += revenue; ctx.lineGroupCogs[l] += groupCogs; }
  return taken.qty;
}

/** 内部売買＋輸送。route容量の残りで丸め、実際に動いた数量を返す */
function transfer(ctx: Ctx, route: RouteId, goodsId: GoodsId, wantQty: number, unitPrice: number): number {
  const [from, to] = ROUTE_ENDS[route];
  const cap = Math.max(0, ctx.routeCap[route] - ctx.routeUsed[route]);
  const avail = stockQty(ctx.s.companies[from].stock, goodsId);
  const qty = Math.max(0, Math.min(wantQty, cap, avail));
  if (qty === 0) return 0;
  ctx.routeUsed[route] += qty;

  const taken = takeFromStock(ctx.s.companies[from].stock, goodsId, qty);
  const amount = unitPrice * qty;
  const costBasis = taken.unitCost * qty;
  // 内部売買仕訳（現金は動かない：売手 売上/原価、買手 在庫）
  post(ctx, 'TRANSFER', `${route}:${goodsId}`, [
    { account: 'cogs', side: 'debit', amount: costBasis, companyId: from, counterpartyId: to, goodsId },
    { account: 'inventory', side: 'credit', amount: costBasis, companyId: from, goodsId },
    { account: 'sales', side: 'credit', amount, companyId: from, counterpartyId: to, goodsId },
    { account: 'inventory', side: 'debit', amount, companyId: to, counterpartyId: from, goodsId },
  ]);
  mergeLot(ctx.s.companies[to].stock, {
    goodsId, qty, ageMonths: 0, unitCost: unitPrice, groupCost: taken.groupCost,
  });
  ctx.transfers.push({ route, goodsId, qty, unitPrice });
  chargeFreight(ctx, from, route, qty);
  return qty;
}

/** 運賃（荷主→ロジ：内部）＋燃料（ロジ→外部） */
function chargeFreight(ctx: Ctx, shipper: CompanyId, docId: string, qty: number) {
  const freight = C.FREIGHT_PER_BOX * qty;
  const fuel = Math.round(C.FUEL_PER_BOX * qty * (ctx.s.activeEvent.eventId === 'fuelSpike' ? 1.6 : 1));
  post(ctx, 'FREIGHT', docId, [
    { account: 'freight', side: 'debit', amount: freight, companyId: shipper, counterpartyId: 'logi' },
    { account: 'sales', side: 'credit', amount: freight, companyId: 'logi', counterpartyId: shipper },
  ]);
  post(ctx, 'FUEL', docId, [
    { account: 'freight', side: 'debit', amount: fuel, companyId: 'logi' },
    { account: 'cash', side: 'credit', amount: fuel, companyId: 'logi' },
  ]);
  cashOut(ctx, fuel);
  ctx.extExpense += fuel;
}

/** 加工（外部加工費を払い、入力ロットを出力ロットへ） */
function produce(
  ctx: Ctx, company: CompanyId, inputGoods: GoodsId, inputQty: number,
  outGoods: GoodsId, outQty: number, fee: number, docId: string,
): boolean {
  const st = ctx.s.companies[company].stock;
  if (stockQty(st, inputGoods) < inputQty) return false;
  const taken = takeFromStock(st, inputGoods, inputQty);
  const unitCost = Math.round((taken.unitCost * inputQty + fee) / outQty);
  const groupCost = Math.round((taken.groupCost * inputQty + fee) / outQty);
  post(ctx, 'PROD', docId, [
    { account: 'inventory', side: 'debit', amount: taken.unitCost * inputQty + fee, companyId: company, goodsId: outGoods },
    { account: 'inventory', side: 'credit', amount: taken.unitCost * inputQty, companyId: company, goodsId: inputGoods },
    { account: 'cash', side: 'credit', amount: fee, companyId: company },
  ]);
  cashOut(ctx, fee);
  // 加工費は在庫原価に乗るため extExpense には入れない（売れた時にgroupCogsで効く）
  mergeLot(st, { goodsId: outGoods, qty: outQty, ageMonths: 0, unitCost, groupCost });
  return true;
}

/** 納品契約：期限内なら毎月、売り場の在庫から優先して納める */
function deliverContracts(ctx: Ctx) {
  for (const c of ctx.s.contracts ?? []) {
    if (c.status !== 'active') continue;
    for (const g of c.goodsIds) {
      const rest = c.qty - c.delivered;
      if (rest <= 0) break;
      const q = Math.min(rest, stockQty(ctx.s.companies.sales.stock, g));
      if (q > 0) c.delivered += bookSale(ctx, 'sales', g, q, c.unitPrice);
    }
    if (c.delivered >= c.qty) {
      c.status = 'done';
      ctx.notes.push(`📦 契約達成：${c.label}`);
    }
  }
}

/** 外部販売：商品ごとの需要（確率的に整数化）まで売れる。販売網の上限は全商品合計 */
function sellExternal(ctx: Ctx, orders: MonthlyOrders, rng: Rng) {
  const salesStock = ctx.s.companies.sales.stock;
  let netLeft = ctx.E.caps.sales;
  for (const goodsId of SELLABLE) {
    const have = stockQty(salesStock, goodsId);
    const exp = expectedDemand(ctx.s, goodsId, orders.priceStance, ctx.E);
    const roll = rng.next(); // 在庫の有無に関わらず消費して乱数列を安定させる
    if (have <= 0 || netLeft <= 0) continue;
    const demand = Math.floor(exp) + (roll < exp - Math.floor(exp) ? 1 : 0);
    const q = Math.min(have, demand, netLeft);
    if (q <= 0) continue;
    netLeft -= bookSale(ctx, 'sales', goodsId, q, sellPrice(ctx.s, goodsId, orders.priceStance, ctx.E));
  }
}

function normalize(s: RunState) {
  s.tools ??= [];
  s.mods ??= [];
  s.contracts ??= [];
  s.finance ??= { loan: 0, rate: C.LOAN_INITIAL.rate, limit: C.LOAN_INITIAL.limit, interestPaid: 0 };
  s.ballpark.sponsorPoints ??= 0;
}

export function simulateMonth(
  prev: RunState, orders: MonthlyOrders, opts: EngineOptions = {},
): { next: RunState; result: MonthlyResult } {
  const s: RunState = structuredClone(prev);
  normalize(s);
  const month = s.month;
  const rng = mulberry32(0); rng.setState(s.rngState);
  const offerId = s.offer;
  s.offer = undefined;
  s.toolDraft = undefined;
  s.puzzle = undefined;

  const ctx: Ctx = {
    s, month, opts, E: effective(s, opts), cashIn: 0, cashOut: 0,
    routeUsed: Object.fromEntries(C.ROUTES.map(r => [r, 0])) as Record<RouteId, number>,
    routeCap: Object.fromEntries(C.ROUTES.map(r => [r, 0])) as Record<RouteId, number>,
    soldBoxes: 0, disposed: 0,
    lineRevenue: { meatLine: 0, apparelLine: 0 },
    lineGroupCogs: { meatLine: 0, apparelLine: 0 },
    extRevenue: 0, extGroupCogs: 0, extExpense: 0,
    transfers: [], notes: [],
    goldenFleece: 0, storageFee: 0, interest: 0,
  };
  const fin = s.finance!;

  // ⓪-1 借入・返済（損益には効かない）
  if (orders.borrow && orders.borrow > 0) {
    const amt = Math.max(0, Math.min(orders.borrow, fin.limit - fin.loan));
    if (amt > 0) {
      post(ctx, 'LOAN', 'borrow', [
        { account: 'cash', side: 'debit', amount: amt, companyId: 'hq' },
        { account: 'loan', side: 'credit', amount: amt, companyId: 'hq' },
      ]);
      cashIn(ctx, amt); fin.loan += amt;
      ctx.notes.push(`🏦 ${amt.toLocaleString()}G を借りた`);
    }
  } else if (orders.borrow && orders.borrow < 0) {
    const amt = Math.max(0, Math.min(-orders.borrow, fin.loan, s.cash));
    if (amt > 0) {
      post(ctx, 'LOAN', 'repay', [
        { account: 'loan', side: 'debit', amount: amt, companyId: 'hq' },
        { account: 'cash', side: 'credit', amount: amt, companyId: 'hq' },
      ]);
      cashOut(ctx, amt); fin.loan -= amt;
      ctx.notes.push(`🏦 ${amt.toLocaleString()}G を返した`);
    }
  }

  // ⓪-2 オファーの選択
  if (offerId && orders.offerChoice !== undefined) {
    const def = OFFERS[offerId];
    const choice = def.choices[orders.offerChoice];
    if (choice?.apply) {
      if (choice.cost && s.cash < choice.cost) {
        ctx.notes.push(`${def.emoji} 現金が足りず「${def.title}」は見送り`);
      } else {
        const api: OfferApi = {
          s, month,
          pay: (amount, label) => payExternal(ctx, amount, label),
          addMod: m => s.mods!.push({ fromMonth: month, ...m }),
          addContract: c => s.contracts!.push({ ...c, id: `CT${s.contracts!.length + 1}`, delivered: 0, status: 'active' }),
          addSheep: (n, unitPrice) => {
            const room = Math.max(0, effective(s, opts).flockCap - totalSheep(s.flock));
            const k = Math.min(n, room);
            if (k > 0) {
              s.flock.ready += k;
              post(ctx, 'BUY_LAMB', 'neighbor', [
                { account: 'livestock', side: 'debit', amount: C.SHEEP_BOOK_VALUE * k, companyId: 'farm' },
                { account: 'cash', side: 'credit', amount: unitPrice * k, companyId: 'farm' },
                { account: 'bonusIncome', side: 'credit', amount: (C.SHEEP_BOOK_VALUE - unitPrice) * k, companyId: 'farm' },
              ]);
              cashOut(ctx, unitPrice * k);
              ctx.extExpense -= (C.SHEEP_BOOK_VALUE - unitPrice) * k;
            }
            ctx.notes.push(`🐑 羊を${k}頭引き取った${k < n ? `（${n - k}頭は枠に入らず）` : ''}`);
            return k;
          },
          sellStock: (goodsId, from, price) => {
            let sold = 0;
            for (const cid of from) sold += bookSale(ctx, cid, goodsId, stockQty(s.companies[cid].stock, goodsId), price);
            ctx.notes.push(`🔨 ${sold}個を即売りした`);
            return sold;
          },
          addSponsorPoints: n => { s.ballpark.sponsorPoints = (s.ballpark.sponsorPoints ?? 0) + n; },
          note: t => ctx.notes.push(t),
        };
        choice.apply(api);
      }
    }
  }

  // ⓪-3 メェーズ スポンサー（4-9月）
  const sponsor = month <= 5 ? (orders.sponsor ?? 0) : 0;
  if (sponsor > 0) {
    payExternal(ctx, C.SPONSOR_COST[sponsor], 'sponsor', 'SPONSOR');
    s.ballpark.sponsorPoints = (s.ballpark.sponsorPoints ?? 0) + C.SPONSOR_POINTS[sponsor];
  }

  // ① メェーズ
  s.ballpark = updateBallpark(s.ballpark, month, rng, {
    winBoost: C.SPONSOR_WIN_BOOST[sponsor], teamPowerAdd: ctx.E.teamPowerAdd,
  });

  // ② 効果の合算（オファーで増えた一時効果を反映）
  const E = ctx.E = effective(s, opts);
  for (const r of C.ROUTES) {
    let cap = (orders.truckAssignment[r] ?? 0) * E.truckLoad;
    if (s.activeEvent.eventId === 'roadWork') cap = Math.floor(cap * 0.8);
    ctx.routeCap[r] = cap;
  }
  const assigned = C.ROUTES.reduce((t, r) => t + (orders.truckAssignment[r] ?? 0), 0);
  if (assigned > E.trucks) {
    for (const r of C.ROUTES) ctx.routeCap[r] = Math.floor(ctx.routeCap[r] * E.trucks / assigned);
  }

  // ③ ファーム：子羊導入
  const room = Math.max(0, E.flockCap - totalSheep(s.flock));
  const buy = Math.min(Math.max(0, orders.lambsToBuy), room, Math.floor(Math.max(0, s.cash) / Math.max(1, E.lambPrice)));
  if (buy > 0) {
    s.flock.lambs += buy;
    post(ctx, 'BUY_LAMB', 'lamb', [
      { account: 'livestock', side: 'debit', amount: C.SHEEP_BOOK_VALUE * buy, companyId: 'farm' },
      { account: 'cash', side: 'credit', amount: E.lambPrice * buy, companyId: 'farm' },
      { account: 'bonusIncome', side: 'credit', amount: (C.SHEEP_BOOK_VALUE - E.lambPrice) * buy, companyId: 'farm' },
    ]);
    // 相場安の差額は雑収入で調整（帳簿価額800を維持するため）
    if (E.lambPrice > C.SHEEP_BOOK_VALUE) throw new Error('lamb price above book value not supported');
    cashOut(ctx, E.lambPrice * buy);
    ctx.extExpense -= (C.SHEEP_BOOK_VALUE - E.lambPrice) * buy;
  }

  // エサ代（総頭数）
  const feed = E.feedUnit * totalSheep(s.flock);
  if (feed > 0) {
    post(ctx, 'FEED', 'feed', [
      { account: 'feedCost', side: 'debit', amount: feed, companyId: 'farm' },
      { account: 'cash', side: 'credit', amount: feed, companyId: 'farm' },
    ]);
    cashOut(ctx, feed); ctx.extExpense += feed;
  }

  // 毛刈り（金の毛玉・看板羊の上質な毛）
  const star = s.star;
  const sheared = Math.max(0, Math.min(orders.sheepToShear, s.flock.ready, E.shearCap));
  const starSheared = !!(orders.shearStar && star?.alive && star.bucket === 'ready' && sheared > 0);
  if (sheared > 0) {
    const bags = woolBagsFor(sheared, E.woolYield) + (starSheared ? C.STAR_EXTRA_WOOL : 0);
    const fee = E.shearFee * sheared;
    if (bags > 0) {
      post(ctx, 'SHEAR', 'shear', [
        { account: 'inventory', side: 'debit', amount: Math.max(fee, bags), companyId: 'farm', goodsId: 'wool' },
        ...(fee > 0
          ? [{ account: 'cash', side: 'credit', amount: fee, companyId: 'farm' } as JournalLine]
          : [{ account: 'bonusIncome', side: 'credit', amount: bags, companyId: 'farm' } as JournalLine]),
      ]);
      const unit = Math.max(1, Math.round(fee / bags)); // 原価は刈毛費のみ（フェス時は名目1G）
      mergeLot(s.companies.farm.stock, { goodsId: 'wool', qty: bags, ageMonths: 0, unitCost: unit, groupCost: unit });
    } else if (fee > 0) {
      post(ctx, 'SHEAR', 'shear-nowool', [
        { account: 'otherExpense', side: 'debit', amount: fee, companyId: 'farm' },
        { account: 'cash', side: 'credit', amount: fee, companyId: 'farm' },
      ]);
      ctx.extExpense += fee;
    }
    if (fee > 0) cashOut(ctx, fee);
    s.flock.ready -= sheared;
    for (let k = 0; k < sheared; k++) {
      if (isGoldenFleece(prev, k, E.goldChance)) ctx.goldenFleece++;
    }
    if (ctx.goldenFleece > 0) {
      receiveBonus(ctx, C.GOLD_VALUE * ctx.goldenFleece, 'goldenFleece', 'farm');
      ctx.notes.push(`✨ 金の毛玉×${ctx.goldenFleece}（${(C.GOLD_VALUE * ctx.goldenFleece).toLocaleString()}G）`);
    }
    if (starSheared && star) { star.shearCount++; }
  }

  // 出荷（肉行き）：livestock→farm在庫のsheepロット化
  let shipped = 0;
  const shipStar = !!(orders.shipStar && star?.alive);
  if (orders.shipFrom) {
    const sf = orders.shipFrom;
    const r = Math.max(0, Math.min(sf.ready, s.flock.ready));
    const c1 = Math.max(0, Math.min(sf.cd1, s.flock.cd1));
    const c2 = Math.max(0, Math.min(sf.cd2, s.flock.cd2));
    s.flock = { ...s.flock, ready: s.flock.ready - r, cd1: s.flock.cd1 - c1, cd2: s.flock.cd2 - c2 };
    shipped = r + c1 + c2;
  } else {
    // 看板羊は明示しない限り出荷しない
    const reserve = star?.alive && !shipStar ? star.bucket : null;
    const f = { ...s.flock };
    if (reserve) f[reserve] -= 1;
    const res = shipSheep(f, Math.max(0, orders.sheepToShip));
    if (reserve) res.flock[reserve] += 1;
    s.flock = res.flock; shipped = res.shipped;
  }
  if (shipStar && star && shipped > 0) {
    star.alive = false;
    ctx.notes.push(`🥩 ${star.name}を出荷した`);
  }
  if (shipped > 0) {
    post(ctx, 'PROD', 'sheep-to-stock', [
      { account: 'inventory', side: 'debit', amount: C.SHEEP_BOOK_VALUE * shipped, companyId: 'farm', goodsId: 'sheep' },
      { account: 'livestock', side: 'credit', amount: C.SHEEP_BOOK_VALUE * shipped, companyId: 'farm' },
    ]);
    mergeLot(s.companies.farm.stock, {
      goodsId: 'sheep', qty: shipped, ageMonths: 0,
      unitCost: C.SHEEP_BOOK_VALUE, groupCost: C.SHEEP_BOOK_VALUE,
    });
  }

  // ④ 輸送＆生産（上流→下流の一筆書き：当月生産分は当月中に流せる）
  transfer(ctx, 'farm-meat', 'sheep', stockQty(s.companies.farm.stock, 'sheep'), C.TRANSFER_PRICE.sheep!);
  transfer(ctx, 'farm-wool', 'wool', stockQty(s.companies.farm.stock, 'wool'), C.TRANSFER_PRICE.wool!);

  // ミート：と畜
  let lineTroubleTarget: CompanyId | null = null;
  if (s.activeEvent.eventId === 'lineTrouble') lineTroubleTarget = rng.next() < 0.5 ? 'delica' : 'apparel';
  const toSlaughter = Math.min(orders.slaughterQty, E.caps.meat, stockQty(s.companies.meat.stock, 'sheep'));
  for (let i = 0; i < toSlaughter; i++) {
    produce(ctx, 'meat', 'sheep', 1, 'lambMeat', E.meatPerSheep, C.SLAUGHTER_FEE_PER_SHEEP, 'slaughter');
  }
  // ラム肉の直販/加工回し
  const meatAvail = stockQty(s.companies.meat.stock, 'lambMeat');
  const direct = Math.round(meatAvail * Math.min(1, Math.max(0, orders.meatDirectRatio)));
  transfer(ctx, 'meat-sales', 'lambMeat', direct, C.TRANSFER_PRICE.lambMeat!);
  transfer(ctx, 'meat-delica', 'lambMeat', stockQty(s.companies.meat.stock, 'lambMeat'), C.TRANSFER_PRICE.lambMeat!);

  // デリカ：レシピ加工
  let delicaCap = E.caps.delica;
  if (lineTroubleTarget === 'delica') delicaCap = Math.floor(delicaCap / 2);
  let delicaMade = 0;
  for (const rid of C.MEAT_RECIPES) {
    if (!E.recipes.includes(rid)) continue;
    const want = orders.meatRecipes[rid] ?? 0;
    const def = C.RECIPES[rid];
    for (let i = 0; i < want && delicaMade < delicaCap; i++) {
      if (!produce(ctx, 'delica', def.inputGoods, def.inputQty, rid, 1, def.fee, rid)) break;
      delicaMade++;
    }
  }
  for (const rid of C.MEAT_RECIPES) {
    transfer(ctx, 'delica-sales', rid, stockQty(s.companies.delica.stock, rid),
      Math.round(C.RECIPES[rid].marketPrice * C.SALES_TRANSFER_RATIO));
  }

  // ウール：紡績
  const toSpin = Math.min(orders.spinQty, E.caps.wool, stockQty(s.companies.wool.stock, 'wool'));
  for (let i = 0; i < toSpin; i++) {
    produce(ctx, 'wool', 'wool', 1, 'yarn', C.YARN_PER_WOOL, C.SPIN_FEE_PER_YARN * C.YARN_PER_WOOL, 'spin');
  }
  // 糸の直販（apparel-sales容量を共用）と縫製回し
  const yarnAvail = stockQty(s.companies.wool.stock, 'yarn');
  const yarnDirect = Math.round(yarnAvail * Math.min(1, Math.max(0, orders.yarnDirectRatio)));
  if (yarnDirect > 0) {
    const cap = Math.max(0, ctx.routeCap['apparel-sales'] - ctx.routeUsed['apparel-sales']);
    const q = Math.min(yarnDirect, cap);
    if (q > 0) {
      // 便宜上 wool→sales の直接内部売買として記帳（帯域はapparel-salesを消費）
      const taken = takeFromStock(s.companies.wool.stock, 'yarn', q);
      const price = C.TRANSFER_PRICE.yarn!;
      ctx.routeUsed['apparel-sales'] += q;
      post(ctx, 'TRANSFER', 'wool-sales:yarn', [
        { account: 'cogs', side: 'debit', amount: taken.unitCost * q, companyId: 'wool', counterpartyId: 'sales', goodsId: 'yarn' },
        { account: 'inventory', side: 'credit', amount: taken.unitCost * q, companyId: 'wool', goodsId: 'yarn' },
        { account: 'sales', side: 'credit', amount: price * q, companyId: 'wool', counterpartyId: 'sales', goodsId: 'yarn' },
        { account: 'inventory', side: 'debit', amount: price * q, companyId: 'sales', counterpartyId: 'wool', goodsId: 'yarn' },
      ]);
      mergeLot(s.companies.sales.stock, { goodsId: 'yarn', qty: q, ageMonths: 0, unitCost: price, groupCost: taken.groupCost });
      ctx.transfers.push({ route: 'apparel-sales', goodsId: 'yarn', qty: q, unitPrice: price });
      chargeFreight(ctx, 'wool', 'wool-sales', q);
    }
  }
  transfer(ctx, 'wool-apparel', 'yarn', stockQty(s.companies.wool.stock, 'yarn'), C.TRANSFER_PRICE.yarn!);

  // アパレル：縫製
  let apparelCap = E.caps.apparel;
  if (lineTroubleTarget === 'apparel') apparelCap = Math.floor(apparelCap / 2);
  let apparelMade = 0;
  for (const rid of C.APPAREL_RECIPES) {
    if (!E.recipes.includes(rid)) continue;
    const want = orders.apparelRecipes[rid] ?? 0;
    const def = C.RECIPES[rid];
    for (let i = 0; i < want && apparelMade < apparelCap; i++) {
      if (!produce(ctx, 'apparel', def.inputGoods, def.inputQty, rid, 1, def.fee, rid)) break;
      apparelMade++;
    }
  }
  for (const rid of C.APPAREL_RECIPES) {
    transfer(ctx, 'apparel-sales', rid, stockQty(s.companies.apparel.stock, rid),
      Math.round(C.RECIPES[rid].marketPrice * C.SALES_TRANSFER_RATIO));
  }

  // ⑤ 納品契約 → 外部販売 → 倉庫代
  deliverContracts(ctx);
  sellExternal(ctx, orders, rng);
  const unsold = s.companies.sales.stock
    .filter(l => !C.PERISHABLE.includes(l.goodsId))
    .reduce((t, l) => t + l.qty, 0);
  if (unsold > 0) {
    ctx.storageFee = C.STORAGE_FEE * unsold;
    post(ctx, 'STORAGE', 'storage', [
      { account: 'storageCost', side: 'debit', amount: ctx.storageFee, companyId: 'sales' },
      { account: 'cash', side: 'credit', amount: ctx.storageFee, companyId: 'sales' },
    ]);
    cashOut(ctx, ctx.storageFee); ctx.extExpense += ctx.storageFee;
  }

  // ⑥ 固定費・利息
  post(ctx, 'FIXED', 'fixed', [
    { account: 'fixedCost', side: 'debit', amount: C.FIXED_COST_MONTHLY, companyId: 'hq' },
    { account: 'cash', side: 'credit', amount: C.FIXED_COST_MONTHLY, companyId: 'hq' },
  ]);
  cashOut(ctx, C.FIXED_COST_MONTHLY); ctx.extExpense += C.FIXED_COST_MONTHLY;
  if (fin.loan > 0) {
    ctx.interest = Math.round(fin.loan * fin.rate);
    post(ctx, 'INTEREST', 'interest', [
      { account: 'interestExpense', side: 'debit', amount: ctx.interest, companyId: 'hq' },
      { account: 'cash', side: 'credit', amount: ctx.interest, companyId: 'hq' },
    ]);
    cashOut(ctx, ctx.interest); ctx.extExpense += ctx.interest;
    fin.interestPaid += ctx.interest;
  }

  // ⑦ 鮮度・廃棄（肉系のみ。全社の在庫を加齢）
  for (const cid of Object.keys(s.companies) as CompanyId[]) {
    const st = s.companies[cid].stock;
    for (const lot of [...st]) {
      lot.ageMonths++;
      if (C.PERISHABLE.includes(lot.goodsId) && lot.ageMonths >= E.freshLife) {
        post(ctx, 'DISPOSE', `${cid}:${lot.goodsId}`, [
          { account: 'disposalLoss', side: 'debit', amount: lot.unitCost * lot.qty, companyId: cid, goodsId: lot.goodsId },
          { account: 'inventory', side: 'credit', amount: lot.unitCost * lot.qty, companyId: cid, goodsId: lot.goodsId },
        ]);
        ctx.disposed += lot.qty;
        ctx.extExpense += lot.groupCost * lot.qty; // 連結には真実原価で効く
        st.splice(st.indexOf(lot), 1);
      }
    }
  }
  s.disposedTotal += ctx.disposed;

  // ⑧ 契約期限
  for (const c of s.contracts ?? []) {
    if (c.status === 'active' && c.deadlineMonth <= month) {
      c.status = 'failed';
      payExternal(ctx, c.penalty, `penalty:${c.id}`, 'CONTRACT');
      ctx.notes.push(`⚠️ 契約未達：${c.label}（${c.delivered}/${c.qty}）違約金${c.penalty.toLocaleString()}G`);
    }
  }

  // 群れシフト（毛刈りクールダウン）と看板羊の移動
  s.flock = shiftFlock(s.flock, sheared);
  if (star?.alive) {
    if (starSheared) star.bucket = 'cd2';
    else if (star.bucket === 'cd2') star.bucket = 'cd1';
    else if (star.bucket === 'cd1') star.bucket = 'ready';
  }

  // ⑨ ズレ探しパズル生成
  if (s.activeEvent.eventId === 'ledgerGap' && ctx.transfers.length > 0) {
    s.puzzle = generatePuzzle(ctx.transfers, rng, s.gapsTotal, E.puzzleTime);
    s.gapsTotal++;
  }

  // 品評会（10月末）
  if (month === C.CONTEST_MONTH && star) {
    if (!star.alive) {
      ctx.notes.push(`🏅 品評会。${star.name}の姿はもうない……`);
    } else {
      star.contest = star.shearCount >= 3 ? 'grandPrix' : star.shearCount >= 1 ? 'prize' : 'entry';
      const prize = C.CONTEST_PRIZE[star.contest];
      receiveBonus(ctx, prize, 'contest', 'farm');
      ctx.notes.push(star.contest === 'grandPrix'
        ? `🏆 品評会グランプリ！${star.name}の毛並みが審査員をうならせた（+${prize.toLocaleString()}G）`
        : star.contest === 'prize'
          ? `🎀 品評会で入賞。${star.name}、よくがんばった（+${prize.toLocaleString()}G）`
          : `🐑 品評会に参加。${star.name}は毛が伸びすぎて審査員が見えなかった`);
    }
  }

  // 融資審査（9月末）：手元の実力（現金−借入）で格付け
  if (month === C.CREDIT_REVIEW_MONTH) {
    const net = s.cash - fin.loan;
    const row = C.CREDIT_TABLE.find(r => net >= r.min)!;
    fin.rating = row.rating; fin.rate = row.rate; fin.limit = row.limit;
    ctx.notes.push(`🏦 融資審査の結果：格付け${row.rating}（金利${Math.round(row.rate * 100)}%・借入枠${row.limit.toLocaleString()}G）`);
  }

  // ⑩ 月次結果
  const companies: CompanyId[] = ['farm', 'meat', 'delica', 'wool', 'apparel', 'sales', 'logi', 'hq'];
  const companyPLs = monthlyPL(s.journal, month, companies);
  const simpleSum = companyPLs.reduce((t, p) => t + p.profit, 0);
  const consolidated = ctx.extRevenue - ctx.extGroupCogs - ctx.extExpense;
  const result: MonthlyResult = {
    month,
    companyPLs,
    simpleSum,
    eliminations: simpleSum - consolidated,
    consolidatedProfit: consolidated,
    lineRevenue: ctx.lineRevenue,
    lineGroupProfit: {
      meatLine: ctx.lineRevenue.meatLine - ctx.lineGroupCogs.meatLine,
      apparelLine: ctx.lineRevenue.apparelLine - ctx.lineGroupCogs.apparelLine,
    },
    cashIn: ctx.cashIn,
    cashOut: ctx.cashOut,
    cashEnd: s.cash,
    disposedBoxes: ctx.disposed,
    sheepCount: totalSheep(s.flock),
    soldBoxes: ctx.soldBoxes,
    eventId: s.activeEvent.eventId,
    ballparkNews: s.ballpark.newsLog[s.ballpark.newsLog.length - 1] ?? '',
    goldenFleece: ctx.goldenFleece,
    storageFee: ctx.storageFee,
    interest: ctx.interest,
    unsoldBoxes: s.companies.sales.stock.reduce((t, l) => t + l.qty, 0),
    notes: ctx.notes,
  };
  s.history.push(result);
  if (s.cash < 0) s.bankrupt = true;
  s.month++;

  // ⑪ 翌月の準備：イベントは月初に見えるよう前倒しで抽選する
  if (!s.bankrupt && s.month < C.RUN_MONTHS) {
    const championLastMonth = s.ballpark.leagueChampion && s.ballpark.phase === 'champion';
    s.activeEvent = rollEvent(s.month, rng, championLastMonth, s.gapsTotal);
    s.offer = drawOffer(s, rng);
    s.toolDraft = draftTools(s, rng);
  }
  s.mods = (s.mods ?? []).filter(m => m.untilMonth >= s.month);
  s.rngState = rng.getState();
  return { next: s, result };
}

// ── 初期状態 ──
export interface RunSetup { breed?: BreedId; starName?: string }

export function initRun(seed: number, setup: RunSetup = {}): RunState {
  const companies = {} as RunState['companies'];
  for (const cid of ['farm','meat','delica','wool','apparel','sales','logi','hq'] as CompanyId[]) {
    companies[cid] = { id: cid, capacity: C.COMPANY_CAPACITY[cid], stock: [] as StockLot[] };
  }
  const rng = mulberry32(seed);
  const breed = setup.breed ? BREEDS[setup.breed] : undefined;
  return {
    month: 0,
    cash: C.INITIAL_CASH,
    journal: [],
    flock: { ready: 5 + (breed?.startSheep ?? 0), cd1: 0, cd2: 0, lambs: 0, capacity: C.FLOCK_CAPACITY },
    companies,
    logi: { trucks: C.TRUCKS_INITIAL, capacityPerTruck: C.TRUCK_LOAD },
    ballpark: { teamPower: 50, savings: 0, standing: 4, brandFactor: 1, phase: 'pennant', headerLabel: '開幕！', leagueChampion: false, japanChampion: false, newsLog: [], sponsorPoints: 0 },
    activeEvent: { eventId: 'none' },
    history: [],
    disposedTotal: 0,
    gapsFound: 0,
    gapsTotal: 0,
    bankrupt: false,
    rngState: rng.getState(),
    seed,
    breed: setup.breed,
    tools: [],
    mods: [],
    contracts: [],
    finance: { loan: 0, rate: C.LOAN_INITIAL.rate, limit: C.LOAN_INITIAL.limit, interestPaid: 0 },
    star: setup.starName ? { name: setup.starName, alive: true, bucket: 'ready', shearCount: 0 } : undefined,
    gapStreak: 0,
    puzzleRewards: 0,
  };
}

/** ラン開始時に提示する品種3択（シードで決定） */
export function draftBreeds(seed: number): BreedId[] {
  const rng = mulberry32((seed ^ 0xb5eed) >>> 0);
  const pool = [...BREED_IDS];
  const out: BreedId[] = [];
  while (out.length < 3) out.push(pool.splice(Math.floor(rng.next() * pool.length), 1)[0]);
  return out;
}
