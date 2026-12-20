// ============================================================
// 教材（front/lib/phases-data.ts）→ Dify ナレッジ用 Markdown を書き出す
//
// 実行（リポジトリ直下で）:
//   node --experimental-strip-types scripts/export-curriculum-kb.mts
// 出力:
//   other/dify_kb/curriculum/phase{N}_level{ID}.md  教材の書き出し（中間生成物）
//   other/dify_kb/_upload/minicamp_kb_all.md         ★ 全資料を1ファイルに結合（1バッチ1ファイル制限向け。通常はこれだけ取り込む）
//   other/dify_kb/_upload/*.md                       資料ごとの個別ファイル（複数取り込み可能な環境向け）
//     = curriculum + gcp/*.md + line/*.md（_ で始まるファイルは除外）
//     gcp/line は「## 見出し」ごとに PAGE_SEPARATOR で区切り、各節に出典パンくずを付ける。
//     → 1ナレッジ・1つの区切り文字（=====）で、教材は1ページ、gcp/line は1見出しが親チャンクになる。
// （other/ は git 管理外）
//
// - 書き出すのは input（解説）ページだけ。output（クイズ・課題）は
//   正解や採点のヒントを含むため、メンターが答えを漏らさないよう除外する。
// - ページ間は PAGE_SEPARATOR で区切る。Dify の「親子分割」で
//   親チャンクの区切り文字にこれを指定すると「1ページ=1親チャンク」になる。
// - 各ページ冒頭にパンくず（Phase/Level/ページ名）を入れ、チャンク単体でも文脈が分かるようにする。
// ============================================================
import { mkdirSync, writeFileSync, readdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASES } from '../front/lib/phases-data.ts';

export const PAGE_SEPARATOR = '\n\n=====\n\n';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'other', 'dify_kb', 'curriculum');
mkdirSync(outDir, { recursive: true });
// 削除・改名されたレベルの古いファイルを残さない
for (const f of readdirSync(outDir)) if (/^phase\d+_level\d+\.md$/.test(f)) rmSync(join(outDir, f));

// 親チャンク上限（2000 tokens）を超えるページは Dify 側で機械的に割られ、
// 後半がパンくず無しの断片になる。そこで「## 」見出し（コードブロック外）で
// MAX_BLOCK_CHARS 以内にまとめ直し、各ブロックにパンくずを付け直す。
const MAX_BLOCK_CHARS = 1990;
export function splitLong(crumb: string, body: string): string[] {
  if (crumb.length + body.length <= MAX_BLOCK_CHARS) return [`${crumb}\n\n${body}`];
  const sections: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  for (const line of body.split('\n')) {
    if (line.trim().startsWith('```')) inFence = !inFence;
    if (!inFence && line.startsWith('## ') && cur.length) {
      sections.push(cur.join('\n').trim());
      cur = [];
    }
    cur.push(line);
  }
  if (cur.length) sections.push(cur.join('\n').trim());

  const chunks: string[] = [];
  let acc = '';
  for (const s of sections) {
    if (acc && crumb.length + acc.length + s.length + 2 > MAX_BLOCK_CHARS) {
      chunks.push(acc);
      acc = s;
    } else acc = acc ? `${acc}\n\n${s}` : s;
  }
  if (acc) chunks.push(acc);
  return chunks.map((c, i) => `${i === 0 ? crumb : crumb.replace(/】$/, `（続き ${i + 1}/${chunks.length}）】`)}\n\n${c}`);
}

const today = new Date().toISOString().slice(0, 10);
let files = 0;
let pages = 0;

