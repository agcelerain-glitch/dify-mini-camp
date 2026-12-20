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

## 確認手順
1. Dify の「プレビュー」で `interaction_type=answer` を入れ、合格/不合格の回答を1つずつ送る → 純粋な JSON が返る
2. `interaction_type=question` で通常の質問 → メンターの回答文
3. `interaction_type=question` で課題の答えそのものを送る → 採点 JSON（意図通り）
4. 公開後、本番サイトで課題ページの「採点する」を押し、合否表示が出る
