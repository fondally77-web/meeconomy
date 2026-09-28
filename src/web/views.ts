/** 画面の組み立て。部品（パネル）を共通化し、PC用とスマホ用で並べ方を分ける */
import type { App, Plan, SheepView } from './state.js';
import { sheepList, trucksUsed, hasSave } from './state.js';
import type { RunState, RouteId, GoodsId, RecipeId, CompanyId, MonthlyResult, StockLot } from '../game/types.js';
import { effective, isGoldenFleece, woolBagsFor } from '../game/effects.js';
import { expectedDemand, sellPrice } from '../game/market.js';
import { OFFERS } from '../game/offers.js';
import { championRate } from '../game/ballpark.js';
import { BREEDS, TOOLS, GOODS_LABEL, GOODS_EMOJI, COMPANY_LABEL, COMPANY_EMOJI } from '../game/content.js';
import { RECIPES, MEAT_RECIPES, APPAREL_RECIPES, PERISHABLE, SPONSOR_COST, STAR_EXTRA_WOOL, FIXED_COST_MONTHLY, RUN_MONTHS, CONTEST_MONTH, RANK_THRESHOLDS } from '../game/constants.js';
import { MONTH_LABELS } from '../game/runScenario.js';
import { GAP_CAUSES } from '../game/puzzle/ledgerGap.js';
import { sheepSvg } from './sheep.js';
import { commandHint, resultComment, EVENT_INFO } from './texel.js';

// ── 小物 ──
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const g = (v: number) => `${v < 0 ? '▲' : ''}${Math.abs(Math.round(v)).toLocaleString('ja-JP')}G`;
const monthLabel = (m: number) => MONTH_LABELS[Math.min(11, Math.max(0, m))];
const stepper = (key: string, value: number | string, opts: { min?: boolean; max?: boolean; unit?: string } = {}) => `
  <span class="stepper">
    <button type="button" data-action="step" data-key="${key}" data-d="-1" ${opts.min ? 'disabled' : ''} aria-label="へらす">−</button>
    <output>${value}${opts.unit ?? ''}</output>
    <button type="button" data-action="step" data-key="${key}" data-d="1" ${opts.max ? 'disabled' : ''} aria-label="ふやす">＋</button>
  </span>`;
const seg = (key: string, cur: string | number, items: [string | number, string][]) => `
  <div class="seg" role="group">${items.map(([v, label]) =>
    `<button type="button" data-action="set" data-key="${key}" data-val="${v}" class="${String(v) === String(cur) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
const panel = (title: string, body: string, cls = '') => `<section class="win ${cls}"><h2>${title}</h2>${body}</section>`;

function stockChips(lots: StockLot[], freshLife: number): string {
  if (lots.length === 0) return '<span class="muted">空</span>';
  return lots.map(l => {
    const warn = PERISHABLE.includes(l.goodsId) && l.ageMonths >= freshLife - 1;
    return `<span class="chip ${warn ? 'warn' : ''}" title="${GOODS_LABEL[l.goodsId]}${warn ? '（今月中に売らないと廃棄）' : ''}">${GOODS_EMOJI[l.goodsId]}${l.qty}</span>`;
  }).join('');
}

// ── ヘッダー ──
export function headerBar(app: App): string {
  const run = app.run;
  const info = run ? `
    <span class="hb-item" title="現金">💰 <b id="hb-cash">${g(run.cash)}</b></span>
    <span class="hb-item" title="いまの月">🗓 ${run.month < RUN_MONTHS ? monthLabel(run.month) : '年度末'}</span>
    <span class="hb-item" title="メェーズ">⚾ ${esc(run.ballpark.headerLabel)}</span>
    ${run.finance && run.finance.loan > 0 ? `<span class="hb-item" title="借入残高">🏦 ${g(run.finance.loan)}</span>` : ''}
    ${run.tools && run.tools.length ? `<span class="hb-item tools" title="${run.tools.map(t => TOOLS[t].name).join('・')}">${run.tools.map(t => TOOLS[t].emoji).join('')}</span>` : ''}` : '';
  return `<header class="hb">
    <button type="button" class="hb-logo" data-action="title" title="タイトルへ">メェコノミー</button>
    <div class="hb-info">${info}</div>
    <div class="hb-tools">
      <button type="button" data-action="mute" title="効果音">${app.muted ? '🔇' : '🔊'}</button>
      <button type="button" data-action="layout" title="表示を切り替える">${app.layout === 'pc' ? '📱 スマホ表示' : '🖥 PC表示'}</button>
    </div>
  </header>`;
}

