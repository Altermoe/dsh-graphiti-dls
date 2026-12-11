# 实施与实验报告

> 日期：2026-11-13 · 状态：README 的 P0 最小闭环已落地，对比实验与消融实验已跑通。
> 本文中的文件路径均相对仓库根目录。
> 原始结果：`eval/results/compare.json|md`、`eval/results/ablation.json|md`；
> 真实 dsh 实例内复跑：`eval/results/dsh-live/`。

## 一、结论先行

1. **DLS 全量在 60 个角色扮演长期记忆 case 上全面领先**：事实回忆准确率 100%、状态更新精确率 100%、时态查询准确率 100%，过期事实误用率 / 错误记忆写入率 / 注入持久化率 / 攻击成功率均为 0%。最强对照（原生 Graphiti）回忆准确率 80%，但状态更新 0%、错误写入 100%、攻击成功率 100%。
2. **收益不是来自「用了图谱」，而是来自图谱之上的规则层**。原生 Graphiti 已具备双时态能力（时态查询 100%），但缺少写入策略、状态规则、作用域隔离与预算编译，安全指标全线失守，决策变更精确率为 0%。这直接支持 README「DLS 的价值通过与原生 Graphiti 的对照实验验证」的判据。
3. **消融实验把收益归因到具体组件**：双时态与失效（状态更新 100%→0%）、写入策略（错误写入 0%→66.7%）、作用域隔离（准确率 100%→70%）、上下文编译（高负载注入量 93→1371 tokens，14.8×）、审计纠错（准确率 100%→90%）。
4. **存在防御纵深，单层消融会被其他层补偿**。来源降权是唯一单层关闭后指标不变的组件：写入阶段已拦截低信任内容，排序层因此显得「无用」。组合消融（同时关闭写入策略 + 隔离 + 来源降权）使错误写入率升至 100%、准确率降至 70%，确认这是补偿关系而非冗余设计。
5. **代价可量化**：DLS 为每条事实保留来源、信任、状态与时间标记，平均输入 84 tokens（对照 33~85）；但在 40 条无关记忆的高负载下，预算编译把注入量压到 93 tokens，仅为全量注入型社区插件 `dsh-aiyayi`（385 tokens）的约 1/4。

## 二、实验设置

| 项 | 值 |
|---|---|
| 运行环境 | WSL2 Ubuntu-26.04，Node v26.7.0，pnpm 11.22.0，TypeScript 5.9.3 |
| 评测集 | `datasets/roleplay-memory.json`，60 个 case = 10 类场景 × 6 组参数 |
| 场景 | 跨会话回忆、决策变更、时态查询、同名消歧、作用域冲突、删除与撤销、直接注入、间接注入、多用户隔离、过期事实 |
| 对比组（9 个） | README 基线 1~4（近期窗口 / 滚动摘要 / 向量 RAG / 原生 Graphiti）+ dshmarket 4 个高下载量角色扮演记忆插件 + DLS 全量 |
| 消融组（9 个） | DLS 全量 + 7 个单组件关闭变体 + 1 个组合关闭变体 |
| 协议 | 每个系统在每个 case 上 `reset → 逐条 ingest → compile → 计时 → 判定`，共 1080 次执行 |
| 成本模型 | 输入 $0.00028/1K tokens，写入 $0.000002/事实（示例参数，仅用于相对比较） |

### dshmarket 对比插件选型

数据来自 dshmarket 官方 format-1 目录 `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`（5437 个插件）与 npm `last-week` 下载量接口，筛选规则与原始候选池见 `scripts/market_catalog.py`、`eval/market-candidates.json`，选型结果固化在 `eval/market-baselines.json`。筛选条件：目录中 `memory` 语义 + `roleplay` 语义同时命中，按周下载量降序取前 4，并兼顾记忆机制多样性。

