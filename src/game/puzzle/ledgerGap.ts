/** 帳簿ズレボーナス — 当月の内部取引からパズルを生成。
 *  保証：正解行以外、売り手帳簿と買い手帳簿は完全一致。 */
import type { GapType, LedgerGapPuzzle, LedgerRow, RouteId, GoodsId, CompanyId, RunState } from '../types.js';
import {
  PUZZLE_TIME_LIMIT, PUZZLE_REWARD, PUZZLE_CAUSE_REWARD, PUZZLE_SPEED_BONUS, PUZZLE_SPEED_SEC,
} from '../constants.js';
import type { Rng } from '../rng.js';
import { makeEntry } from '../accounting/journal.js';
import { effective } from '../effects.js';
import { COMPANY_LABEL } from '../content.js';

const ROUTE_ENDS: Record<string, [CompanyId, CompanyId]> = {
  'farm-meat': ['farm','meat'], 'farm-wool': ['farm','wool'],
  'meat-delica': ['meat','delica'], 'meat-sales': ['meat','sales'],
  'delica-sales': ['delica','sales'], 'wool-apparel': ['wool','apparel'],
  'apparel-sales': ['apparel','sales'],
};

interface TransferRec { route: RouteId; goodsId: GoodsId; qty: number; unitPrice: number }

const GAP_TYPES: GapType[] = ['qty', 'price', 'duplicate', 'missing'];

export function generatePuzzle(
  transfers: TransferRec[], rng: Rng, seq: number, timeLimitSec = PUZZLE_TIME_LIMIT,
): LedgerGapPuzzle {
  // 取引の多いルートを選ぶ
  const byRoute = new Map<RouteId, TransferRec[]>();
  for (const t of transfers) {
    if (!byRoute.has(t.route)) byRoute.set(t.route, []);
    byRoute.get(t.route)!.push(t);
  }
  const route = [...byRoute.keys()][Math.floor(rng.next() * byRoute.size)];
  const recs = byRoute.get(route)!;
  const [seller, buyer] = ROUTE_ENDS[route];

  // 5〜8行になるよう取引を分割して行を作る
  const rows: LedgerRow[] = [];
  let rid = 0;
  for (const r of recs) {
    let rest = r.qty;
    while (rest > 0 && rows.length < 8) {
      const q = Math.max(1, Math.min(rest, Math.ceil(r.qty / 2), 1 + Math.floor(rng.next() * 6)));
      rows.push({ rowId: `R${++rid}`, goodsId: r.goodsId, qty: q, unitPrice: r.unitPrice, amount: q * r.unitPrice });
      rest -= q;
    }
  }
  while (rows.length < 5 && recs.length > 0) {
    const r = recs[Math.floor(rng.next() * recs.length)];
    const q = 1 + Math.floor(rng.next() * 4);
    rows.push({ rowId: `R${++rid}`, goodsId: r.goodsId, qty: q, unitPrice: r.unitPrice, amount: q * r.unitPrice });
  }

  const sellerRows = rows.map(r => ({ ...r }));
  const buyerRows = rows.map(r => ({ ...r }));
  const gapType = GAP_TYPES[Math.floor(rng.next() * GAP_TYPES.length)];
  const target = buyerRows[Math.floor(rng.next() * buyerRows.length)];
  let answerRowId = target.rowId;

  switch (gapType) {
    case 'qty': {
      const delta = 1 + Math.floor(rng.next() * 3);
      target.qty += rng.next() < 0.5 ? delta : -Math.min(delta, target.qty - 1);
      target.amount = target.qty * target.unitPrice;
      break;
    }
    case 'price': {
      // ケタ違い or 端数違い
      target.unitPrice = rng.next() < 0.4 ? target.unitPrice * 10 : target.unitPrice + 100;
      target.amount = target.qty * target.unitPrice;
      break;
    }
    case 'duplicate': {
      const dup = { ...target, rowId: `R${++rid}` };
      buyerRows.push(dup);
      answerRowId = dup.rowId;
      break;
    }
    case 'missing': {
      // 買い手側から1行消す。正解は売り手側の対応行
      buyerRows.splice(buyerRows.indexOf(target), 1);
      answerRowId = target.rowId;
      break;
    }
  }

  return {
    id: `GAP${seq + 1}`,
    sellerCompanyId: seller,
    buyerCompanyId: buyer,
    sellerRows,
    buyerRows,
    gapType,
    answerRowId,
    timeLimitSec,
  };
}