// ── 今月のできごと＋オファー ──
export function eventPanel(app: App): string {
  const run = app.run!, plan = app.plan!;
  const ev = EVENT_INFO[run.activeEvent.eventId];
  let offer = '';
  if (run.offer) {
    const def = OFFERS[run.offer];
    offer = `<div class="offer">
      <div class="offer-who">${def.emoji} ${esc(def.who)}から</div>
      <div class="offer-title">${esc(def.title)}</div>
      <p>${esc(def.text)}</p>
      <div class="offer-choices">${def.choices.map((c, i) => {
        const selected = plan.offerChoice === i || (plan.offerChoice === undefined && i === def.choices.length - 1);
        const poor = !!c.cost && run.cash < c.cost;
        return `<button type="button" data-action="offer" data-idx="${i}" class="${selected ? 'on' : ''}" ${poor ? 'disabled' : ''}>
          <b>${esc(c.label)}</b><small>${esc(c.detail)}${poor ? '（現金不足）' : ''}</small></button>`;
      }).join('')}</div>
    </div>`;
  }
  const mods = (run.mods ?? []).filter(m => m.fromMonth <= run.month && run.month <= m.untilMonth);
  return panel(`${monthLabel(run.month)}のできごと`, `
    <div class="event"><span class="event-emoji">${ev.emoji}</span><div><b>${ev.name}</b><small>${ev.desc}</small></div></div>
    ${mods.length ? `<div class="mods">${mods.map(m => `<span class="chip">${esc(m.label)}</span>`).join('')}</div>` : ''}
    ${offer}`, 'win-event');
}

// ── 牧場（クリックで毛刈り） ──
export function pastureCounters(run: RunState, plan: Plan): { shear: string; wool: string; gold: string; ship: string } {
  const E = effective(run);
  const n = plan.shearIds.length;
  const bags = woolBagsFor(n, E.woolYield) + (plan.shearIds.includes('star') ? STAR_EXTRA_WOOL : 0);
  let gold = 0;
  for (let k = 0; k < n; k++) if (isGoldenFleece(run, k, E.goldChance)) gold++;
  return {
    shear: `${n}/${Math.min(E.shearCap, run.flock.ready)}`,
    wool: `${bags}袋`,
    gold: `${gold}個`,
    ship: `${plan.shipIds.length}頭`,
  };
}

function sheepButton(run: RunState, plan: Plan, sh: SheepView): string {
  const sheared = plan.shearIds.includes(sh.id);
  const ship = plan.shipIds.includes(sh.id);
  const look = sh.bucket === 'lambs' ? 'lamb' : sh.bucket === 'ready' && !sheared ? 'fluffy' : 'shorn';
  const badge = sh.bucket === 'cd1' ? '<span class="badge cd">毛 あと1ヶ月</span>'
    : sh.bucket === 'cd2' ? '<span class="badge cd">毛 あと2ヶ月</span>'
    : sh.bucket === 'lambs' ? '<span class="badge cd">子羊</span>'
    : sheared ? '<span class="badge done">刈った！</span>' : '';
  const star = sh.star && run.star ? `<span class="star-tag">🎀${esc(run.star.name)}</span>` : '';
  const cls = ['sheep', `b-${sh.bucket}`, sheared ? 'sheared' : '', ship ? 'ship' : '', sh.star ? 'is-star' : ''].join(' ');
  const label = `${sh.star && run.star ? run.star.name : '羊'}（${sh.bucket === 'ready' ? (sheared ? '刈った' : '毛刈りOK') : sh.bucket === 'lambs' ? '子羊' : '毛が伸び中'}${ship ? '・出荷予定' : ''}）`;
  return `<button type="button" class="${cls}" data-action="sheep" data-id="${sh.id}" aria-label="${esc(label)}">
    ${sheepSvg(look)}${badge}${star}${ship ? '<span class="ship-tag">🔪出荷</span>' : ''}</button>`;
}

export function pastureGrid(app: App): string {
  const run = app.run!, plan = app.plan!;
  return sheepList(run).map(sh => sheepButton(run, plan, sh)).join('');
}

