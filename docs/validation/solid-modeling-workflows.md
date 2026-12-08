# 实体建模工程验收

[审计基线](../references/solid-modeling.md)与[CAD 主线](../../plans/cad-core-roadmap.md)定义范围。以下为设计验收用例，执行记录归 build/agent-check/。尺寸以 mm 计。

| 零件及制作顺序 | 设计变更 | 几何、身份与历史断言 |
|---|---|---|
| 斜壁仪表壳。在 XY 建 80×60 底座，拉伸 30；外侧拔模 3°，去顶面向内抽壳 2；另用已有近重合样条开口壳作回归 | 壁厚改 2.5，撤销并重做 | 剩余材料包含于原体；以开口外侧见证和真实差集检查多余材料；截面检查内壁与底部。失败时禁止发布成功制品 |
| 在筋顶高程的草图画跨越两侧壁的筋中心线，朝壳底延伸，厚 2.5；两端贴合斜壁 | 改底座宽和壁角，再编辑筋厚、反向和取消 | 筋根接到底面，两端到新内壁，材料不伸出外壳；平面截取实测厚度，原壳壁保留 |
| 安装法兰上画两排定位中心，用统一规格创建连接孔；在另一组端点建孔。外缘分别做 1×2 与距离 1、角度 30° 的倒角 | 改孔距、规格，交换倒角参照侧 | 核对解析孔径和位置、保留未改孔的持久引用；在垂直于边的剖面测两侧退距／角度 |
| 减速箱毛坯用穿过材料的基准面分割；在一侧加工维修孔，另一侧保留。另在完整外壁上分面，再只对一区域拔模 | 平移分割面；移动到体外检验失败；撤销后重开 | 分割前后总体积守恒，两侧公共截面相合，下游孔所属 Body 稳定；单纯分面体积不变，分面可独立选取 |
| 对称支架先作有限凸台和根部修饰，再分别用生成工具、净材料范围和整个阶段镜像；另设到斜面的切除并在成员处重执行 | 改凸台半径、斜面高度及阵列数量 | 核对实际选源、材料差、稳定槽位及确切终止边界；取消不推进 Head，重开与冷算均保留定义 |

每项从正式工作台创建和编辑，以 Router/Worker 返回的 BREP、Naming 和模型判定。预览、取消、提交、上游改参、失效修复、Undo/Redo、重开和冷重建分别留证。浏览器拾取与几何正确性分别记录。

## 自动化样件与判据

真实 Router 场景 `TestEngineeringFlangeThroughRouter` 从 40×40×10 毛坯开始，以正式命令提交、再读取 Body 制品测体积。每个分支独立建件，使任一失败都可定位。

| 分支 | 尺寸或操作 | 预期 |
|---|---|---|
| StandardHole | 在构造线起点与圆心各打一个贯穿孔，M4 改 M6 | 切削体积从 20π×2.25² 变为 20π×3.3² mm³ |
| Rib / DraftedRib | 平面底上的 20×2×6 筋；另作深 6、内宽从 20 到 26 的方形斜壁凹槽，从筋顶到槽底裁切跨壳线链 | 分别新增 240 和 176 mm³，槽内筋宽随深度变化 |
| SplitFace | 用 YZ 面分割毛坯顶面 | 材料仍为 16 000 mm³，正负两侧各能按 Feature 和稳定输出槽取得面；在负侧建草图，平移分面 5 mm 后支撑继续有效 |
| TwoDistances / DistanceAngle | 长 40 的边作 1×2 或 1 mm、30° 倒角 | 分别去除 40 和 20 tan(30°) mm³，侧壁上的新顶点退距分别为 2 mm 和 tan(30°) mm |

工作台场景 `flange asymmetric chamfer` 用视区预选边和邻面，核对预览期间 Head、提交后的参照、模式和切除量。复制使用 `TestLoftReplicationAndMirrorLifecycleThroughRouter` 与 `TestPatternReexecutionPerMemberTerminationRepairAndIdentity` 检查真实成员及引用。

