# 种子市场 · Seed Market for Gopeed

复刻 BitComet「种子市场」的下载管理扩展：把散落在各处的种子收进一个双栏界面，选中后一键送进 Gopeed 下载。

- 左栏：**种子市场** / **种子存档**
- 市场分五个来源：**我的共享 · 他人共享 · RSS 种子 · DHT 种子 · Tracker 种子**
- 存档：收藏、备注、随时调出磁力链

## 界面

```
┌────┬──────────┬─────────────────────────────────────┐
│市场│ 我的共享 1│ 搜索 / 排序 / 刷新 / 在线搜索        │
│    │ 他人共享 399│ Gopeed 在线 · DHT 未启用 · 显示 50  │
│存档│ RSS 种子 99│                                     │
│    │ DHT 种子 0│ ┌───────────────────────────────┐  │
│设置│Tracker 99│ │ 名称                 下载 存档 │  │
│    │          │ └───────────────────────────────┘  │
└────┴──────────┴─────────────────────────────────────┘
```

## 为什么不是"一个纯插件"

Gopeed 的扩展机制（JavaScrip/goja）在源码层面只有四个触发事件
（`onResolve` / `onStart` / `onError` / `onDone`）、单次执行默认 1 分钟超时，
manifest 里**没有注册界面、侧边栏或页面的字段**，运行时也**没有 UDP socket**。

因此：

| 能力 | 纯插件 | 本项目做法 |
| --- | --- | --- |
| 侧边栏图标 / 二级侧栏 | 做不到 | 独立界面（浏览器/PWA 窗口），视觉沿用 Gopeed 的深色语言 |
| 常驻采集（DHT / 定时 RSS） | 做不到（1 分钟超时、无定时器） | 本地 Node 服务常驻 |
| UDP（DHT 协议） | 做不到 | Node 服务里的 DHT 采集器 |
| 一键下载 | 可以 | 插件 + 服务都调用 Gopeed REST API |

插件保留它真正擅长的部分：**把 `seedmarket://` 指令转给本地服务**，
所以你可以直接在 Gopeed 的「新建任务」里输入指令打开市场。

## 安装

### 1. 准备本地服务

需要 Node.js 20 或更高版本（本机已用 Node 24 验证）。

```bash
git clone https://github.com/ayinos-halumot/gopeed-extension-seedmarket.git
cd gopeed-extension-seedmarket
npm install
```

Windows 双击 **`start.bat`** 即可：自动装依赖、启动服务、打开界面。
其他系统执行 `npm start`，然后访问 <http://127.0.0.1:7788/>。

### 2. 装进 Gopeed

Gopeed → 扩展 → 输入仓库地址 → 安装：

```
https://github.com/ayinos-halumot/gopeed-extension-seedmarket
```

安装后先在扩展目录里跑一次 `start.bat`（它会自动 `npm install` 并启动服务）——
扩展目录一般是 Gopeed 数据目录下的 `extensions/ayinos-halumot@seedmarket/`。

然后在 Gopeed「新建任务」里输入下面任一指令：

| 指令 | 作用 |
| --- | --- |
| `seedmarket://open` | 打开种子市场界面 |
| `seedmarket://search/关键词` | 在线搜索该关键词并打开界面 |
| `seedmarket://t/<infohash>` | 把该种子直接交给 Gopeed 下载 |

> 指令执行后 Gopeed 会生成一个名为「种子市场-已打开.txt」的小任务，那是占位文件，
> 用来让任务正常结束；直接删掉即可，不影响市场。
>
> 如果提示「连不上种子市场服务」，说明本地服务没启动，去扩展目录双击 `start.bat`。

## 五类种子怎么来的

| 栏目 | 来源 | 说明 |
| --- | --- | --- |
| 我的共享 | 本地 `.torrent` 目录 + Gopeed 里已有的 BT 任务 | 设置里可「扫描目录」「从 Gopeed 导入」 |
| 他人共享 | 公共索引（apibay / The Pirate Bay JSON API） | 名称 + 体积 + infohash，等价于别人共享出来的种子清单 |
| RSS 种子 | 任意 RSS/Atom 订阅 | 自动解析 `magnet:` 或 `.torrent` 附件；默认预置蜜柑计划 |
| DHT 种子 | 内置 DHT 采集器（BEP 5） | **需要本机 UDP 出口可用**，见下方限制 |
| Tracker 种子 | 种子的 `announce-list` + HTTP scrape | 带 tracker 的种子会自动归入，并可用 scrape 刷新做种数 |

成人分类（TPB 的 5xx）默认过滤，避免首屏被灌满。

## 已知限制

**DHT 在本机网络下为空是正常的。** 开发环境实测：域名可解析，但
`udp → 8.8.8.8:53` 无响应、DHT bootstrap 节点数恒为 0，即出站 UDP 被阻断。
DHT 采集器代码完整，UDP 可用时打开「设置 → 启用 DHT」即可工作；
状态栏会显示真实节点数，不会伪造数据。

**HTTPS 抓取受网络影响。** 同一环境里 `apibay.org`、`mikanime.tv` 可直连，
`nyaa.si`、`btdig.com`、`1337x.to` 等会被重置或拒绝。所以默认数据源只保留实测可用的，
其余可在设置里自行添加。

**Tracker scrape 只能走 HTTP。** UDP tracker 在 Node 里无法 scrape，属实现边界。

## 目录结构

```
manifest.json          Gopeed 扩展清单
extension/index.js     扩展脚本（seedmarket:// 指令）
icon.png               图标
server/
  index.js             HTTP API + 静态界面
  db.js                node:sqlite 存储（种子 / 存档 / 共享 / 订阅 / tracker）
  torrent.js           .torrent 解析（infohash / 名称 / 体积 / tracker）
  gopeed.js            Gopeed REST 客户端
  indexer.js           后台采集调度
  sources/
    publicIndex.js     公共索引源
    rss.js             RSS 订阅源
    tracker.js         tracker 检测与 scrape
    dht.js             DHT 采集器
    mine.js            我的共享（本地目录 / Gopeed 任务）
web/                   前端（原生 HTML/CSS/JS，无构建）
tools/                 开发辅助脚本
```

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/state` | 全局状态（统计、Gopeed 连通性、DHT） |
| GET | `/api/market?tab=&q=&sort=` | 市场列表 |
| GET/POST/DELETE | `/api/archive` | 存档增删查 |
| GET/POST/DELETE | `/api/shares` | 我的共享 |
| GET/POST/DELETE | `/api/feeds` | RSS 订阅 |
| GET/POST/DELETE | `/api/trackers` | tracker 列表 |
| POST | `/api/download` | 提交磁力给 Gopeed |
| POST | `/api/refresh` | 手动刷新某个源 |
| POST | `/api/dht` | 启停 DHT |

## 数据存放

默认在项目下的 `data/`（已 gitignore）：

```
data/seedmarket.db     SQLite 库
data/torrents/         放你的 .torrent，供「我的共享」扫描
```

可用环境变量 `SEEDMARKET_DATA` 改位置。

## 许可

MIT
