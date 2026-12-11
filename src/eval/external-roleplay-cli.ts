/** 固定重放入口：默认离线导出；显式指定本机模型时可生成供盲评的双臂回答。 */
import { createHash } from 'node:crypto';
import { writeFile, readFile, mkdir, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { readLongEvo, readRemp, replayProbe } from './external-roleplay';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const writeJson = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

function endpointFor(base: string): URL {
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('--endpoint 仅允许不带凭据的 loopback URL，例 http://127.0.0.1:8080/v1');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  return url;
}

async function generate(endpoint: URL, model: string, arm: ReturnType<typeof replayProbe>['arms']['dls']) {
  if (!arm.withinBudget) return { status: 'over_budget' as const };
  try {
    const key = process.env.DLS_ROLEPLAY_API_KEY;
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, messages: arm.messages, temperature: 0, max_tokens: 512, stream: false }),
    });
    if (!response.ok) return { status: 'http_error' as const, httpStatus: response.status };
    const result = await response.json();
    const reply: unknown = result?.choices?.[0]?.message?.content;
    return typeof reply === 'string' && reply.trim()
      ? { status: 'ok' as const, reply }
      : { status: 'empty' as const };
  } catch {
    return { status: 'request_error' as const };
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      remp: { type: 'string', multiple: true }, longevo: { type: 'string', multiple: true },
      limit: { type: 'string', default: '12' }, 'min-history': { type: 'string', default: '0' }, out: { type: 'string' },
      endpoint: { type: 'string' }, model: { type: 'string' },
    },
  });
  const sources = [
    ...(values.remp ?? []).map((path) => ({ path, suite: 'remp' as const })),
    ...(values.longevo ?? []).map((path) => ({ path, suite: 'longevo' as const })),
  ];
  if (!sources.length || !values.out) {
    throw new Error('用法: pnpm run eval:roleplay --remp FILE --longevo FILE --out tmp/RUN [--limit 12|all] [--endpoint URL --model ID]');
  }
  const cap = values.limit === 'all' ? Infinity : Number(values.limit);
  if (!(cap === Infinity && values.limit === 'all') && (!Number.isSafeInteger(cap) || cap < 1)) {
    throw new Error('--limit 必须是正整数或 all（每个输入文件）');
  }
  const minHistory = Number(values['min-history']);
  if (!Number.isSafeInteger(minHistory) || minHistory < 0) throw new Error('--min-history 必须是非负整数');
  if (Boolean(values.endpoint) !== Boolean(values.model?.trim())) throw new Error('--endpoint 与 --model 必须同时设置');
  const endpoint = values.endpoint ? endpointFor(values.endpoint) : undefined;
  const model = values.model?.trim();

  const prepared = [];
  const references = [];
  const inputFiles = [];
  const ids = new Set<string>();
  for (const { path, suite } of sources) {
    const file = await readFile(path);
    const input: unknown = JSON.parse(file.toString('utf8'));
    const skipped: Array<{ sceneId: string; reason: string }> = [];
    const probes = suite === 'remp' ? readRemp(input, (item) => skipped.push(item)) : readLongEvo(input);
    let count = 0;
    let eligible = 0;
    // 扫描全文件以校验结构；限额只控制实际重放导出的样本数量。
    for (const probe of probes) {
      const key = `${suite}/${probe.id}`;
      if (ids.has(key)) throw new Error(`重复样本: ${key}`);
      ids.add(key);
      count++;
      if (probe.history.length < minHistory || ++eligible > cap) continue;
      prepared.push(replayProbe(probe));
      references.push({ id: probe.id, suite, ...probe.references });
    }
    if (!eligible) throw new Error(`${suite}: 文件没有符合历史长度要求的可评测样本`);
    inputFiles.push({ suite, path, sha256: createHash('sha256').update(file).digest('hex'), available: count, eligible, replayed: Math.min(eligible, cap), skipped });
  }

  const tmp = resolve(ROOT, 'tmp');
  const out = resolve(values.out);
  const sub = relative(tmp, out);
  if (sub === '' || sub === '..' || sub.startsWith('../') || sub.startsWith('..\\') || isAbsolute(sub) || /[/\\]/.test(sub)) {
    throw new Error('--out 必须是仓库 tmp/ 下的新一级目录');
  }
  await mkdir(tmp, { recursive: true });
  if (await realpath(tmp) !== tmp) throw new Error('不写入经由符号链接重定向的 tmp 目录');
  await mkdir(out);

  await writeJson(resolve(out, 'requests.json'), prepared);
  await writeJson(resolve(out, 'references.json'), references);
  let failed = 0;
  if (endpoint && model) {
    const responses = [];
    const key = [];
    for (const probe of prepared) {
      const { suite, id, arms } = probe;
      const order = createHash('sha256').update(`${suite}/${id}`).digest()[0] % 2
        ? (['recent', 'dls'] as const) : (['dls', 'recent'] as const);
      const a = await generate(endpoint, model, arms[order[0]]);
      const b = await generate(endpoint, model, arms[order[1]]);
      if (a.status !== 'ok' || b.status !== 'ok') failed++;
      responses.push({ suite, id, a, b });
      key.push({ suite, id, a: order[0], b: order[1] });
    }
    await writeJson(resolve(out, 'blind-responses.json'), responses);
    await writeJson(resolve(out, 'blind-key.json'), key);
  }

  const summary = {
    protocol: 'fixed-history-local-dls-replay-v1',
    inputFiles,
    probes: prepared.length,
    minHistory,
    withSelectedMemory: prepared.filter((p) => p.trace.selectedObservationIds.length > 0).length,
    overBudget: prepared.filter((p) => !p.arms.dls.withinBudget || !p.arms.recent.withinBudget).length,
    generation: endpoint ? { model, unsuccessfulPairs: failed } : null,
  };
  await writeJson(resolve(out, 'summary.json'), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
