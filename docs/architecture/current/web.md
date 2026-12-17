# Web 工作台

React 工作台以文档和编辑会话组织交互。TanStack Query 管理服务端数据，Zustand 管理临时 UI 状态，Three.js 负责显示与拾取。模型修改经版本化命令进入服务端。正式 API 与 Mock API 在 Vite 构建入口选择。[Web 模块](../../../web/apps/cad/README.md)

## 命令、预览与提交

工程图命令行提示当前步骤和可用选项，局部输入错误保留在编辑位置。零件的[特征反馈](../../../web/apps/cad/src/features/workbench/use-feature-dialog-feedback.ts)在表单失焦或确认后显示参数错误，服务端失败仍走带诊断和重试入口的工作台通知。普通成功预览由图形表达。[草图修复](../../../web/apps/cad/src/features/workbench/sketch-repair.tsx)与[工程图更新](drawing.md#更新与断连)共用三种对比模式。修复明细可展开，阻止求解和影响下游的错误仍直接显示。装配约束计算未完成但允许保存定义时，确认按钮显示“保存为待更新”。共享参数更新仍需用户显式接受。只读、历史和提交结果未核实的状态不能由成功提示代替。

工具带、搜索和上下文菜单由同一命令目录投影。工作台根据文档、目标对象、当前选区和编辑状态启用命令。启动时将兼容的已有选区带入相应角色，用户可以继续从视区或树选择、更换和清除输入。候选归发起它的会话、Revision 和输入代次所有。确认采用匹配候选，取消和过期响应不能推进 Head。[文档与命令框架](document-command-framework.md) · [表单与拾取](../../guides/workbench.md#命令表单与拾取)

## 场景、编辑与选择

- 根 Product 或 Part 提供显示场景。编辑目标包含所属文档及 occurrence 路径。草图、特征和装配工具各自管理输入，退出后恢复浏览上下文。[编辑会话](product-edit-context.md)
- 树与视区投影同一语义选择。局部网格编号只定位当前快照的图元，跨版本引用须使用 PersistentSelection。多实例共享几何，位姿与实例高亮由显示层管理。[语义树](semantic-tree.md) · [显示与过滤](model-display.md)
- 视口按几何键加载 GLB，按对象和场景状态更新外观、选择和预览。参考几何、自然边线与曲面材质共享相机和深度约定。[几何制品](geometry-representations.md) · [自然边线](natural-edges.md) · [对象属性与全局选项](object-scene-properties.md)
- 导航、缩放、投影切换和草图平面相机沿用同一控制器。拖动装配使用独立交互 Session，机构使用已接受的构型与冻结回放。[相机导航](../../../web/apps/cad/src/cad/navigation/README.md) · [装配操纵](product-assembly.md#连续操纵) · [机构研究](kinematics-dmu.md)

## Product 内部分屏

在结构树对零件实例或子产品选择“在分屏中查看”。[分屏控件](../../../web/apps/cad/src/viewport/partition-controls.tsx)支持一主一副、左右或上下排列、拖动分隔条、最大化和还原。点击副窗标题通过已有编辑会话激活目标，固定版本不提供激活。切换导航焦点不修改编辑目标。关闭分屏保留主窗及已接受的编辑。实例路径的宿主、各段实例和引用文档决定观察对象，替换或删除后不会按同名节点重连。

[视口引擎](../../../web/apps/cad/src/viewport/cad-viewport-engine.ts)在单个 WebGL 上下文内按[窗口矩形](../../../web/apps/cad/src/viewport/viewport-partition.ts)分别设置 viewport 和 scissor。副窗只显示所选路径下的场景对象，复用同一批已接纳的几何、BVH 和拓扑索引。相机和导航中心分开，输入由一个 InputManager 分发，尺寸与拾取使用各窗 CSS 像素。两窗共用工具、语义选集、场景外观和事务，操作提示及导航控件跟随活动窗口。截图记录整个画布。分屏和独立打开文档的入口各自保留。

[显示仓库](../../../web/apps/cad/src/cad/visual/visual-repository.ts)在工作台生命周期内按消费者保留显示工作集。新帧先申领，换帧或关闭后释放，未完成的同键下载到最后一个消费者退出才取消。统计只按去重的底层数组计入显示缓冲，不包含全部 JS 堆、Worker、驱动分配或显存。分屏仍有第二遍绘制成本，单个超大制品仍需满足现有装载预算。

[共用二维视口和工程图手势](drawing.md#二维操作)覆盖主画板、更新比较和临时截面。

## 文档浏览与创建

文档中心管理文件夹、分页、筛选、预览和显式多选。浏览器前进/后退恢复对应页面，工作台内的编辑状态由会话持有。缩略图的读取受文档权限和真实显示依赖约束。对象属性用于查看来源与值，修改由正式对象命令执行。[文档中心与截图](../../guides/model-showcase.md)

## 验证与限制

运行 `mise run check --scope web` 检查命令、工具状态和数据投影。树与视区联动、键鼠导航、遮挡、取消和预览确认需要实际浏览器。树行虚拟化仍需完整节点索引。大场景应分别测量选择索引、React 更新、制品解码与 GPU 绘制。[显示验证](../../validation/README.md#工作台与显示) · [图标指南](../../guides/cad-icons.md)
