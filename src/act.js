// 动作执行器：只点游戏里真实存在的按钮，带人类化节奏。
// 不做任何「绕过 UI 直接改存档」的事——那是 F12 改包，不是自动正常玩。

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

export async function act(page, action, spec, opts = {}) {
  const { dryRun = false, pacing = {} } = opts;
  const target = resolveTarget(page, action, spec);
  if (!target) return { ok: false, skipped: 'no-selector', action };

  const btn = target.locator(selFor(action, spec));
  const n = await btn.count().catch(() => 0);
  if (n === 0) return { ok: false, skipped: 'button-missing', action };

  const first = btn.first();
  if (await first.isDisabled().catch(() => false)) return { ok: false, skipped: 'disabled', action };
  if (!(await first.isVisible().catch(() => false))) return { ok: false, skipped: 'invisible', action };

  if (dryRun) return { ok: true, dryRun: true, action };

  // 需要填数量的动作（卖 / 买）先填数量
  const qtySel = spec.actions?.[action.type]?.qtyInput;
  if (qtySel && action.qty) {
    const q = target.locator(qtySel).first();
    if (await q.count().catch(() => 0)) await q.fill(String(action.qty)).catch(() => {});
  }

  await first.click({ timeout: 5000 }).catch(() => {});
  await sleep(rand(ping(pacing), pong(pacing)));
  return { ok: true, action };
}

function resolveTarget(page, action, spec) {
  const a = spec.actions?.[action.type];
  if (!a) return null;
  if (a.scope === 'page') return page.locator('body');
  if (a.scope === 'plot') {
    const attr = spec.plots?.idAttr || 'data-plot';
    return page.locator(`${spec.plots.root}[${attr}="${cssEscape(action.plot)}"]`);
  }
  if (a.scope === 'seedItem' || a.scope === 'shopItem') {
    const root = a.scope === 'seedItem' ? spec.seeds : spec.shop;
    const attr = root?.nameAttr || 'data-name';
    return page.locator(`${root.root}[${attr}="${cssEscape(action.seed || action.item)}"]`);
  }
  return page.locator('body');
}

const selFor = (action, spec) => spec.actions?.[action.type]?.sel || 'button';
const ping = (p) => p.minMs ?? 420;
const pong = (p) => p.maxMs ?? 1100;
const cssEscape = (s) => String(s).replace(/["\\]/g, '\\$&');

// 一轮动作之间的人为停顿：偶尔慢一下，别像节拍器
export async function betweenActions(pacing = {}) {
  const base = rand(pacing.gapMinMs ?? 250, pacing.gapMaxMs ?? 900);
  await sleep(Math.random() < 0.12 ? base * rand(2, 4) : base);
}
