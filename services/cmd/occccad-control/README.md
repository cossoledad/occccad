# occccad-control

occccad-control 是当前单机开发/调试控制进程。它负责把多个本地可执行文件组织成稳定入口，并实现最小 Geometry Router；它不是生产级 Kubernetes 控制平面。

## 管理的拓扑

```mermaid
flowchart LR
    Browser["CAD Web"] --> App["Application proxy :8080"]
    App --> API["managed occccad-server :18080"]
    API --> Router["Geometry Router :51001"]
    Jobs["managed occccad-jobs"] --> Router
    Router --> G1["Geometry Worker :51100+"]
    Control["Control API :19090"] -.-> API
    Control -.-> Jobs
    Control -.-> G1
```

## 当前职责

- 启动和停止 API、Jobs 与最小数量的 C++ Geometry Worker；
- 在稳定地址代理浏览器流量到托管 API 或外部调试 API；
- 实现 GeometryWorker gRPC 代理，以不可变 Body GeometryId 建立原子 owner 亲和，再按 resident geometry 和 in-flight 负载选 Worker；
- 容量不足或可选 Worker 均忙碌且未达上限时拉起 Worker；只有没有 resident geometry 的额外 Worker 才在空闲超时后缩容；
- 将相对 `OCCCCAD_DATA_DIR` 以 `services/` 为唯一基准解析成绝对路径，并传给 API、Jobs 与所有 Geometry Worker，保证本地 ArtifactReference 指向同一对象；
- Worker 完成请求后探测健康，连续三次失败才驱逐；已确认本地进程退出时立即驱逐，并维持最小副本数；
- 为 API、Jobs、Geometry 提供调试切流。

## 地址与配置

| 变量 | 默认值 | 说明 |
|---|---|---|
| `OCCCCAD_APP_LISTEN` | `0.0.0.0:8080` | 浏览器访问的稳定 HTTP 入口 |
| `OCCCCAD_CONTROL_LISTEN` | `127.0.0.1:19090` | 仅本机管理 API |
| `OCCCCAD_API_INTERNAL_LISTEN` | `127.0.0.1:18080` | 托管 API 内部地址 |
| `OCCCCAD_GEOMETRY_ROUTER_LISTEN` | `127.0.0.1:51001` | gRPC Router 地址 |
| `OCCCCAD_GEOMETRY_WORKER_FIRST_PORT` | `51100` | Worker 起始端口 |
| `OCCCCAD_GEOMETRY_WORKER_MIN` | `1` | 最小 Worker 数 |
| `OCCCCAD_GEOMETRY_WORKER_MAX` | `8` | 最大 Worker 数 |
| `OCCCCAD_GEOMETRY_PER_WORKER` | `2` | 新 GeometryKey 的驻留软调度容量，不是原生计算并行槽数；达到该值时优先选择/拉起其他 Worker，不迁移或删除既有不可变 Body 缓存 |
| `OCCCCAD_GEOMETRY_WORKER_IDLE` | `5m` | 超出最小副本后的空闲回收时间 |
| `OCCCCAD_GEOMETRY_MEMORY_BUDGET_MB` | `4096` | 已采样 Worker 总 RSS 的软预算，用于扩容/支撑预备准入及空闲额外副本回收；范围 1..1048576，不限制最小副本或单次原生峰值 |
| `OCCCCAD_LOG_OUTPUT` | `console` | `console` 共用启动终端，`file` 按服务写入日志目录 |
| `OCCCCAD_LOG_LEVEL` | `info` | Geometry Worker 控制台与文件日志级别 |
| `OCCCCAD_LOG_DIR` | `./logs` | 服务日志目录，相对路径以 `services/` 为基准 |
| `OCCCCAD_SERVER_BIN` | 构建目录中的二进制 | API 可执行文件覆盖 |
| `OCCCCAD_JOBS_BIN` | 构建目录中的二进制 | Jobs 可执行文件覆盖 |
| `OCCCCAD_GEOMETRY_WORKER_BIN` | CMake 构建产物 | Geometry Worker 覆盖 |
| `OCCCCAD_BUILD_TYPE` | `Release` | 选择默认 Worker 构建目录 |