export function pasturePanel(app: App): string {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  const c = pastureCounters(run, plan);
  const total = run.flock.ready + run.flock.cd1 + run.flock.cd2 + run.flock.lambs;
  const star = run.star;
  const starLine = star ? star.alive
    ? `<p class="star-line">🎀 看板羊<b>${esc(star.name)}</b>：毛刈り${star.shearCount}回${run.month <= CONTEST_MONTH ? `（10月末の品評会は3回でグランプリ）` : star.contest ? `・品評会${star.contest === 'grandPrix' ? 'グランプリ🏆' : star.contest === 'prize' ? '入賞🎀' : '参加'}` : ''}</p>`
    : `<p class="star-line muted">🎀 ${esc(star.name)}はもういない……</p>` : '';
  return panel('🐑 牧場', `
    <div class="pasture-top">
      ${seg('mode', app.shearMode, [['shear', '✂️ 毛を刈る'], ['ship', '🔪 肉に出荷']])}
      <div class="counters">
        <span>✂️ 毛刈り班 <b id="c-shear">${c.shear}</b></span>
        <span>🧶 羊毛 <b id="c-wool">${c.wool}</b></span>
        <span>✨ 金の毛玉 <b id="c-gold">${c.gold}</b></span>
        <span>🔪 出荷 <b id="c-ship">${c.ship}</b></span>
      </div>
    </div>
    <div class="pasture ${app.shearMode === 'ship' ? 'mode-ship' : ''}" id="pasture">${pastureGrid(app)}</div>
    <div class="pasture-actions">
      <button type="button" data-action="shearAll">✂️ まとめて刈る</button>
      <button type="button" data-action="resetFarm">↩ やり直す</button>
      <span class="lambs">🐏 子羊を買う ${stepper('lambs', plan.lambs, { min: plan.lambs <= 0, max: total + plan.lambs >= E.flockCap, unit: '頭' })}
        <small>${g(E.lambPrice)}/頭</small></span>
    </div>
    <p class="muted small">羊 ${total}/${E.flockCap}頭・エサ代 ${g(E.feedUnit)}/頭・刈り賃 ${g(E.shearFee)}/頭${app.layout === 'pc' ? '　<kbd>S</kbd>で次の羊を刈る' : ''}</p>
    ${starLine}`, 'win-pasture');
}

// ── パイプライン（トラック配車と在庫） ──
const WOOL_ROW: [CompanyId, RouteId | null][] = [['farm', 'farm-wool'], ['wool', 'wool-apparel'], ['apparel', 'apparel-sales'], ['sales', null]];
const MEAT_ROW: [CompanyId, RouteId | null][] = [['farm', 'farm-meat'], ['meat', 'meat-delica'], ['delica', 'delica-sales'], ['sales', null]];
const ROUTE_LABEL: Record<RouteId, string> = {
  'farm-wool': 'ファーム→ウール', 'wool-apparel': 'ウール→アパレル', 'apparel-sales': 'アパレル→売り場',
  'farm-meat': 'ファーム→ミート', 'meat-delica': 'ミート→デリカ', 'delica-sales': 'デリカ→売り場', 'meat-sales': 'ミート→売り場（直送）',
};

function companyNode(run: RunState, cid: CompanyId, line: 'wool' | 'meat'): string {
  const E = effective(run);
  let lots = run.companies[cid].stock;
  if (cid === 'farm') lots = lots.filter(l => (line === 'wool' ? l.goodsId === 'wool' : l.goodsId === 'sheep'));
  if (cid === 'sales') lots = lots.filter(l => (line === 'wool') === ['yarn', 'muffler', 'sweater', 'blanket', 'coat'].includes(l.goodsId));
  const cap = cid === 'farm' || cid === 'sales' ? '' : `<small>能力${E.caps[cid]}</small>`;
  return `<div class="node"><b>${COMPANY_EMOJI[cid]} ${COMPANY_LABEL[cid]}</b>${cap}<div>${stockChips(lots, E.freshLife)}</div></div>`;
}

function routeCell(app: App, r: RouteId): string {
  const plan = app.plan!, run = app.run!;
  const E = effective(run);
  const n = plan.trucks[r] ?? 0;
  const full = trucksUsed(plan) >= E.trucks;
  return `<div class="route ${n > 0 ? 'on' : ''}"><span class="truck">🚚</span>${stepper(`truck:${r}`, n, { min: n <= 0, max: full, unit: '台' })}<small>${n * E.truckLoad}箱まで</small></div>`;
}