for (const phase of PHASES) {
  phase.levels.forEach((level, levelIdx) => {
    const blocks: string[] = [];
    level.pages.forEach((page, pageIdx) => {
      if (page.type !== 'input') return;
      const crumb =
        `【Dify mini Camp 教材｜Phase ${phase.id}「${phase.title}」` +
        ` > Level ${levelIdx + 1}「${level.title}」 > P${pageIdx + 1}「${page.title}」】`;
      const keyPoints = page.keyPoints?.length
        ? `\n\n### このページの要点\n${page.keyPoints.map((k) => `- ${k}`).join('\n')}`
        : '';
      blocks.push(...splitLong(crumb, `# ${page.title}\n\n${page.content.trim()}${keyPoints}`));
      pages++;
    });
    if (blocks.length === 0) return;

    const header =
      `<!-- source: front/lib/phases-data.ts / phase=${phase.id} level_id=${level.id}` +
      ` / exported=${today} / 自動生成: 手で編集しない -->\n` +
      `<!-- Dify メタデータ推奨: phase=${phase.id}, level_id=${level.id}, source=curriculum -->`;
    const name = `phase${phase.id}_level${level.id}.md`;
    writeFileSync(join(outDir, name), `${header}\n\n${blocks.join(PAGE_SEPARATOR)}\n`, 'utf8');
    files++;
  });
}

console.log(`exported ${pages} input pages into ${files} files → ${outDir}`);

// ---------- _upload: 1ナレッジ取り込み用に統合 ----------
const kbRoot = join(root, 'other', 'dify_kb');
const uploadDir = join(kbRoot, '_upload');
rmSync(uploadDir, { recursive: true, force: true });
mkdirSync(uploadDir, { recursive: true });

for (const f of readdirSync(outDir).filter((f) => f.endsWith('.md'))) {
  writeFileSync(join(uploadDir, `curriculum_${f}`), cleanForUpload(readFileSync(join(outDir, f), 'utf8')), 'utf8');
}

// 子チャンク（改行区切り）になったとき検索ノイズになる行を除く:
// HTMLコメント（出典メモ）・水平線 --- ・引用記号だけの > ・表の区切り行 |---|---|
export function cleanForUpload(md: string): string {
  return md
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (/^<!--.*-->$/.test(t)) return false;
      if (/^-{3,}$/.test(t)) return false;
      if (t === '>') return false;
      if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(t)) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

const LABEL: Record<string, string> = { gcp: 'Google Cloud / Gemini 資料', line: 'LINE公式アカウント資料' };
let sectioned = 0;
for (const dir of ['gcp', 'line']) {
  const src = join(kbRoot, dir);
  if (!existsSync(src)) continue;
  for (const f of readdirSync(src).filter((f) => f.endsWith('.md') && !f.startsWith('_'))) {
    const text = readFileSync(join(src, f), 'utf8').replace(/\r\n/g, '\n');
    const title = text.match(/^# (.+)$/m)?.[1]?.trim() ?? f;
    const meta = text.match(/^対象:.*$/m)?.[0]?.trim() ?? '';
    const checked = meta.match(/確認日:\s*([0-9-]+)/)?.[1] ?? '不明';
    const footer = text.match(/^画面表記は変わることがあります。?$/m)?.[0] ?? '';
    // 「## 」見出しで節に分割（最初の見出しより前＝タイトル・出典行は捨てて各節に付け直す）
    const parts = text.split(/^(?=## )/m).filter((p) => p.startsWith('## '));
    const crumb = `【${LABEL[dir]}｜${title}｜確認日 ${checked}】`;
    const blocks = parts.map((p) => `${crumb}\n${meta}\n\n${p.replace(footer, '').trim()}\n\n${footer}`.trim());
    writeFileSync(join(uploadDir, `${dir}_${f}`), cleanForUpload(blocks.join(PAGE_SEPARATOR)), 'utf8');
    sectioned += blocks.length;
  }
}
// 1ファイル版: Dify の取り込みが「1バッチ1ファイル」制限のときはこれだけ取り込む。
// 更新時も「このドキュメントを差し替える」1操作で済む。区切り（=====）はそのまま。
const ALL_NAME = 'minicamp_kb_all.md';
const parts = readdirSync(uploadDir)
  .filter((f) => f.endsWith('.md') && f !== ALL_NAME)
  .sort()
  .map((f) => readFileSync(join(uploadDir, f), 'utf8').trim());
writeFileSync(join(uploadDir, ALL_NAME), `${parts.join(PAGE_SEPARATOR)}\n`, 'utf8');

console.log(`_upload: ${parts.length} files (gcp/line ${sectioned} sections) + ${ALL_NAME} → ${uploadDir}`);
