// Shared by the app (agentClient.ts) and scripts/mesh/eval-agent.mjs, so keep it dependency-free.

/**
 * The answer inside a final agent response. Short text written before a later tool call is narration ("Let me run...")
 * and is dropped. Longer blocks are kept (the model often writes the answer, then calls data_to_chart and adds a caption),
 * except a pre-tool draft that a later block restates (same opening). Stray <answer> tags are removed.
 */
export function answerText(content: { type: string; text?: string }[]) {
  const lastTool = content.reduce((acc, c, i) => (c.type === 'tool_use' ? i : acc), -1);
  const blocks = content.map((c, i) => ({ i, t: c.type === 'text' ? (c.text ?? '').replace(/<\/?answer>/g, '').trim() : null })).filter((b) => b.t);
  const opening = (t: string) => t.replace(/[*_`#>\-\s]+/g, ' ').trim().slice(0, 60).toLowerCase();
  const kept = blocks.filter((b, k) => {
    if (b.i > lastTool) return true;
    if (b.t!.length < 400) return false;
    // Superseded draft: a later block starts the same way, or covers the same headline numbers.
    const nums = (t: string) => new Set(t.match(/\d[\d,.]*\d|\d/g) ?? []);
    const mine = nums(b.t!);
    return !blocks.slice(k + 1).some((o) => {
      if (opening(o.t!) === opening(b.t!)) return true;
      const theirs = nums(o.t!);
      const shared = [...mine].filter((n) => n.length > 2 && theirs.has(n)).length;
      return o.t!.length >= 400 && shared >= Math.max(3, Math.floor(mine.size * 0.6));
    });
  });
  return kept.map((b) => b.t).join('\n\n');
}