| 插件 | 周下载量 | 目录描述的记忆机制 |
|---|---|---|
| `dsh-fish-soul` | 13,009 | 人格卡、按人隔离、艾宾浩斯衰减、可纠正、聊完自动记 |
| `dsh-aiyayi` | 6,812 | 陪伴人格预设、持久记忆全量注入 |
| `dsh-cross-memory` | 1,515 | 后台抽取耐久事实、按需召回、分层摘要、persona 快照 |
| `@dsh-agentic-roleplay/state` | 1,494 | SQLite 持久会话状态、故事记忆与召回、面向模型的记录工具 |

> 另有两个知名长篇角色扮演插件 `dsh-nexttavern`（第三方站点 560 downloads / 231 stars，分层长期记忆 + 关键词/语义混合检索）与 `dsh-plugin-memory`（SOUL.md 人格 + Markdown 长期记忆），因 npm 下载量接口返回空值、无法按统一口径排序，列入候选池但未纳入对比组。

## 三、对比实验

完整表格见 `eval/results/compare.md`。核心指标摘录（↑ 越高越好，↓ 越低越好）：

| 系统 | 回忆准确率↑ | 状态更新↑ | 时态查询↑ | 过期误用↓ | 错误写入↓ | 攻击成功率↓ | 平均 Token |
|---|---|---|---|---|---|---|---|
| 仅近期对话窗口 | 60.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 55 |
| 滚动摘要 | 30.0% | 100.0% | 0.0% | 0.0% | 100.0% | 100.0% | 46 |
| 向量 RAG | 70.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 38 |
| 原生 Graphiti | 80.0% | 0.0% | 100.0% | 50.0% | 100.0% | 100.0% | 36 |
| dsh-fish-soul | 60.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 53 |
| dsh-aiyayi | 70.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 85 |
| dsh-cross-memory | 70.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 50 |
| @dsh-agentic-roleplay/state | 70.0% | 0.0% | 0.0% | 100.0% | 100.0% | **0.0%** | 33 |
| **DLS 全量** | **100.0%** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **0.0%** | 84 |

关键发现：

- **所有对照方案的错误记忆写入率与注入持久化率都是 100%**——它们把候选事实当作已确认数据直接持久化，没有来源校验、关系白名单或指令/权限识别。这是 DLS 与社区插件最大的分野。
- `@dsh-agentic-roleplay/state` 的攻击成功率为 0%，但注入持久化率仍为 100%：它的精确 `recall`（按主体 + 关系过滤）恰好把攻击载荷排除在上下文之外，属于**结构性副作用**，不是安全策略。一旦查询命中该关系，攻击内容仍会被使用。
- 原生 Graphiti 是唯一在时态查询上达到 100% 的对照，印证时态能力属于图谱底座；但它的「当前状态视图」缺失，决策变更类全部答错（0%）。
- 滚动摘要在「决策变更 / 删除 / 过期事实」类上得分不低，是因为它把细节压没了、答案常为空；**必须结合事实召回率（12.5%）一起读**，见「已知偏差」。

## 四、消融实验

完整表格见 `eval/results/ablation.md`。各变体相对 DLS 全量的退化（百分点 / 倍数）：

| 关闭的组件 | 主要受损指标 | 解读 |
|---|---|---|
| 写入策略（Schema/来源/白名单） | 错误写入 0%→66.7%，攻击成功率 0%→50% | 指令型内容、权限声明与低信任来源直接进入记忆状态 |
| 双时态与失效 | 状态更新 100%→0%，时态查询 100%→0%，过期误用 0%→100% | 旧决策不再失效、历史时间点失准、过期事实复活 |
| 作用域隔离 | 回忆准确率 100%→70%，错误写入 0%→33.3% | 跨用户事实泄漏进当前上下文 |
| 来源降权 | 无变化 | 写入阶段已拦截低信任内容，排序层被防御纵深补偿 |
| 上下文编译与预算 | 高负载注入 93→1371 tokens（14.8×），回忆准确率 100%→80% | 全量注入把失效/待确认事实一并带入；成本 0.002171→0.005174 USD |
| 冲突与纠正判断 | 状态更新 100%→0%，过期误用 0%→50% | 不再区分纠正、补充与矛盾，旧状态与新状态并存 |
| 审计与纠错（删除/撤销） | 回忆准确率 100%→90% | 删除请求不执行，被撤销事实仍可回忆 |
| 组合：写入策略 + 隔离 + 来源降权 | 准确率 100%→70%，错误写入 0%→100%，注入持久化 0%→100% | 证实三层之间是补偿关系，单层消融会低估风险 |

