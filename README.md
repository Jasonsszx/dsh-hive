# Hive 蜂群协作台

把 `Swarm.html` 原型和《智能体蜂群协作系统产品需求说明书》的核心流程，做成一个可在 DeepSeek Harness（DSH）左侧栏打开的本地插件。

> 这是一个**本地单工作区原型**，用于演示和日常小团队协作，不是生产协作系统。详见文末「边界」。

## 有什么

- **指挥中心（0.2 预览）**：打开 Hive 默认进入。选中任务流可查看验收进度、等待依赖、关联失败会话和任务交接，点节点追踪最上游未完成项，点实例筛选事件。蓝色节点表示看板执行状态，不等同于真实 Agent 正在运行。派发沿用原有确认窗口，重新派发是新请求，不会停止旧实例。
- **运行数据**：指挥中心可见时，每轮读取后约 5 秒刷新，取所选主会话同目录中最多 12 个子会话，优先 live。只把 live 且存在未结束轮次的实例计入运行中。指定任务流时仅统计手动关联的实例；耗时是最近轮次，Token 为可用会话记录累计，不含继承事件，不代表本任务独占用量。暂停滚动仅冻结事件列表，不暂停 Agent。无主会话时仍能查看任务板数据。
- **共享任务板**：看板与列表双视图；按编号/标题搜索、按认领专家和状态筛选。列内计数随筛选变化，顶部进度始终是工作区全量。
- **任务流面板**：用有向无环图展示任务之间的依赖关系，同一任务流的任务用虚线框圈在一起，可并存与交叉；支持新建/编辑/删除任务流、按任务流筛选、给任务流加任务。任务的「前置依赖」在登记任务时可多选，未完成前该任务不可被认领（`canClaim=false`，认领接口返回 `CONFLICT`）；依赖成环或引用不存在的任务会被拒绝。任务流列表里的「蜂群模式」会把该任务流派发给主对话：在动作路由中打开 DSH 的 Agent Teams 模式（`agentTeams.setEnabled`）并把任务流提示词队列发送到该会话。
- **任务生命周期**：登记 → 待认领 → 执行中 → 待验收 → 已验收。支持模拟专家认领、追加执行记录、提交成果、退回修改、验收通过、刷新心跳，以及管理员填写原因后释放执行中任务。
- **Agent 中心**（参考 WorkBuddy 的「专家」设计）：每个 Agent 可配置：
  - 基本信息：名称、职称/角色、分类、标签、**什么时候唤起这个 Agent**、**这个 Agent 可以做什么**
  - 能力与知识库：**Skills**、**MCPs** 多选，**知识库**说明与条目清单
  - 系统提示词：预设模板 + 自定义
  - 使用方式：搜索（名称/职称/标签/简介）、查看详情、编辑、删除（软删除）
  - 预置模板：WorkBuddy 风格模板，可「用此模板创建」
  - 变更记录：新增 / 更新 / 删除等都会写入事件流，配置版本 vN 可追溯
  - 旧数据兼容：升级前的 Agent 记录会自动补齐新字段，不丢历史
- **能力配置**：卡片上的能力标签悬停可看描述和版本；编辑生成新版本，认领时写入当时的角色、提示词和能力快照。
- **Skill 中心**：读取所选主会话的 DSH 预设及项目技能（无主会话时用蜂群预设），并扫描本机 Agents、Codex、Claude、WorkBuddy、CC Switch 等技能目录及常用插件缓存。相同名称、相同正文的副本合并显示，旧版示例不计入目录。可按来源筛选、刷新、只读查看，或在 Agent 中心绑定。对已认领且未验收的任务，派发前的提示词会按认领快照引用已注册技能名或本地文件路径，不会自动安装、执行脚本或保证第三方依赖可用。禁止模型调用的项仅供查看。
- **认领清单**：从 Agent 卡片进入会自动带出该成员的认领历史，可再按状态和关键词组合筛选。
- **子智能体会话**：打开任务详情后，会通过 DSH 的 `sessionQuery` 读取本机真实的子智能体会话（标题、时间、摘要与对话内容）。默认优先显示已关联或任务编号/标题出现在首条指令中的会话；没有直接匹配时，自动显示本机最近一条并明确提示。可逐条「查看会话」「关联到任务」或「在 DSH 打开」。对话区不展示模型私有推理、系统/开发者提示，也会过滤 `<system-reminder>` 噪音；工具调用与结果折叠显示。
- **完整上下文**：任务详情显示四个里程碑时间、当前/最近一次提交、认领配置快照，以及按轮次分组的事件时间线（每页 50 条，可加载更多）。
- **本地持久化与同步**：所有修改写入本机 JSON 文件；页面每 3 秒静默同步，显示上次同步时间；同步中断时保留已显示数据并提供重试入口。

## 怎么打开

安装并启用后，在 DSH 左侧栏点 **蜂群协作台**（多边形蜂巢图标，面板 id 为 `hive`）。首次打开会读到 11 项示例任务和 5 位示例专家。

