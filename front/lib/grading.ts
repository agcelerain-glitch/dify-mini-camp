// ============================================================
// 採点JSONの正規化
// Dify の採点LLM（Gemini）はプロンプトで禁止しても ```json フェンスや
// 前後の説明文を付けることがある。フロントは reply を JSON.parse して
// is_cleared を判定するため、サーバー側で純粋なJSON文字列に整えて返す。
// ============================================================

export type GradingResult = {
  is_cleared: boolean;
  feedback_message?: string;
  next_action?: string;
};

function isGradingResult(v: unknown): v is GradingResult {
  // is_cleared は boolean のみ受理（"true" 等の文字列は合格扱いにしない）
  return typeof v === 'object' && v !== null && typeof (v as GradingResult).is_cleared === 'boolean';
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * reply が採点JSON（is_cleared: boolean を持つオブジェクト）なら、
 * フェンス・前後の文字を除いた純粋なJSON文字列にして返す。
 * 採点JSONでなければ reply をそのまま返す（通常の会話文）。
 */
export function normalizeGradingReply(reply: string): string {
  const trimmed = reply.trim();
  if (isGradingResult(tryParse(trimmed))) return trimmed;

  // ```json ... ``` / ``` ... ``` フェンスを外す
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    const parsed = tryParse(fenced[1]);
    if (isGradingResult(parsed)) return JSON.stringify(parsed);
  }

  // 前後に説明文がある場合: 最初の { 〜 最後の } を試す
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    const parsed = tryParse(trimmed.slice(start, end + 1));
    if (isGradingResult(parsed)) return JSON.stringify(parsed);
  }

  return reply;
}