## Control API

管理接口只应绑定环回地址，没有认证，绝不能直接暴露到公网。

| 方法与路径 | 用途 |
|---|---|
| `GET /control/status` | 查看托管进程、Worker 池与调试覆盖 |
| `GET /control/monitoring/snapshot` | 版本化只读监控快照，供 TUI 或后续展示适配器使用 |
| `POST /control/debug/api` | 把应用代理切到请求指定的外部 API |
| `DELETE /control/debug/api` | 恢复托管 API |
| `POST /control/debug/geometry` | 把 Geometry Router 切到外部 Worker |
| `DELETE /control/debug/geometry` | 恢复托管 Worker 池 |
| `POST /control/debug/jobs` | 暂停托管 Jobs，便于独占调试 |
| `DELETE /control/debug/jobs` | 恢复托管 Jobs |

## 运行与边界

```bash
mise run dev --profile release
```

当前未发布开发环境需要丢弃全部服务端数据并从空基线启动时：

```bash
mise run data:reset --yes
mise run dev --profile release
```

重置会删除数据库中固定的 `occcad` schema 与 `OCCCCAD_DATA_DIR` 本地制品/暂存目录；S3 模式还清空当前配置的专用桶全部对象、版本和未完成分片（保留桶），再执行当前迁移。它要求旧的 occccad 进程已经停止，且不能用于已发布或需要保留外部数据的环境。

Router 的 owner 映射不持久化；重启后的第一个 GeometryId 请求会从 Artifact 冷恢复并重新绑定。首次请求在发往 Worker 前完成 owner 预留，所以同一 Body 的并发面查询不会因容量为 1 而分裂；后续请求优先命中 owner，不受普通容量筛选影响。它只管理本机子进程，没有跨主机注册、认证、配额、租户隔离或 Kubernetes 集成。后续部署变更须保持[计算边界约定](../../../docs/architecture/target/system.md#计算制品与安全)。

Geometry Router 的服务端、受管理 Worker 连接和 debug override 连接统一使用 `internal/geometryrpc` 的 128 MiB 发送/接收预算；API/Jobs 使用相同客户端预算。文件经 ArtifactReference 传输，不与 RPC 消息大小上限混用。

大响应定向回归（从 `services/` 执行，不运行浏览器或全量测试）：

```sh
go test ./internal/control -run '^TestGeometryRouterLargeRequestAndMeshResponse$' -count=1
OCCCCAD_GEOMETRY_WORKER_BIN=/absolute/path/occccad_geometry_worker OCCCCAD_TEST_EXCHANGE_STEP='/absolute/path/large-model.step' go test -tags=integration ./internal/control -run '^TestLargeSTEPImportThroughManagedRouter$' -count=1 -v -timeout 15m
```

第二项读取 `.env` 选择实际存储后端，要求样本产生超过 4 MiB 的响应，逐组件记录响应字节数及网格/实体数量；输入为内容寻址对象，可能与业务导入共享，测试不删除源对象。Worker 和计算暂存目录独立，不创建业务文档。

忙碌存活与真实崩溃恢复回归（只需 Worker 和大型 STEP，无数据库）：

```sh
OCCCCAD_GEOMETRY_WORKER_BIN=/absolute/path/occccad_geometry_worker OCCCCAD_TEST_EXCHANGE_STEP=/absolute/path/large-model.step go test -tags=integration ./internal/control -run '^TestGeometryWorkerRemainsHealthyDuringSTEPTransfer$' -count=1 -v -timeout 7m
```

此测试强制单 Worker、驻留容量 100，在 STEP 解析期间交错 Ping 与短 RPC，随后终止测试自己的 Worker 验证恢复。