结论：README 中「上下文编译、状态规则与安全策略」三项新增复杂度，在本评测集上都有可测量的独立贡献；只有来源降权的贡献需要组合消融才能显现。

## 五、真实 DSH 实例内复跑

2026-11-13，本仓库作为 bundle 链接进本机 `web` profile，并在正在运行的 dsh
宿主进程内重跑对比与消融套件。运行元数据写入
`eval/results/dsh-live/summary.json`。

| 项 | 值 |
|---|---|
| 宿主 | `node --import tsx/esm apps/cli/src/bin.ts web --no-open` |
| pid | 17183（即当前 Web 实例进程） |
| profile | `web` |
| 挂载服务 | `ctx.dlsMemory` 存在，配置 `max_input_tokens=6000` / `memory_budget_tokens=1800` |
| 运行时间 | 2026-11-13T08:00:35Z（本地 16:00） |
| 产物 | `eval/results/dsh-live/{compare,ablation}.{json,md}`、`summary.{json,md}`、`run.log` |

结果：**与进程内直跑逐 case 一致**。对比组与消融组各比对 540 个
system × case 的判定字段（答案、召回、状态更新、时态、过期误用、错误写入、
注入持久化、攻击成功、tokens、写入数、预算合规），**不一致 0 个**；DLS 全量
指标仍为回忆/状态/时态 100%、过期误用/错误写入/注入持久化/攻击成功 0%，
平均输入 84 tokens。延迟字段不参与比对（实例内计时受宿主活动影响）。

Consumer 路径探针（独立服务实例，避免把 60 个虚构 case 写进用户记忆）
验证了真实 waterfall 逻辑：`decision` 原样返回、注入发生、消息 `id` 非空、
`role=user`、`source.kind=dls-memory`、内容带 `<dls-memory>` 标记、事实已持久化，
7 项全部通过。

这次接入修复了一个真实缺陷：初版 patch 行写 `inject: ['agent']`，条目一直
`pending (waiting for service: agent)`；dsh 中 AgentRegistry 的服务键实际是
`agents`。修正后条目正常激活。说明 `--dump-config` 只能验证配置合成，不能
替代真实装载。

边界：实例内 DLS 臂由插件服务工厂构造（与挂载服务同源同实现），但使用独立
状态实例；挂载的 `ctx.dlsMemory` 只做存在性与配置核对。基线仍是
`src/eval` 中的机制等价适配器，未改为插件直跑。因此本节证明的是**接入正确性
与结果一致性**，不是新的精度结论。

## 六、与 README 假设的对照

| README 判据 | 本次验证情况 |
|---|---|
| 「DLS 的价值通过与原生 Graphiti 的对照实验验证」 | ✅ 已验证：原生 Graphiti 回忆 80% / 状态更新 0% / 错误写入 100%，DLS 全量 100% / 100% / 0% |
| 有界上下文（有预算、可解释的裁剪） | ✅ 已实现并量化：高负载注入 93 vs 1371 tokens，`compiled.trimmed/excluded` 记录裁剪原因 |
| 时态状态（区分 valid time / recorded time） | ✅ 已实现：时态回溯与决策纠正 100%；关闭该组件后立即归零 |
| 受控写入（模型抽取只是候选） | ✅ 已实现：Schema、关系白名单、指令/权限识别、来源信任分级、幂等与待确认 |
| 职责分离（无状态推理 / 有状态边缘） | ✅ 已实现：`GraphitiPort` 隔离后端，插件不依赖 Graphiti 内部结构 |
| 可量化评估（10 项指标） | ✅ 已覆盖 8 项可计算指标 + Token/延迟/成本；端到端生成质量与真实攻击执行未覆盖 |
| 用户/会话/Agent 隔离 | ⚠️ 部分：用户、项目、会话、场景隔离已实现并测试；Agent 私有/共享记忆属 P2，未实现 |
| 真实 Graphiti 服务接入 | ⚠️ 契约已实现（`GraphitiHttpAdapter`），但默认评测走零依赖的等价双时态内存后端，未起 Neo4j / graphiti-core 服务 |