export function pipelinePanel(app: App, variant: 'diagram' | 'list'): string {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  const used = trucksUsed(plan);
  const presets = seg('preset', '', [['meat', '🥩 肉ラインに全振り'], ['wool', '🧶 ウールに全振り'], ['auto', '🤖 おまかせ']]);
  const head = `<div class="truck-sum">🚚 トラック <b class="${used > E.trucks ? 'bad' : ''}">${used}/${E.trucks}台</b>（1台＝1区間・${E.truckLoad}箱/月）</div>${presets}`;
  if (variant === 'diagram') {
    const row = (items: [CompanyId, RouteId | null][], line: 'wool' | 'meat') =>
      `<div class="pipe-row pipe-${line}">${items.map(([cid, r]) => companyNode(run, cid, line) + (r ? routeCell(app, r) : '')).join('')}</div>`;
    return panel('🏭 パイプライン', `${head}
      ${row(WOOL_ROW, 'wool')}
      ${row(MEAT_ROW, 'meat')}
      <div class="pipe-extra">🥩→🏪 ${ROUTE_LABEL['meat-sales']} ${routeCell(app, 'meat-sales')}</div>`, 'win-pipe');
  }
  const routes: RouteId[] = ['farm-wool', 'wool-apparel', 'apparel-sales', 'farm-meat', 'meat-delica', 'delica-sales', 'meat-sales'];
  const stocks = (['farm', 'wool', 'apparel', 'meat', 'delica', 'sales'] as CompanyId[])
    .map(cid => `<div class="stock-row"><b>${COMPANY_EMOJI[cid]} ${COMPANY_LABEL[cid]}</b>${stockChips(run.companies[cid].stock, E.freshLife)}</div>`).join('');
  return panel('🚚 トラック配車', `${head}
    <ul class="route-list">${routes.map(r => `<li><span>${ROUTE_LABEL[r]}</span>${routeCell(app, r)}</li>`).join('')}</ul>
    <details class="stocks"><summary>各社の在庫を見る</summary>${stocks}</details>`, 'win-pipe');
}

// ── 生産 ──
function recipeRows(app: App, line: 'meat' | 'app'): string {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  const ids = (line === 'meat' ? MEAT_RECIPES : APPAREL_RECIPES) as RecipeId[];
  const book = (line === 'meat' ? plan.meatRecipes : plan.apparelRecipes) as Partial<Record<RecipeId, number>>;
  const cap = line === 'meat' ? E.caps.delica : E.caps.apparel;
  const sum = ids.reduce((t, r) => t + (book[r] ?? 0), 0);
  return ids.map(r => {
    const unlocked = E.recipes.includes(r);
    const def = RECIPES[r];
    const n = book[r] ?? 0;
    if (!unlocked) return `<li class="locked"><span>${GOODS_EMOJI[r]} ${GOODS_LABEL[r]}</span><small>🔒 道具で解放</small></li>`;
    return `<li><span>${GOODS_EMOJI[r]} ${GOODS_LABEL[r]}<small>${GOODS_EMOJI[def.inputGoods]}×${def.inputQty}・${g(sellPrice(run, r, plan.stance, E))}</small></span>
      <span class="demand" title="今月の見込み客（価格で変わる）">客≈${expectedDemand(run, r, plan.stance, E).toFixed(1)}</span>
      ${stepper(`${line}:${r}`, n, { min: n <= 0, max: sum >= cap })}</li>`;
  }).join('');
}

export function productionPanel(app: App): string {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  return panel('🍳 つくる', `
    <h3>🍖 デリカ（能力${E.caps.delica}）</h3>
    <ul class="recipes">${recipeRows(app, 'meat')}</ul>
    <div class="row-set"><span>ラム肉の直送</span>${seg('meatDirect', plan.meatDirect, [[0, '0%'], [0.3, '30%'], [0.6, '60%'], [1, '全部']])}</div>
    <h3>👕 アパレル（能力${E.caps.apparel}）</h3>
    <ul class="recipes">${recipeRows(app, 'app')}</ul>
    <div class="row-set"><span>糸の直売り</span>${seg('yarnDirect', plan.yarnDirect, [[0, '0%'], [0.1, '10%'], [0.3, '30%'], [0.6, '60%']])}</div>
    <p class="muted small">と畜${E.caps.meat}頭・紡績${E.caps.wool}袋までは自動で回します。材料が足りない分は作られません。</p>`, 'win-make');
}