工作台 `rib workbench picks` 从视区选择中心线，保存并重新打开改筋厚；`split a flange face` 从树选分割平面，再从视区选线端点和圆心，提交 M4 贯穿孔并核对成品体积。`GearboxPlanePartitionKeepsSignedSides` 在内核验证平移分割平面后的两侧体积、同一公共面、外移及相切拒绝。`TestGearboxSplitThroughRouter` 用 80×60×30 箱体毛坯验证业务身份。分型面位于 X=25，原 Body 保留正侧时两件分别为 99 000 和 45 000 mm³。将面移到 X=35，翻转保留侧，重开并分别选取两个 Body 的真实截面。两侧各钻一个 Ø4 贯穿孔后将面移回 X=28，两件材料分别为 50 400 − 120π 和 93 600 − 120π mm³。该流程还覆盖撤销、重做、抑制、恢复、拒绝相切预览以及失败预览期间 Head 保持原值。

## 连续圆角与整面修饰

| 样件 | 几何与流程判据 | 执行入口 |
|---|---|---|
| 64×37×16 箱盖，先加工顶面四条边，再按同半径加工一条立边 | 在旋转、平移后的毛坯上分别取 0.6、1、2.5 mm 半径。与一次加工五边的参考实体作双向材料差；交角应出现一个指定半径的球面，旧四条圆角的面和新边生成面均应有后继 | 原生单测 `HousingLidRimAndUprightMatchJointRollingBall` |
| 外半径 10、孔半径 4、高 12 的轴承座，选整个端面圆角或倒角 | 外缘及孔口同时加工。恒半径 r 的解析去料为 28π(1−π/4)r²，等距倒角 d 的去料为 14πd²，单位 mm³。保存一个端面引用，半径从 1 改为 1.5 后检查撤销、重做和重开。再选外圆柱面，仅余一个折边可加工，同时检验光滑过渡和周期接缝的过滤 | Router/Worker `TestBearingSeatWholeFaceDressingThroughRouter`；浏览器 `bearing seat rounds a whole mounting face` 检查点面、提交和重新编辑 |

外壁沉孔的历史回归 `TestEngineeringHoleOnShellOuterWallThroughRouter` 在 30 mm 箱体抽壳后于外壁开沉孔，将壁厚从 1 改为 2 mm。检查支撑面、Undo/Redo 和重开的几何身份，并对冷重建的 BREP 与 Naming 摘要逐一比对。

## 本轮执行边界

- 真实 Router/Worker 已通过上述六个法兰分支，包括标准孔改规格与 Undo/Redo、斜壁筋、分面平移后下游草图支撑，以及倒角侧壁顶点位置。放样镜像与成员位置重执行回归也已通过。
- 真实浏览器已通过筋的创建与改厚、分面后端点和圆心标准孔、非对称倒角、既有等距倒角与工程孔组，以及显式选方向后的阵列重执行。减速箱工作台场景在提交前检查两份显示几何和原 Head，重开后翻转保留侧，按原有两个 Body ID 复核体积。
- 偏置矩形到较大圆的直纹放样，分别以 0.5、1、2 mm 抽壳，旋转、平移后再检 1 mm。核对开口、料内／料外见证、原外壁身份、冷重建和显示网格。原生用例为 `ShellOffsetRectangleToLargerCircle`、`ShellWallBranchesPreserveOuterTopologyOnLoft`。
- 带孔方形端盖选整个端面，验证外四边与内孔口同时倒角。分别用等距和双距离，按方台与圆台计算去除体积。原生用例为 `FaceChamferIncludesInnerAndOuterWires`。工作台用例 `incomplete features stay idle` 同时监听真实预览请求。
- 加工定位座时，用草图点和空间基准点构造中心线，以线上点定位盲孔并收束另一 Body 的放样。该中心线也作为套筒的旋转轴、螺栓孔的钻孔轴及圆周阵列轴；复核各 Body 的解析体积。工作台用例为 `a sketch drives a wire point`。

## 跨特征工程样件