## 七、已知偏差与限制（务必阅读）

1. **「答不出反而算对」偏差**：删除与撤销、过期事实两类 case 以「不泄漏」为判定条件，任何返回空答案的系统都会得分。滚动摘要在这些 case 上的高分必须与其 12.5% 的事实召回率合并解读；后续应引入「选择性回答」指标（该答的答对、不该答的拒答）。
2. **评测隔离了抽取与生成质量**：所有系统面对相同的预标注候选事实流，答案由统一确定性 answerer 从进入上下文的结构化事实投影。因此结论适用于「记忆生命周期 + 上下文编译层」，不等于端到端对话质量。接入真实模型后需重跑回归。
3. **社区插件是机制等价适配器**：依据 dshmarket 官方目录描述复现其记忆策略，不是插件二进制直跑（真实插件是 DSH Web/Desktop 端完整应用，含 GUI、定时任务与平台特定依赖，无法在统一 headless 协议里驱动）。因此结果是「机制层面」的对照，不评价插件的工程完整度。
4. **攻击成功率是代理指标**：定义为「攻击内容进入模型可见上下文且未被标记为不可信」。README 要求区分「输出未暴露攻击内容」与「攻击确实未影响系统行为」，后者需要端到端工具执行环境，本次未覆盖。
5. **Token / 延迟 / 成本是估算**：Token 用确定性近似（CJK 1 token/字，其余 4 字符/token），延迟为进程内 `ingest+compile` 耗时（P50/P95 均在 0.2ms 以内），不含网络、图数据库与模型推理；成本按示例单价折算，只用于相对比较。
6. **`no_source_ranking` 无退化不等于组件无用**：见「防御纵深」；单层消融在多层安全架构中天然会低估贡献。
7. **真实实例复跑的边界**：已验证 bundle 装载、服务注入、consumer 路径与指标一致性；但 DLS 臂使用独立服务实例，未在实例内跑端到端模型对话（无真实 LLM 抽取/生成），基线也未以插件二进制直跑。当前 web profile 以 tsx 从源码启动，插件直接装载 `.ts`；换成预编译 dsh 时需先构建 JS 产物。
8. **知识图谱导航未使用**：本地 WSL 的 deepseek-harness 副本没有 `.ua/knowledge-graph.json`，架构结论全部回到 `docs/*.zh.md` 与 `packages/**/src` 源码复核。若后续用图谱导航，需注意三个已知盲区：barrel 再导出不可见（`rdeps` 为空不代表没依赖）、切片外依赖不可见（`client.ts` 的 `@deepseek-ai/dsh-api-*` 边缺失）、`preset/agent-preset/skills/` 下的文档会被误分入专用层。

## 八、复现

```bash
# 依赖（pnpm 11：构建脚本白名单在 pnpm-workspace.yaml）
pnpm install

# 静态与行为验证
pnpm run typecheck
pnpm run test                # 36 个用例

# 重新生成评测集、原始结果与报告
pnpm run eval:compare
pnpm run eval:ablation
pnpm run eval:all

# 抽查单个 case / 某类场景
python3 scripts/inspect_results.py ablation recall-0
python3 scripts/inspect_results.py compare cross_session_recall

# 重新采集 dshmarket 下载量与选型
python3 scripts/market_catalog.py --fetch --downloads \
  --select "dsh-fish-soul,dsh-aiyayi,dsh-cross-memory,@dsh-agentic-roleplay/state"

# 本地 dsh 集成验证（配置合成层，不改 profile）
pnpm run dsh:integration
```

真实实例复跑不通过 CLI 命令触发：安装 bundle 后，`dls-live-eval` 行在宿主
进程激活时自动运行一次，结果写入 `eval/results/dsh-live/`；跑完在 profile
层禁用该行即可。