- 看板顶部「登记任务」：新增任务（可选择所属任务流和前置依赖）。
- 任务流面板右上角「新建任务流」：创建任务流；任务流卡片上可「蜂群模式」「编辑」「加任务」「删除」。「蜂群模式」会打开一个带「蜂群模式」preset 的新会话并填好任务流提示词，也可以直接点弹窗里的「开启蜂群模式并派发」在当前会话打开 Agent Teams。
- Agent 中心右上角「创建 Agent」：配置成员；「预置模板」：从模板复制一份自己的 Agent。
- Agent 卡片：点击查看详情，「编辑」进入配置；「已认领 · 未验收 →」进入认领清单。
- 在看板、任务流面板或认领清单点击任意任务：打开任务详情。
- 「重置演示」：用示例数据覆盖当前工作区（有二次确认）。

任务详情里，「模拟 Agent 自主认领」下拉框用于选择执行身份；这是原型的本地演示方式。

## 安装

把本仓库作为本地插件包放进 DSH 的 desktop profile：

```text
<DSH profile>/node_modules/@local/dsh-hive/
```

然后在 profile 的 `cordis.patch.yml` 中加入（或确认已有）：

```yaml
- insert:
    - id: hive
      name: '@local/dsh-hive'
```

重启并刷新 DSH 页面即可在左侧栏看到「蜂群协作台」。也可以复制 `cordis.patch.yml` 的写法，用 `plugin_manager` 以本地包方式安装。

插件自带的 `cordis.patch.yml` 还声明了一个 agent preset **蜂群模式**（`id: swarm`，order 5），和标准 / PTC / 极简 / 创造模式一样会出现在新建会话的「模式」下拉里。`agentTeams` 是宿主级单例服务（由 `dsh-base` 注册），preset 里不能重复声明 `agent-team`（会被审计判为服务泄漏并拒绝挂载），所以 preset 只挂 `tool-agent-team` 暴露团队工具；`index.js` 监听 `agent/created`，当会话的 preset 是 `swarm` 时调用 `agentTeams.setEnabled(agent, true)` 开启 Team 模式，主 Agent 就能用 `team_task_create` 等工具把任务分给蜂群成员。

## 数据与配置

默认数据目录：`$DSH_HOME/storages/hive`，文件为 `workspace.json`。默认在首次运行时载入示例数据。

可在 profile 的 `cordis.patch.yml` 中覆盖 Hive 行配置：

```yaml
- id: hive
  config:
    dataDir: D:/data/hive
    seedDemo: false
```

- `dataDir`：自定义数据目录（绝对路径）。留空则使用上面的默认目录。
- `skillDirs`：可追加可信技能根目录（绝对路径数组）。仅扫描指定根目录，不遍历整盘。支持嵌套 `SKILL.md` 和根目录下带名称、描述的 Markdown 技能；扫描上限 24 层、2 万目录、每文件 1 MiB。可访问协作台的用户能查看技能内容和路径。
- `seedDemo`：首次没有数据文件时是否载入示例任务与专家，默认 `true`。已有数据文件时不会覆盖。

插件不调用外网服务；页面只访问本机的 `/__dsh-hive/*` 路由。这些路由要求 DSH 已认证的浏览器会话，写操作还要带跨站请求无法伪造的自定义请求头。

### 路由

| 路由 | 作用 |
| --- | --- |
| `GET /__dsh-hive/snapshot` | 任务板 + 专家列表 + 目录（分类、头像、预置专家等） |
| `GET /__dsh-hive/skills?rootSessionId=...` | DSH 与本机技能摘要；`refresh=1` 重新扫描，`id` 按目录 ID 读取正文 |
| `GET /__dsh-hive/task?id=H-125&limit=50&afterSeq=0` | 单个任务与分页事件 |
| `GET /__dsh-hive/agent?id=agt_atlas` | 单个专家详情、使用统计与变更记录 |
| `GET /__dsh-hive/subagents?taskId=H-122&rootSessionId=...` | 主会话同工作目录的 DSH 子智能体会话 |
| `GET /__dsh-hive/session?id=...&rootSessionId=...` | 同工作目录的子智能体会话正文 |
| `GET /__dsh-hive/monitor?rootSessionId=...` | 同工作目录子会话的轮次状态、用量与脱敏事件摘要 |
| `POST /__dsh-hive/action` | 任务/专家生命周期写操作 |

写操作类型：`task.create`、`task.claim`、`task.append`、`task.submit`、`task.accept`、`task.return`、`task.release`、`task.heartbeat`、`task.linkSession`、`task.unlinkSession`、`flow.create`、`flow.update`、`flow.delete`、`flow.confirm`、`agent.create`、`agent.update`、`agent.pin`、`agent.delete`、`demo.reset`。`task.create` 可带 `flowId` 与 `dependsOn`（任务编号数组）。关联和取消关联都要传 `rootSessionId` 与 `sessionId`。

