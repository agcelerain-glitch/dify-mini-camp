# Dify AIメンター ワークフロー（構成と運用メモ）

Dify 側（チャットフロー）は GUI で管理しているため、構成と変更手順をここに残す。
プロンプト・採点基準の原本（コピペ用）は `other/dify_paste/`（gitignore 対象）にある。貼り付け先は同フォルダの `00_README_貼り付け先一覧.txt`、`copy.ps1 <番号>` でクリップボードへコピーできる。

## 構成

```
開始(sys_query, current_phase, current_level, current_page, interaction_type, sys_files)
 └ IF/ELSE (interaction_type)
    ├ CASE1 = answer            → コード実行(rubric) → テンプレート_採点準備 → LLM_フェーズ採点 ┐
    ├ CASE2 = graduation_chat   → LLM_メンター ───────────────────────────────────────────────┤
    └ ELSE  → 質問分類器                                                                      │
              ├ 質問・雑談   → LLM_メンター                                                    │
              └ 課題の提出   → コード実行(rubric) → …（CASE1 と合流）                          │
                                                          変数集約器(LLM_メンター / LLM_フェーズ採点) → 回答
```

| ノード | 原本 |
|---|---|
| コード実行（rubric 引き当て `"{phase}-{level}"`） | `other/dify_paste/10_コード実行_採点基準.txt` |
| テンプレート_採点準備 | `other/dify_paste/20_テンプレート_採点準備.txt` |
| LLM_フェーズ採点（システムプロンプト） | `other/dify_paste/30_LLM_フェーズ採点_SYSTEM.txt` |
| LLM_メンター（システムプロンプト） | `other/dify_paste/40_LLM_メンター_SYSTEM.txt` |

### 設計上の意図（変更しないこと）
- **ELSE → 質問分類器 → 課題の提出 → 採点** は意図的。チャットの質問がそのまま課題の答えになっている場合に採点へ流し、質問ラリーが続いて誤解が生まれるのを防ぐ。
- **採点経路にナレッジ（RAG）を入れない。** 採点は rubric のみで判定する（基準外の知識で合否が揺れないように）。ナレッジ検索はメンター経路だけに置く。
- 変数集約器は「排他的な2経路のどちらか」を受ける用途なので正しい使い方。

## 堅牢化の手順（2026-12-20）

### 1. LLM_フェーズ採点：失敗時にデフォルト値を返す
再試行（2回）を使い切ると現状は API エラーになり、フロントには「採点結果を取得できませんでした」しか出ない。

1. `LLM_フェーズ採点` ノードを選択 → 設定パネル下部の **異常処理（Error Handling）** を **デフォルト値** にする
2. 出力 `text` のデフォルト値に以下を設定（1行のJSON）:
   ```json
   {"is_cleared": false, "feedback_message": "採点AIが混み合っています。少し時間をおいて、もう一度「採点する」を押してください。", "next_action": "try_again"}
   ```
3. 再試行（2回）はそのまま残す

フロントはこの JSON を通常の不合格と同じ経路で表示するので、追加実装は不要。

### 2. IF/ELSE：条件を「含む」から「である（is）」へ
`含む (contains)` だと、将来 `graduation_answer` のような値を足したときに CASE1 にも一致する。

- CASE1: `interaction_type` **である** `answer`
- CASE2: `interaction_type` **である** `graduation_chat`

フロントが送る値は `question` / `answer` / `graduation_chat` の3種（`front/app/camp/[phase]/PhaseContent.tsx`、`front/components/ChatbotButton.tsx`）。

### 3. 採点JSONのフェンス対策（実装済み・フロント側）
Gemini は禁止していても ` ```json ` で囲むことがある。`front/lib/grading.ts` の `normalizeGradingReply` を `/api/dify` で通し、純粋な JSON 文字列に揃えてからフロントへ返す。
- `is_cleared` が boolean のときだけ採点JSONとみなす（`"true"` 文字列は合格扱いにしない）
- 採点JSONでない通常会話は変更しない

Dify 側でさらに固めたい場合は、`LLM_フェーズ採点` の構造化出力（JSON Schema）を有効にする。

## ナレッジ（KB）— メンター経路にだけ接続する

### 目的
- 既存教材（特に Phase 2 Level 2 の Gemini 連携）への質問に、教材と矛盾しない回答をする
- 教材外の周辺知見（Google Cloud / Gemini API、LINE公式アカウント連携）にも答える

### ナレッジの構成（3つに分ける）
| ナレッジ名（例） | 中身 | 作り方 |
|---|---|---|
| `minicamp-curriculum` | 教材の解説ページ（input ページのみ） | `node --experimental-strip-types scripts/export-curriculum-kb.mts` → `other/dify_kb/curriculum/*.md` |
| `minicamp-gcp` | Google Cloud / AI Studio / Gemini API | `other/dify_kb/gcp/*.md`（出典・確認日つきで手書き） |
| `minicamp-line` | LINE公式アカウント × Dify | `other/dify_kb/line/*.md`（同上） |

- **クイズ・課題ページは KB に入れない**（正解・採点ヒントが含まれるため。エクスポートスクリプトが除外する）
- 教材を増やしたらスクリプトを再実行し、Dify 側の該当ドキュメントを差し替える

### ナレッジの作成設定
- インデックス方式: **高品質**、3つとも**同じ埋め込みモデル**にそろえる（Weighted Score を使う条件）
  - 候補: Gemini プロバイダの埋め込みモデル（既存の Gemini APIキーで使える。モデル名は Dify のモデル一覧で要確認）
- チャンク: **親子分割**
  - curriculum: 親の区切り文字 `=====`（1ページ = 1親チャンク）、子は既定の改行区切り
  - gcp / line: 親の区切り文字 `\n## `（見出し単位）
- 検索設定: ハイブリッド検索

### ワークフローへの組み込み
```
… → LLM_メンター の直前に「知識検索」ノードを追加（質問・雑談 と graduation_chat の両経路の手前）
知識検索: クエリ = sys_query / ナレッジ = 上の3つ / リランク = Weighted Score / Top K = 4〜6 / スコア閾値 = 低め(0.3前後から調整)
LLM_メンター: コンテキスト = 知識検索.result → SYSTEM を other/dify_paste/41 に差し替え
```
- **採点経路（CASE1 / 課題の提出）には接続しない**
- 1つの知識検索ノードに3つを束ねる理由: 「Gemini の無料枠は？」のように教材と GCP の両方にまたがる質問を一度に拾えるため。質問分類器を増やすより単純

### 評価（入れた後に必ず）
想定質問を 20 問ほど用意し、(1) 教材の質問に教材どおり答えるか (2) GCP/LINE の質問に出典どおり答えるか (3) クイズの答えを漏らさないか (4) 範囲外の質問に「資料にない」と言えるか、を Dify のプレビューで確認する。

## 確認手順
1. Dify の「プレビュー」で `interaction_type=answer` を入れ、合格/不合格の回答を1つずつ送る → 純粋な JSON が返る
2. `interaction_type=question` で通常の質問 → メンターの回答文
3. `interaction_type=question` で課題の答えそのものを送る → 採点 JSON（意図通り）
4. 公開後、本番サイトで課題ページの「採点する」を押し、合否表示が出る