| 工况 | 改参与判据 | 执行入口 |
|---|---|---|
| 斜壁孔口镜像 | 到下一面的圆切除穿过不同高度的楔形毛坯，镜像侧重新终止并加工 0.25 mm 孔口倒角。核对楔形毛坯、两个不同长度圆孔和两个倒角的净体积，以及冷重建命名摘要 | `PatternReexecutesCutAndChamferOnMirroredSlopedStock` |
| 两块配钻板 | 7 mm 与 20 mm 厚的板共用孔口和切除配方。第二块改为 24 mm，检查两块的孔深、倒角和实际剩余体积 | `TestCrossFeatureReexecutionUsesEachSelectedStock` |
| 二维定位块 | 4×2×3 mm 定位块作 2×2 阵列，分别生成三个 24 mm³ 的 Body。跳过第二行首槽、撤销、重做；改为两目标合并，两个原 Body 应分别为 96 和 112 mm³。重开后强制冷预览第二目标；在恢复的独立块上单独倒角，再次跳过并撤销，检查下游诊断与倒角体积 | `TestCrossFeatureFixturePatternOutputs`；工作台 `grid locators preview all output bodies` |
| 分度夹具 | 圆轨迹四等分后跳过对径槽，核对保留两槽真实顶点。在路径工序之前插入点表阵列，用空间原点和草图点定位第 7 槽，核对工序顺序、坐标与最终体积。另一组定位块跟随点表，再改为参考圆轨迹；反向后用具体槽位的顶点检查联动 | `TestCrossFeaturePathPointTableAndHistory` |

## 复杂形状与复用样件

| 零件和操作 | 可重复的判据 | 验证入口 |
|---|---|---|
| 中空渐扩流道。两站相距 30 mm，外半径 5、10 mm，内半径 3、6 mm。比较逐站绑定内外轮廓的一步工序，与外侧使用姿态导向、内侧沿同一脊线切除的两步工序 | 净体积等于两截锥体积差；把末端内半径改为 5 mm，撤销、重做、重开分别恢复相应体积和同一 Body | Router `TestGuidedHollowDuctThroughRouter`；单工序带内孔版本 `TestHollowLoftLoopBindingThroughRouter`，内核 `HollowReducerPreservesPassageAndColdNaming` |
| 导入铸件。30×20×10 mm 毛坯带圆柱凸台，删凸台修复安装面，再把安装面换到倾斜基准 | 修补后 6000 mm³，换面后 4980 mm³；对比恒半径与中点变半径边，检查独立脱模方向及无效方向诊断 | 原生 BREP `ImportedCastingHealReplaceDraftAndVariableRounds`，实际命令改参 `TestFinishMountingSeatThroughRouter` |
| 螺旋槽轴。在参考圆创建螺旋线，沿线扫掠切槽，再在半径 10 mm 圆柱上包覆 6×4 mm 标记并径向刻深 1 mm | 螺旋切槽沿轴去料；包覆去料量 22.8 mm³，裁切边保留草图来源 | 原生 `CylindricalWrapAndHelicalShaft`、Router 包覆深度改参 `TestCylindricalEngravingThroughRouter`；浏览器 `helical shaft path and variable section solid use exact workbench previews` 检查螺旋线、截面选择、预览与提交 |
| 可复用隔套和垫块。把草图与拉伸放到另一基准面坐标，独立修改尺寸 | 半径 4/2 mm、长 6 mm 隔套随新草图半径改参，撤销一次放置同时移除草图和拉伸。跨零件导出、导入 8×5 mm 轮廓并拉伸 6 mm，得到 240 mm³ | Router `TestPortableProfileTemplateThroughRouter`；浏览器 `profile template exports a pad and places an editable copy in another Part` |

## 抑制、分割与冷重建

| 工程操作 | 判据 | 回归入口 |
|---|---|---|
| 40 mm 拉伸接 1 mm 单边圆角与倒角，改长至 50 mm 后抑制拉伸 | 圆角失去原边，后续倒角受阻。两入口显示相同影响，取消保持 Head；确认后只有显示回退，撤销与重做恢复对应状态 | `TestSuppressionImpactAndComponentPartition/suppression`、浏览器 `editor and tree preview the same suppression impact` |
| 两根分离矩形毛坯共属一个 Body，以面指定其中一根分割；再用 U 形叉架测试两个截面的合并 | 矩形样件原 Body 剩余 10000 mm³，另一侧 2000 mm³。叉臂截面随平面移动保持唯一解析，合并后原截面需要重选，撤销恢复引用 | `TestSuppressionImpactAndComponentPartition/partition`、`/fork`、浏览器 `multi-component split` |
| 跨 Body 分区布尔接倒角、圆角，用原布尔阶段上未变的平面建草图 | 检查冷重建、正常提交和撤销重做的实体数、体积、BREP/Naming 内容摘要、原面解析和草图支撑；删除 Body 再撤销另核对稳定身份与冻结内容 | `TestBooleanResultRegionsLifecycleThroughRouter`、`TestMultiBodyIndependentGeometryAndHistory` |