// ── 売り方 ──
export function pricePanel(app: App): string {
  const run = app.run!, plan = app.plan!;
  const E = effective(run);
  const goods: GoodsId[] = ['lambMeat', ...E.recipes.filter(r => RECIPES[r].line === 'meatLine'), 'yarn', ...E.recipes.filter(r => RECIPES[r].line === 'apparelLine')];
  const rows = goods.map(gid => {
    const d = expectedDemand(run, gid, plan.stance, E);
    const have = run.companies.sales.stock.find(l => l.goodsId === gid)?.qty ?? 0;
    return `<tr><td>${GOODS_EMOJI[gid]} ${GOODS_LABEL[gid]}</td><td>${d.toFixed(1)}</td><td>${have || '-'}</td><td>${g(sellPrice(run, gid, plan.stance, E))}</td></tr>`;
  }).join('');
  return panel('🏷️ 売り方', `
    ${seg('stance', plan.stance, [['aggressive', '💎 強気'], ['standard', '🙂 標準'], ['discount', '🎈 弱気']])}
    <p class="small">${plan.stance === 'aggressive' ? '単価+15%・客×0.7。品薄のときに強い。' : plan.stance === 'discount' ? '単価−10%・客×1.3。作りすぎ・腐りそうなときに。' : '定価で売る。'}</p>
    <table class="demand-table"><thead><tr><th>商品</th><th>見込み客</th><th>売り場在庫</th><th>単価</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small">見込み客を超えた分は売れ残ります。服は倉庫代40G/個・月、肉は2ヶ月で廃棄。</p>`, 'win-price');
}

// ── お金とメェーズ ──
export function moneyPanel(app: App): string {
  const run = app.run!, plan = app.plan!;
  const f = run.finance!;
  const E = effective(run);
  const feed = E.feedUnit * (run.flock.ready + run.flock.cd1 + run.flock.cd2 + run.flock.lambs + plan.lambs);
  const sponsor = run.month <= 5 ? `
    <h3>⚾ メェーズ スポンサー広告</h3>
    ${seg('sponsor', plan.sponsor, [[0, 'なし'], [1, `小 ${g(SPONSOR_COST[1])}`], [2, `大 ${g(SPONSOR_COST[2])}`]])}
    <p class="small">今月の勝率が上がり、応援ポイントがたまります。優勝確率 いま <b>${Math.round(championRate(run.ballpark, E.teamPowerAdd) * 100)}%</b>（応援${run.ballpark.sponsorPoints ?? 0}pt）。優勝すると11月に大セール。</p>`
    : `<p class="small">⚾ ${esc(run.ballpark.headerLabel)}　${run.ballpark.leagueChampion ? '優勝おめでとう！' : 'シーズンオフ'}</p>`;
  return panel('💴 お金', `
    <dl class="kv">
      <div><dt>現金</dt><dd>${g(run.cash)}</dd></div>
      <div><dt>借入残高</dt><dd>${g(f.loan)}</dd></div>
      <div><dt>金利（月）</dt><dd>${Math.round(f.rate * 100)}%</dd></div>
      <div><dt>借入枠</dt><dd>${g(f.limit)}</dd></div>
      <div><dt>格付け</dt><dd>${f.rating ?? '9月末に審査'}</dd></div>
      <div><dt>毎月の固定費</dt><dd>${g(FIXED_COST_MONTHLY)}＋エサ${g(feed)}</dd></div>
    </dl>
    <div class="loan">
      <button type="button" data-action="borrow" data-d="-1">返す −5,000</button>
      <b class="${plan.borrow > 0 ? 'good' : plan.borrow < 0 ? 'bad' : ''}">${plan.borrow === 0 ? '借り入れなし' : plan.borrow > 0 ? `${g(plan.borrow)} 借りる` : `${g(-plan.borrow)} 返す`}</b>
      <button type="button" data-action="borrow" data-d="1">借りる +5,000</button>
    </div>
    <p class="muted small">月末に現金が0を割ると倒産。借りたお金は利息がかかり、9月末の審査で条件が変わります。</p>
    ${sponsor}`, 'win-money');
}

export function contractsPanel(app: App): string {
  const run = app.run!;
  const cs = (run.contracts ?? []).filter(c => c.status === 'active');
  if (cs.length === 0) return '';
  return panel('📦 納品契約', `<ul class="contracts">${cs.map(c => `<li>
    <b>${esc(c.label)}</b><span>${c.delivered}/${c.qty}・${monthLabel(c.deadlineMonth)}末まで</span>
    <div class="bar"><i style="width:${Math.round(c.delivered / c.qty * 100)}%"></i></div>
    <small>${g(c.unitPrice)}/個・未達は違約金${g(c.penalty)}。売り場に届いた分から優先して納めます。</small></li>`).join('')}</ul>`, 'win-contract');
}

export function texelBox(text: string): string {
  return `<div class="texel"><span class="texel-face" aria-hidden="true">🐑</span><p><b>テクセル</b>${esc(text)}</p></div>`;
}

