# メェコノミー

羊の神視点サプライチェーン×ラン制ローグライト『メェコノミー』。経済エンジンと、遊べるWeb版（PC表示／スマホ表示）。
設計の正は doc/01〜05（v0.5）。v0.6の追加要素と調整結果は doc/02 §13。

## セットアップ
```bash
npm install
npm test          # 受け入れテスト（エンジン17件＋v0.6追加要素）
npm run cli       # balancedボットで12ヶ月ラン（seed指定可: npm run cli -- 42）
npm run dev       # Web版を起動
npm run build     # 型チェック＋Webビルド
npx tsx sim/batch.ts 200   # ボット別のランク分布・倒産数
npx tsx sim/tune.ts 0.6/0.7/1.3   # 需要倍率/強気/弱気の係数を振って比較
```

## 構成
- `src/game/types.ts` … 型定義（docs/04の実装版。StockLotにgroupCost追加）
- `src/game/constants.ts` … バランス定数（docs/02を正とする。調整は02の§13に記録）
- `src/game/accounting/journal.ts` … 仕訳エンジン（貸借検証・各社P/L）
- `src/game/simulateMonth.ts` … 月次シミュレーション本体
- `src/game/pipeline/flock.ts` … 群れ（毛刈りクールダウン）・在庫ロット
- `src/game/ballpark.ts` … メェーズのペナントとイベント抽選
- `src/game/puzzle/ledgerGap.ts` … 帳簿ズレパズル生成
- `src/game/scoring.ts` … 年度決算スコア
- `src/game/market.ts` … 商品別の需要と販売単価
- `src/game/effects.ts` … 品種・道具・オファー・イベントの効果を合算（UIとエンジンの単一ソース）
- `src/game/offers.ts` … オファー（選べるイベントカード）と道具ドラフト
- `src/game/content.ts` … 品種・道具・表示名
- `src/game/auto.ts` … おまかせ指示（UIとsimボット共通）
- `src/web/` … Web版。`views.ts` の部品を `main.ts` がPC用（3カラム）とスマホ用（下部タブ）に並べ分ける。スタイルは `styles/base.css`・`pc.css`・`mobile.css`

## 会計設計の要点
- **仕訳が唯一の真実**：各仕訳行が companyId（利益センタ）を持ち、各社P/Lは仕訳から導出
- **二重原価**：ロットは unitCost（振替価格ベース＝会社視点）と groupCost（真実原価）を持ち、
  連結利益 = 外部売上 − groupCogs − 外部経費。eliminations = 単純合計 − 連結
  （未実現利益の消去まで正しく機能する）
- 内部売買は現金を動かさない TRANSFER 仕訳。輸送は荷主→ロジの内部運賃＋ロジ→外部の燃料費