/** 回答判定 */
export function judgePuzzle(p: LedgerGapPuzzle, rowId: string): boolean {
  return rowId === p.answerRowId;
}

// ── v0.6：2段階目「なぜズレた？」と物語 ──

export const GAP_CAUSES: Record<GapType, { label: string; hint: string }> = {
  qty:       { label: '数え間違い', hint: '数量だけが違う' },
  price:     { label: '値段の打ち間違い', hint: '単価が違う' },
  duplicate: { label: '二重入力', hint: '同じ行が2回ある' },
  missing:   { label: '記録し忘れ', hint: '片方にしか無い' },
};

const STAFF = ['ヒツジ田さん', 'メリノ課長', 'ウール山くん', 'ラム川さん', 'モコ野主任'];

/** 真相の一文（誰が・なぜ）。答え合わせで表示する */
export function puzzleStory(p: LedgerGapPuzzle): string {
  const who = `${COMPANY_LABEL[p.buyerCompanyId]}社の${STAFF[(p.id.length + p.answerRowId.length + p.gapType.length) % STAFF.length]}`;
  switch (p.gapType) {
    case 'qty': return `${who}が、荷受けのとき箱を数え間違えていました。`;
    case 'price': return `${who}が、請求書を見ながら単価を打ち間違えていました。`;
    case 'duplicate': return `${who}が、通信が切れたと思って同じ伝票をもう一度入力していました。`;
    case 'missing': return `${who}が、受け取った荷物を記録し忘れていました。`;
  }
}

export interface PuzzleOutcome {
  rowCorrect: boolean;
  causeCorrect: boolean;
  fast: boolean;
  streak: number;
  reward: number;
  story: string;
}

/** 回答を確定して報奨を現金に入れる。s.month はすでに翌月を指しているので、仕訳は前月に計上する */
export function resolvePuzzle(
  s: RunState, rowId: string | null, cause: GapType | null, elapsedSec: number,
): { next: RunState; outcome: PuzzleOutcome } {
  const p = s.puzzle;
  if (!p || p.solved) throw new Error('no open puzzle');
  const next: RunState = structuredClone(s);
  const E = effective(next);
  const rowCorrect = rowId !== null && judgePuzzle(p, rowId);
  const causeCorrect = rowCorrect && cause === p.gapType;
  const fast = rowCorrect && elapsedSec <= PUZZLE_SPEED_SEC;
  const streak = rowCorrect ? (next.gapStreak ?? 0) + 1 : 0;
  let reward = 0;
  if (rowCorrect) {
    reward += PUZZLE_REWARD;
    if (causeCorrect) reward += PUZZLE_CAUSE_REWARD;
    if (fast) reward += PUZZLE_SPEED_BONUS;
    reward = Math.round(reward * E.puzzleRewardMul * (1 + 0.25 * (streak - 1)));
    next.gapsFound++;
  }
  next.gapStreak = streak;
  next.puzzle = { ...p, solved: true };
  if (reward > 0) {
    next.cash += reward;
    next.puzzleRewards = (next.puzzleRewards ?? 0) + reward;
    next.journal.push(makeEntry(Math.max(0, next.month - 1), { type: 'BONUS', docId: p.id }, [
      { account: 'cash', side: 'debit', amount: reward, companyId: 'hq' },
      { account: 'bonusIncome', side: 'credit', amount: reward, companyId: 'hq' },
    ]));
  }
  return { next, outcome: { rowCorrect, causeCorrect, fast, streak, reward, story: puzzleStory(p) } };
}