export function closeBar(app: App): string {
  const run = app.run!;
  return `<div class="closebar">
    <button type="button" class="btn-sub" data-action="auto">🤖 おまかせ</button>
    <button type="button" class="btn-main" data-action="close" ${app.flowing ? 'disabled' : ''}>${monthLabel(run.month)}を締める ▶</button>
    ${app.layout === 'pc' ? '<small class="muted">Enterでも締められます</small>' : ''}
  </div>`;
}

// ── モーダル ──
export function toolDraftModal(app: App): string {
  const run = app.run!;
  if (!run.toolDraft?.length) return '';
  return `<div class="modal"><div class="win modal-body">
    <h2>🎁 行商の羊が来た！ 道具をひとつ選べます</h2>
    <p class="small">この年度のあいだずっと効きます。</p>
    <div class="cards">${run.toolDraft.map(t => `<button type="button" class="card" data-action="tool" data-id="${t}">
      <span class="card-emoji">${TOOLS[t].emoji}</span><b>${TOOLS[t].name}</b><small>${TOOLS[t].desc}</small></button>`).join('')}</div>
    <button type="button" class="btn-sub" data-action="tool" data-id="">いらない</button>
  </div></div>`;
}

export function puzzleModal(app: App): string {
  const run = app.run!, pz = app.puzzle;
  const p = run.puzzle;
  if (!pz || !p) return '';
  const seller = COMPANY_LABEL[p.sellerCompanyId], buyer = COMPANY_LABEL[p.buyerCompanyId];
  const table = (who: string, rows: typeof p.sellerRows) => `<div class="ledger"><h3>${who}の帳簿</h3><table>
    <thead><tr><th>No</th><th>品</th><th>数</th><th>単価</th><th>金額</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="${pz.pickedRow === r.rowId ? 'picked' : ''}" data-action="${pz.stage === 'find' ? 'pickRow' : ''}" data-id="${r.rowId}">
      <td>${r.rowId}</td><td>${GOODS_EMOJI[r.goodsId]}</td><td>${r.qty}</td><td>${r.unitPrice.toLocaleString()}</td><td>${r.amount.toLocaleString()}</td></tr>`).join('')}
    </tbody></table></div>`;
  let body = '';
  if (pz.stage === 'find') {
    body = `<p>${seller}社が「売った」記録と、${buyer}社が「買った」記録。本当は対になるはず。<b>合わない行</b>をタップ！</p>
      <div class="timer">⏱ <b id="pz-timer">${p.timeLimitSec}</b>秒</div>
      <div class="ledgers">${table(`${seller}（売った側）`, p.sellerRows)}${table(`${buyer}（買った側）`, p.buyerRows)}</div>`;
  } else if (pz.stage === 'cause') {
    body = `<p>行 <b>${pz.pickedRow}</b> を選びました。<b>なぜズレた？</b>当てるとボーナス。</p>
      <div class="cards">${(Object.keys(GAP_CAUSES) as (keyof typeof GAP_CAUSES)[]).map(k =>
        `<button type="button" class="card" data-action="cause" data-id="${k}"><b>${GAP_CAUSES[k].label}</b><small>${GAP_CAUSES[k].hint}</small></button>`).join('')}</div>
      <div class="ledgers">${table(`${seller}（売った側）`, p.sellerRows)}${table(`${buyer}（買った側）`, p.buyerRows)}</div>`;
  } else {
    const o = pz.outcome!;
    body = `<div class="pz-result ${o.rowCorrect ? 'good' : 'bad'}">
      <h3>${o.rowCorrect ? (o.causeCorrect ? '🎯 完璧！' : '⭕ 行は正解！') : '❌ ざんねん'}</h3>
      <p>正解は <b>${p.answerRowId}</b>（${GAP_CAUSES[p.gapType].label}）。</p>
      <p class="story">🕵️ 真相：${esc(o.story)}</p>
      ${o.reward > 0 ? `<p>報奨 <b>${g(o.reward)}</b>${o.fast ? '（スピード賞込み）' : ''}${o.streak >= 2 ? `・${o.streak}連続正解！` : ''}</p>` : '<p>来月、経理部が直しておきます。</p>'}
    </div>
    <button type="button" class="btn-main" data-action="pzClose">OK</button>`;
  }
  return `<div class="modal"><div class="win modal-body wide"><h2>📒 帳簿ズレ探し</h2>${body}</div></div>`;
}

// ── 画面：タイトル／準備 ──
export function titleScreen(app: App): string {
  return `<div class="title-screen">
    <div class="title-sheep">${sheepSvg('fluffy')}</div>
    <h1>メェコノミー</h1>
    <p class="subtitle">刈るか、肉にするか。羊がマフラーとジンギスカンとコインに変わる1年。</p>
    <div class="title-buttons">
      <button type="button" class="btn-main" data-action="newGame">はじめから</button>
      ${hasSave() ? '<button type="button" class="btn-sub" data-action="continue">つづきから</button>' : ''}
      <button type="button" class="btn-sub" data-action="layout">${app.layout === 'pc' ? '📱 スマホ表示にする' : '🖥 PC表示にする'}</button>
    </div>
    <p class="muted small">本作はフィクションです。実在の団体・製品とは関係ありません。</p>
  </div>`;
}

export function setupScreen(app: App): string {
  return `<div class="setup">
    ${panel('🐑 今年の羊を選ぼう', `<div class="cards breeds">${app.breedChoices.map(b => {
      const d = BREEDS[b];
      return `<button type="button" class="card ${app.setupBreed === b ? 'on' : ''}" data-action="breed" data-id="${b}">
        <span class="card-emoji">${d.emoji}</span><b>${d.name}</b><small>${d.blurb}</small>
        <ul>${d.perks.map(p => `<li>${p}</li>`).join('')}</ul></button>`;
    }).join('')}</div>`)}
    ${panel('🎀 看板羊に名前をつけよう', `
      <label class="name-field">名前 <input id="star-name" maxlength="8" value="${esc(app.starName)}" autocomplete="off"></label>
      <p class="small">看板羊は1頭だけの特別な羊。刈ると上質な毛が1袋多く取れます。10月末の品評会までに3回刈ればグランプリ。……肉にすることもできます。</p>`)}
    <div class="setup-go">
      <span class="muted small">シード ${app.seed}</span>
      <button type="button" class="btn-main" data-action="start" ${app.setupBreed ? '' : 'disabled'}>4月からはじめる ▶</button>
    </div>
  </div>`;
}

// ── 画面：月末リザルト ──
export function resultPanels(app: App): { summary: string; companies: string; detail: string; news: string } {
  const run = app.run!, r = app.lastResult!;
  const maxAbs = Math.max(1, Math.abs(r.simpleSum), Math.abs(r.consolidatedProfit), Math.abs(r.eliminations));
  const bar = (v: number, cls: string) => `<div class="hbar ${cls}"><i style="width:${Math.max(3, Math.round(Math.abs(v) / maxAbs * 100))}%"></i></div>`;
  const summary = panel(`📊 ${monthLabel(r.month)}のけっさん`, `
    <div class="big ${r.consolidatedProfit >= 0 ? 'good' : 'bad'}">れんけつ利益 <b>${g(r.consolidatedProfit)}</b></div>
    <div class="compare">
      <div><span>たんじゅん合計（7社の利益を足しただけ）</span><b>${g(r.simpleSum)}</b>${bar(r.simpleSum, 'plain')}</div>
      <div><span>仲間うちの売り買いで消える分</span><b>${g(-r.eliminations)}</b>${bar(r.eliminations, 'elim')}</div>
      <div><span>★ グループれんけつ（外から見た本当のもうけ）</span><b>${g(r.consolidatedProfit)}</b>${bar(r.consolidatedProfit, 'cons')}</div>
    </div>
    <dl class="kv">
      <div><dt>現金</dt><dd>${g(r.cashEnd)}</dd></div>
      <div><dt>売れた</dt><dd>${r.soldBoxes}個</dd></div>
      <div><dt>売れ残り</dt><dd>${r.unsoldBoxes ?? 0}個</dd></div>
      <div><dt>廃棄</dt><dd>${r.disposedBoxes}個</dd></div>
      <div><dt>倉庫代</dt><dd>${g(r.storageFee ?? 0)}</dd></div>
      <div><dt>利息</dt><dd>${g(r.interest ?? 0)}</dd></div>
      <div><dt>金の毛玉</dt><dd>${r.goldenFleece ?? 0}個</dd></div>
      <div><dt>羊</dt><dd>${r.sheepCount}頭</dd></div>
    </dl>`, 'win-summary');
  const companies = panel('🏢 各社のミニ損益', `<table class="pl"><thead><tr><th>会社</th><th>売上</th><th>費用</th><th>利益</th></tr></thead><tbody>
    ${r.companyPLs.filter(p => p.revenue || p.cost).map(p => `<tr><td>${COMPANY_EMOJI[p.companyId]} ${COMPANY_LABEL[p.companyId]}</td>
      <td>${g(p.revenue)}</td><td>${g(p.cost)}</td><td class="${p.profit >= 0 ? 'good' : 'bad'}">${g(p.profit)}</td></tr>`).join('')}
    </tbody></table>
    <p class="muted small">各社の売上には、仲間の会社への売上も入っています。だから足すと大きく見えます。</p>`, 'win-pl');
  const notes = r.notes ?? [];
  const detail = panel('📰 今月のできごと', `
    <p>${EVENT_INFO[r.eventId].emoji} ${EVENT_INFO[r.eventId].name}</p>
    ${notes.length ? `<ul class="notes">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${r.ballparkNews ? `<p class="news">${esc(r.ballparkNews)}</p>` : ''}
    ${texelBox(resultComment(run, r))}`, 'win-news');
  const news = panel('⚾ メェーズ通信', `<ul class="notes">${run.ballpark.newsLog.slice(-5).reverse().map(n => `<li>${esc(n)}</li>`).join('')}</ul>`, 'win-ball');
  return { summary, companies, detail, news };
}