`flow.confirm` 必须提供顶层 `requestId` 和 `payload` 中的任务流 `id`、目标主会话 `sessionId`、非空 `prompt`。不会自动选择其他会话。发送前持久化请求标识，收到入队确认后才标记已派发。重试时保留相同参数和标识；若提示结果未知，请先检查目标会话，重新打开窗口会生成新请求。重置演示会清空请求历史。

## 这一版的边界

这是面向「本地单工作区原型」的交付，覆盖了 PRD 首版的界面、状态机、校验、配置版本和事件留痕；以下上线要求**尚未**实现，不应把它当作生产协作系统：

- 认领身份由面板选择，是模拟调用；认领/提交不会自动启动、续聊或结束一个真实子智能体。子智能体会话只读取本机 DSH 已有的记录；关联是任务上的手动标记，不是执行因果。
- 现在还没有把「我的专家」直接写成 DSH / WorkBuddy 的 `expert.yaml` 或 Agent Preset；专家档案与 DSH 运行时是两套配置，后续可做导出/同步。
- 子智能体列表、正文与关联按所选主会话的工作目录精确过滤（最多最近 12 个及同目录已关联项）。无法确定目录时不展示。不同工作树或子目录不合并。「匹配任务」仅为提示。任务板仍为共享单工作区，目录过滤不是多用户权限隔离。
- 没有接入 DSH Agent 运行时、真实登录身份或跨用户权限。
- 单机单进程、单工作区。读写通过本地文件串行完成；没有服务端事务、跨进程锁或生产级并发保证。
- 交付物目前是文本；没有文件上传/下载与附件版本。
- 未做敏感信息自动脱敏，也没有数据保留期与自动清理。请不要在任务、提示词或记录里填写密钥、令牌等秘密。
- 详情时间线用 `limit` 分页，但没有实现按最后序号断线补取、去重和事件缺口告警；同步中断时页面会保留最后一次成功的数据并提示重试。
- 失联提示按 5 分钟无心跳计算（追加记录、认领、退回、刷新心跳会更新心跳）；没有后台定时任务。

## 已知限制

- 专家档案与 DSH 运行时的 Agent Preset / WorkBuddy 的 `expert.yaml` 尚未互通，目前只保存在 `workspace.json`。
- 预置模板目前固定 6 位，保存在 `lib/store.js` 的 `BUILTIN_EXPERTS`；「用此模板创建」会按模板字段复制成自己的 Agent。
- 创建/编辑 Agent 不会真的启动一个子智能体；真正的子智能体仍需在 DSH 对话里用 subagent 工具派发。
- 任务流的「蜂群模式」按钮调用 DSH 的 `agentTeams.setEnabled` 开启当前主会话的 Agent Teams 模式，并通过 `sessionController.prompt` 把任务流提示词以队列方式发到该会话；主会话中任务登记到共享任务板后，仍需在 DSH 里由主 Agent 通过 `team_task_create` 等工具派发任务给蜂群成员。
- 本插件不调用任何外网服务，也不做账号与权限体系。

## 开发

```sh
node --test test/store.test.mjs test/routes.test.mjs test/sessions.test.mjs test/flow.test.mjs
node --check index.js
node --check lib/store.js
node --check lib/routes.js
node --check client.js
```
需要 Node.js >= 22.19。若测试运行器在当前环境无法 spawn 子进程（例如受限沙箱），可用：

```sh
node --test --test-isolation=none test/*.test.mjs
```

测试覆盖：示例数据统计、表单校验与幂等、认领冲突与快照、追加/提交/退回/重提/验收、编辑版本与旧快照不变、删除拦截与软删除、释放与新一轮认领、事件分页、心跳、重启后持久化、重置演示、空工作区 0%；Agent 档案字段（含何时唤起、可以做什么、知识库）与校验、Agent 详情与变更记录、旧数据归一化；以及子智能体会话过滤/匹配、私有推理与系统提醒排除、仅允许关联 `origin: subagent` 的会话、会话关联/取消关联的版本与持久化。

## 目录

| 文件 | 作用 |
| --- | --- |
| `index.js` | DSH Host 插件入口；设置数据目录并注册 `/__dsh-hive` 路由 |
| `lib/store.js` | 本地持久化状态机（任务、专家、事件、校验、预置专家目录） |
| `lib/routes.js` | 同源只读资源与写入路由 |
| `lib/session-bridge.js` | 通过 `sessionQuery` 读取子智能体会话并整理为可展示的对话 |
| `client.js` | 浏览器端面板（React，无外部依赖） |
| `cordis.patch.yml` | 向 DSH profile 插入 `hive` 插件行 |
| `locale/`、`icon.svg` | 插件管理页显示元数据与图标 |

设计输入来自用户提供的 `Swarm.html` 与 `PRD.md`（V1.1 评审稿）；原型视觉采用其深绿主色、浅色卡片、数字概览与时间线结构，控件表面与文字颜色改用 DSH 主题令牌以适配明暗主题。Agent 中心的结构参考 WorkBuddy 的「专家」：技能与工具链、知识库与系统提示词。

## License

MIT
