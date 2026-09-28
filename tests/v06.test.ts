/** v0.6 追加要素の受け入れテスト */
import { describe, it, expect } from 'vitest';
import { initRun, simulateMonth, draftBreeds } from '../src/game/simulateMonth.js';
import { effective, isGoldenFleece } from '../src/game/effects.js';
import { expectedDemand, sellPrice } from '../src/game/market.js';
import { pickTool, OFFERS } from '../src/game/offers.js';
import { resolvePuzzle, generatePuzzle } from '../src/game/puzzle/ledgerGap.js';
import { balance } from '../src/game/accounting/journal.js';
import { mulberry32 } from '../src/game/rng.js';
import { autoOrders } from '../src/game/auto.js';
import { scoreRun } from '../src/game/scoring.js';
import type { MonthlyOrders, RunState } from '../src/game/types.js';

const orders = (over: Partial<MonthlyOrders> = {}): MonthlyOrders => ({
  lambsToBuy: 0, sheepToShear: 0, sheepToShip: 0, slaughterQty: 0,
  meatDirectRatio: 0, spinQty: 0, yarnDirectRatio: 0,
  meatRecipes: {}, apparelRecipes: {}, priceStance: 'standard',
  truckAssignment: {
    'farm-meat': 0, 'farm-wool': 0, 'meat-delica': 0, 'meat-sales': 0,
    'delica-sales': 0, 'wool-apparel': 0, 'apparel-sales': 0,
  },
  ...over,
});

describe('月初イベントの前倒し抽選', () => {
  it('初月は無風、翌月のイベントは前月末に決まり、その月の結果に反映される', () => {
    let s = initRun(3);
    expect(s.activeEvent.eventId).toBe('none');
    for (let i = 0; i < 6; i++) {
      const planned = s.activeEvent.eventId;
      const { next, result } = simulateMonth(s, orders());
      expect(result.eventId).toBe(planned);
      s = next;
    }
  });
});

describe('クリック毛刈り', () => {
  it('金の毛玉はUIと同じ決定的関数で数えられ、現金に入る', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = initRun(seed, { breed: 'jacob' });
      const expected = [0, 1, 2, 3, 4].filter(k => isGoldenFleece(s, k)).length;
      const { result } = simulateMonth(s, orders({ sheepToShear: 5 }));
      expect(result.goldenFleece).toBe(expected);
    }
  });

  it('メリノは2頭刈ると羊毛3袋、サフォークは1頭で肉3箱', () => {
    const m = simulateMonth(initRun(1, { breed: 'merino' }), orders({ sheepToShear: 2 })).next;
    expect(m.companies.farm.stock.find(l => l.goodsId === 'wool')?.qty).toBe(3);
    const f = simulateMonth(initRun(1, { breed: 'suffolk' }), orders({
      sheepToShip: 1, slaughterQty: 1, truckAssignment: { ...orders().truckAssignment, 'farm-meat': 1 },
    })).next;
    expect(f.companies.meat.stock.find(l => l.goodsId === 'lambMeat')?.qty).toBe(3);
  });

  it('品種3択はシードで決まり重複しない', () => {
    const d = draftBreeds(42);
    expect(d).toEqual(draftBreeds(42));
    expect(new Set(d).size).toBe(3);
  });
});

describe('看板羊', () => {
  it('刈ると毛が1袋多く、2ヶ月後にまた刈れる', () => {
    let s = initRun(5, { starName: 'モコ' });
    let r = simulateMonth(s, orders({ sheepToShear: 1, shearStar: true }));
    expect(r.next.star).toMatchObject({ bucket: 'cd2', shearCount: 1 });
    expect(r.next.companies.farm.stock.find(l => l.goodsId === 'wool')?.qty).toBe(2);
    r = simulateMonth(r.next, orders());
    expect(r.next.star?.bucket).toBe('cd1');
    r = simulateMonth(r.next, orders());
    expect(r.next.star?.bucket).toBe('ready');
  });

  it('指定しない限り出荷されず、指定すると出荷される', () => {
    const s = initRun(5, { starName: 'モコ' });
    s.flock = { ...s.flock, ready: 1 };
    const kept = simulateMonth(s, orders({ sheepToShip: 5 })).next;
    expect(kept.star?.alive).toBe(true);
    expect(kept.flock.ready).toBe(1);
    const gone = simulateMonth(s, orders({ sheepToShip: 1, shipStar: true, shipFrom: { ready: 1, cd1: 0, cd2: 0 } })).next;
    expect(gone.star?.alive).toBe(false);
  });
});

describe('借入と融資審査', () => {
  it('借入は損益に効かず、利息だけが費用になる。現金の連続性も保つ', () => {
    const s = initRun(8);
    const { next, result } = simulateMonth(s, orders({ borrow: 5_000 }));
    expect(next.finance?.loan).toBe(5_000);
    expect(result.interest).toBe(150);
    expect(balance(next.journal, 'interestExpense', { month: 0 })).toBe(150);
    expect(result.cashEnd).toBe(s.cash + result.cashIn - result.cashOut);
    const base = simulateMonth(s, orders()).result;
    expect(base.consolidatedProfit - result.consolidatedProfit).toBe(150);
  });

  it('借入枠を超えて借りられない。返済は現金と残高の範囲', () => {
    const s = initRun(8);
    const a = simulateMonth(s, orders({ borrow: 99_999 })).next;
    expect(a.finance?.loan).toBe(15_000);
    const b = simulateMonth(a, orders({ borrow: -4_000 })).next;
    expect(b.finance?.loan).toBe(11_000);
  });

  it('9月末に格付けが決まる', () => {
    let s = initRun(2);
    for (let i = 0; i < 6; i++) s = simulateMonth(s, autoOrders(s)).next;
    expect(s.finance?.rating).toMatch(/^[SABC]$/);
  });
});