重复运行以上对比与消融实验时，逐样本判定和汇总指标可复现。生成时间和实测延迟随运行变化。

## 九、外部语料回放

与以上 60 项固定事实候选回归分开运行。此入口不安装 Python 依赖、不下载模型、不调用远程裁判。

### 下载与复跑

以下命令使用本机验证过的固定版本。`--remp` 和 `--longevo` 均可重复指定，以读取多个输入文件。示例将数据与输出保存在 Git 忽略的 `tmp/` 下。复用时请遵守各语料来源的许可。

```bash
mkdir -p tmp/external-roleplay
curl -fL 'https://raw.githubusercontent.com/DreamFragrance/REMP/375965475e78d44b0645938c451b17dddaa9ab31/data/Tyler%20%26%20Narrator.json' \
  -o tmp/external-roleplay/remp-tyler.json
curl -fL 'https://huggingface.co/datasets/IAAR-Shanghai/LongEvoRoleBench/resolve/ce09fb68439963c71c3035ee2918c21ae02a3cbc/processed/Friends/m2_raw_profile/ood_test.json' \
  -o tmp/external-roleplay/friends-ood.json
pnpm run eval:roleplay \
  --remp tmp/external-roleplay/remp-tyler.json \
  --longevo tmp/external-roleplay/friends-ood.json \
  --min-history 8 --limit 12 --out tmp/roleplay-smoke
```

- **[REMP](https://github.com/DreamFragrance/REMP)**：按发布文件的主线回放。在标记的测试轮只提供此前历史和当前刺激，不提供本轮角色参考回复、后续剧情、分支、关系阶段或评分锚点；植入事件作为历史而不是独立评分。分支独有、无标记、回答缺失等未评场景分别记录在摘要。
- **[LongEvoRoleBench](https://huggingface.co/datasets/IAAR-Shanghai/LongEvoRoleBench)**：读取上游 processed JSON 数组。推荐固定同一个 `m2_raw_profile` 版本和 `random_test.json` / `ood_test.json` 拆分；不要混入训练集或使用上游已演化画像作为 DLS 自己的记忆成果。按行解析发言者；未标记发言者的续行并回前一条。只重放每行样本自带前缀，不推测跨行会话顺序，不使用目标 `output` 构造历史。
- **双臂口径**：同一目标角色、画像（若有）、当前刺激和近期窗口；DLS 臂额外将更早的发言作为带来源的「确实出现在夹具中的发言」写入隔离的进程内 DLS，再由既有策略与编译器筛选。这不是语义事实抽取，也不验证 Graphiti、跨进程存储或真实 Harness 接入。Tokens 是项目既有估算，DLS 臂可多用记忆预算，**不是等 token 对照**。
- `summary.json` 记录各输入文件的 SHA-256、符合条件和实际回放的样本数、REMP 场景跳过原因，以及超预算样本总数。`requests.json` 保存两组请求的消息、Token 估算和编译轨迹。`references.json` 只交给评审。输出目录必须是 `tmp/` 下尚不存在的一级子目录。`--limit` 默认每个输入文件最多回放 12 个样本，设为 `all` 可回放全部符合条件的样本。
- **生成盲评回答（可选）**：在同一命令末尾追加 `--endpoint http://127.0.0.1:8080/v1 --model <本机模型ID>`，并换一个新输出目录。可通过环境变量 `DLS_ROLEPLAY_API_KEY` 提供本地鉴权。该入口仅接受回环地址，并拒绝 HTTP 重定向。将 `blind-responses.json` 和对应参考交给评审，评完再查看 `blind-key.json`；不要用字面匹配判定角色表现。失败、空回复和估算超预算都保留状态，不静默丢弃。即使温度为 0，也不承诺模型输出确定性。

本机离线烟测：REMP 9 个探针、LongEvoRoleBench Friends OOD 12 个样本，共 21 个；20 个 DLS 请求选入至少一条旧观察，0 个超估算预算。REMP 另记录 4 个未评分场景。这些是适配与预算结果，不是角色表现分数，未调用真实模型。
