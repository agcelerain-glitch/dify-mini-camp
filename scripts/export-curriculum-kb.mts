// ============================================================
// 教材（front/lib/phases-data.ts）→ Dify ナレッジ用 Markdown を書き出す
//
// 実行（リポジトリ直下で）:
//   node --experimental-strip-types scripts/export-curriculum-kb.mts
// 出力: other/dify_kb/curriculum/phase{N}_level{ID}.md（other/ は git 管理外）
//
// - 書き出すのは input（解説）ページだけ。output（クイズ・課題）は
//   正解や採点のヒントを含むため、メンターが答えを漏らさないよう除外する。
// - ページ間は PAGE_SEPARATOR で区切る。Dify の「親子分割」で
//   親チャンクの区切り文字にこれを指定すると「1ページ=1親チャンク」になる。
// - 各ページ冒頭にパンくず（Phase/Level/ページ名）を入れ、チャンク単体でも文脈が分かるようにする。
// ============================================================
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASES } from '../front/lib/phases-data.ts';

export const PAGE_SEPARATOR = '\n\n=====\n\n';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'other', 'dify_kb', 'curriculum');
mkdirSync(outDir, { recursive: true });
// 削除・改名されたレベルの古いファイルを残さない
for (const f of readdirSync(outDir)) if (/^phase\d+_level\d+\.md$/.test(f)) rmSync(join(outDir, f));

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
      blocks.push(`${crumb}\n\n# ${page.title}\n\n${page.content.trim()}${keyPoints}`);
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