describe('オファーと契約', () => {
  it('エサの先物：2,000G払うと3ヶ月エサ代×0.6', () => {
    const s = initRun(4);
    s.month = 1; s.offer = 'feedFutures';
    const { next } = simulateMonth(s, orders({ offerChoice: 0 }));
    expect(balance(next.journal, 'otherExpense', { month: 1 })).toBe(2_000);
    expect(balance(next.journal, 'feedCost', { month: 1 })).toBe(5 * 120);
    expect(effective(next).feedUnit).toBe(120);
  });

  it('契約は売り場の在庫から固定単価で納品され、未達なら違約金', () => {
    const s = initRun(4);
    s.month = 1; s.offer = 'craftOrder';
    s.companies.sales.stock.push({ goodsId: 'yarn', qty: 4, ageMonths: 0, unitCost: 550, groupCost: 175 });
    let r = simulateMonth(s, orders({ offerChoice: 0 }));
    expect(r.next.contracts?.[0]).toMatchObject({ delivered: 4, status: 'active' });
    expect(r.result.lineRevenue.apparelLine).toBe(4 * 900);
    r = simulateMonth(r.next, orders());
    expect(r.next.contracts?.[0].status).toBe('failed');
    expect(balance(r.next.journal, 'otherExpense', { month: 2 })).toBe(3_000);
  });

  it('すべてのオファーは最後の選択肢で見送れる', () => {
    for (const def of Object.values(OFFERS)) {
      expect(def.choices.at(-1)?.apply).toBeUndefined();
    }
  });
});

describe('需要と価格', () => {
  it('弱気ほど客が多く、強気ほど単価が高い', () => {
    const s = initRun(1);
    const d = (st: 'aggressive'|'standard'|'discount') => expectedDemand(s, 'muffler', st);
    expect(d('discount')).toBeGreaterThan(d('standard'));
    expect(d('standard')).toBeGreaterThan(d('aggressive'));
    expect(sellPrice(s, 'muffler', 'aggressive')).toBeGreaterThan(sellPrice(s, 'muffler', 'discount'));
  });

  it('売れ残った服には倉庫代がかかり、肉にはかからない', () => {
    const s = initRun(1);
    s.companies.sales.stock.push({ goodsId: 'coat', qty: 10, ageMonths: 0, unitCost: 8800, groupCost: 3000 });
    const { result } = simulateMonth(s, orders());
    expect(result.storageFee).toBeGreaterThan(0);
    expect(result.storageFee! % 40).toBe(0);
  });
});

describe('道具', () => {
  it('ドラフト中だけ選べて効果が乗る', () => {
    const s: RunState = { ...initRun(1), toolDraft: ['spareTruck', 'coatPattern', 'flyer'] };
    const t = pickTool(s, 'spareTruck');
    expect(effective(t).trucks).toBe(4);
    expect(t.toolDraft).toBeUndefined();
    expect(pickTool(t, 'flyer').tools).toEqual(['spareTruck']);
  });

  it('7月・10月・1月の頭にドラフトが来る', () => {
    let s = initRun(9);
    const months: number[] = [];
    for (let i = 0; i < 11; i++) {
      s = simulateMonth(s, autoOrders(s)).next;
      if (s.toolDraft) months.push(s.month);
    }
    expect(months).toEqual([3, 6, 9]);
  });
});

describe('ズレ探し2段階', () => {
  const setup = () => {
    const s = initRun(1);
    s.month = 3;
    s.puzzle = generatePuzzle([{ route: 'farm-wool', goodsId: 'wool', qty: 12, unitPrice: 400 }], mulberry32(7), 0);
    return s;
  };
  it('行と原因が当たり、速ければ満額', () => {
    const s = setup();
    const { next, outcome } = resolvePuzzle(s, s.puzzle!.answerRowId, s.puzzle!.gapType, 10);
    expect(outcome.reward).toBe(1_500 + 1_000 + 500);
    expect(next.cash).toBe(s.cash + outcome.reward);
    expect(next.gapsFound).toBe(1);
    expect(outcome.story.length).toBeGreaterThan(5);
  });
  it('外すと報奨ゼロで連続記録が切れる', () => {
    const s = { ...setup(), gapStreak: 3 };
    const { next, outcome } = resolvePuzzle(s, 'NOPE', null, 10);
    expect(outcome.reward).toBe(0);
    expect(next.gapStreak).toBe(0);
  });
});

describe('スコア', () => {
  it('品評会グランプリと借金完済がボーナスになる', () => {
    const s = initRun(1, { starName: 'モコ' });
    s.history = [{ month: 0, companyPLs: [], simpleSum: 0, eliminations: 0, consolidatedProfit: 20_000,
      lineRevenue: { meatLine: 1, apparelLine: 1 }, lineGroupProfit: { meatLine: 1, apparelLine: 1 },
      cashIn: 0, cashOut: 0, cashEnd: 20_000, disposedBoxes: 0, sheepCount: 5, soldBoxes: 1,
      eventId: 'none', ballparkNews: '' }];
    s.star!.contest = 'grandPrix';
    s.finance = { loan: 0, rate: 0.03, limit: 15_000, interestPaid: 300 };
    const labels = scoreRun(s, 1).bonuses.map(b => b.label);
    expect(labels.some(l => l.startsWith('品評会グランプリ'))).toBe(true);
    expect(labels).toContain('借金完済');
  });
});