export function resultActions(app: App): string {
  const run = app.run!;
  const end = run.bankrupt || run.month >= RUN_MONTHS;
  return `<div class="closebar"><button type="button" class="btn-main" data-action="next">${end ? '年度けっさんへ ▶' : `${monthLabel(run.month)}へ ▶`}</button></div>`;
}

// ── 画面：年度けっさん ──
export function yearEndScreen(app: App): string {
  const run = app.run!, f = app.final!;
  const hist = run.history;
  const max = Math.max(1, ...hist.map(h => Math.abs(h.consolidatedProfit)));
  const next = RANK_THRESHOLDS.slice().reverse().find(([th]) => th > f.score);
  return `<div class="year-end">
    ${panel('🏁 年度けっさん', `
      <div class="rank rank-${f.rank}">${f.rank === 'FAIL' ? '倒産' : f.rank}</div>
      ${f.failReason ? `<p class="bad">${esc(f.failReason)}</p>` : ''}
      <div class="big">スコア <b>${f.score.toLocaleString()}</b></div>
      <p>れんけつ利益の合計 ${g(f.consolidatedProfitTotal)}${next ? `　次のランク${next[1]}まで あと${(next[0] - f.score).toLocaleString()}` : ''}</p>
      <ul class="bonuses">${f.bonuses.map(b => `<li>🎖 ${esc(b.label)} <b>+${b.amount.toLocaleString()}</b></li>`).join('') || '<li class="muted">ボーナスなし</li>'}</ul>
      ${texelBox(f.rank === 'FAIL' ? '大丈夫。帳簿は消えても、のれんは残ります。もう1年やりましょ。' : f.rank === 'S' || f.rank === 'SS' ? '……歴代の社長を見てきましたが、あなたは本物です。' : 'おつかれさまでした。来年はもっと羊を幸せにしましょう。')}`)}
    ${panel('📈 12ヶ月のれんけつ利益', `<div class="months">${hist.map(h => `<div class="mcol" title="${monthLabel(h.month)} ${g(h.consolidatedProfit)}">
      <i class="${h.consolidatedProfit >= 0 ? 'pos' : 'neg'}" style="height:${Math.max(4, Math.round(Math.abs(h.consolidatedProfit) / max * 100))}%"></i><span>${monthLabel(h.month).replace('月', '')}</span></div>`).join('')}</div>
      <p class="small">品種 ${run.breed ? BREEDS[run.breed].name : '-'}・道具 ${(run.tools ?? []).map(t => TOOLS[t].emoji + TOOLS[t].name).join('、') || 'なし'}${run.star ? `・看板羊 ${esc(run.star.name)}${run.star.alive ? '（元気）' : '（出荷）'}` : ''}</p>`)}
    <div class="closebar">
      <button type="button" class="btn-sub" data-action="retrySame">同じ年をもう一度</button>
      <button type="button" class="btn-main" data-action="newGame">新しい年度へ ▶</button>
    </div>
  </div>`;
}

export function lastMonthMini(run: RunState, r?: MonthlyResult): string {
  if (!r) return panel('📜 報告', '<p class="muted">まだ報告はありません。月を締めるとここに出ます。</p>');
  return panel(`📜 ${monthLabel(r.month)}の報告`, `<p>れんけつ利益 <b class="${r.consolidatedProfit >= 0 ? 'good' : 'bad'}">${g(r.consolidatedProfit)}</b>・売れた${r.soldBoxes}個・売れ残り${r.unsoldBoxes ?? 0}個</p>
    <ul class="notes">${run.ballpark.newsLog.slice(-4).reverse().map(n => `<li>${esc(n)}</li>`).join('')}</ul>`);
}

export { commandHint };
