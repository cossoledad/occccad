# 曲面填充的精度与候选选择

本页先记录两个 STEP 样件的分阶段基线。[多边闭环与原生拉伸边](#多边闭环与原生拉伸边)记录第三个实际案例、按几何选择参数域的决策、独立验证集与能力边界。

旧样件用 `tests/test.data/issue-4-fill.step` 的四条边。新样件用 `tests/test.data/fill-four-splines.step` 的 Curve.3–6。两者均请求 G0。以下数据来自本机 release、OCCT 7.9.1；误差单位为 mm。曲线顺序为测试从第一条选中边沿闭环遍历的顺序。

| 量 | 旧样件 | 新样件 |
|---|---:|---:|
| 最大相邻端点间隙 | 5.75e-10 | 0 |
| 原 GeomPlate 求解器 G0Error | 0.019214 | 0.0001942 |
| 沿边采样，3D 原曲线到 Plate | 0.019355 | 0.0001957 |
| 沿边采样，Plate 到逼近 B-spline | 0.592075 | 0.0065425 |
| OCCT ApproxError，整个参数域 | 4.73317 | 0.0274837 |
| 原路径最终四条边 | 0.327748 / 0.143008 / 0.619762 / 0.574354 | 0.00657502 / 0.00279137 / 0.000130445 / 0.00452463 |
| 新路径最终四条边 | 4.63e-13 / 4.81e-10 / 1.05e-12 / 5.75e-10 | 7.33e-15 / 1.08e-14 / 3.79e-15 / 7.16e-15 |

新样件闭环成立。Plate 的 G0 残差已经高于内部目标 1e-5，但仍低于原最终上限 0.006296637。最先越过该上限的是 Plate 到 B-spline 的边界逼近。OCCT 用该转换后的曲面和参数曲线构边，最终沿边检查重现 0.00657502。两阶段采样各用每边 129 个同参数点；最终偏差使用 GeomLib 对整个参数区间求极值。各行最大值可能位于不同参数，不能相加。

## 候选与决定

旧样件有两条直端边，已具备直接构造直纹面的条件。调整候选顺序便可跳过通用板面求解。新样件的四条边都是样条，选用四边插值与原曲线裁边。它复用既有生成历史，将每条源边唯一映到结果边。以下是新样件的对照，曲率观察量为裁剪面内部 17×17 个 UV 网格点上相邻主曲率的最大变化率，单位 mm⁻²。它用于识别局部波动，对采样和参数化敏感。

| 候选 | 最差逐边偏差 mm | 曲率变化率 | 内核耗时 |
|---|---:|---:|---:|
| 原 GeomPlate，每边 15 个约束点、最高 8 次、最多 16 段 | 0.00657502 | 0.235 | 约 22 ms |
| 加密 GeomPlate，每边 31 个约束点、最高 10 次、最多 32 段 | 0.00142264 | 0.240 | 约 101 ms |
| OCCT 四边 Stretch 初始控制网 | 1.13e-14 | 2.13 | 约 2.2 ms |
| 以 Greville 系数线性混合边界 | 1.09e-14 | 7.48 | 约 2.3 ms |
| 固定投影，按投影邻点距离松弛内部高度 | 1.08e-14 | 0.255 | 约 2.2 ms |

采用最后一项。它保留四边，内部高度松弛最多 48 轮，边界和控制网的投影固定。对投影导数控制区间同时检验两个对角分量和行列式的符号，必要时细分矩形。近零或计算预算内无法判定时放弃该候选。该充分条件仅用于受限的非有理多项式四边面；任意形状仍走通用路径。给所有 XYZ 控制点做膜松弛、直接使用 OCCT CoonsStyle，在新样件上均未通过直接构造的门禁。加密 Plate 虽能通过原上限，其边界逼近和耗时不如高度松弛候选。保留原预算，并用边长、来源精度和近接边净距进一步限制修复。

旧样件原通用构造约 33 ms，直接直纹构造约 1.7 ms，最终四条边均通过。以上为单进程小样本；Plate 耗时测 Build，直接路径耗时含边界与 BREP 验证。真实 Router 的一次预览、带 previewId 提交和冷预览分别约为旧件 230 / 16 / 294 ms、新件 67 / 16 / 128 ms。原始文档在本机应用的 Chromium 只读预览也生成了一面四边，操作前后版本相同。

## 多边闭环与原生拉伸边

Part.7 的三条 G0 边来自插值样条的拉伸起始边、沿 X 的生成直边和独立对角线。原记录在端点闭合后报告 0.0468842 mm，原接纳上限 0.01 mm。按三点重新插值，在 OCCT 7.9.1 上分别运行板面求解、样条逼近和最终裁剪，得到相同失效阶段。表中两列采样值各用 129 站，最终值检查每条完整曲线。上文两个 STEP 用同一测量方法。

| 每边约束数 / 最高次数 / 最大分段 | 原始边至 Plate 最大采样偏差 mm | Plate 至 B-spline 沿边最大采样偏差 mm | 最终最大偏差 mm | Build 单次 ms |
|---|---:|---:|---:|---:|
| 15 / 8 / 16 | 0.00029768 | 0.04636966 | 0.04688419 | 28 |
| 31 / 8 / 16 | 0.00001631 | 0.04238290 | 0.04301021 | 30 |
| 15 / 10 / 32 | 0.00029768 | 0.00984137 | 0.01192894 | 103 |
| 31 / 10 / 32 | 0.00001631 | 0.00685958 | 0.00628341 | 130 |
| 63 / 10 / 32 | 0.00000938 | 0.00710255 | 0.00653115 | 132 |

### 构造和验收

三个模型都有可用的单面表示。原实现由拓扑边数决定部分候选，同一条曲线经拆分可能失去原有构造。其通用重试改变拟合目标，却保持板面的离散约束数、最终样条次数和分段预算固定。Part.7 的解析三角插值可达到约 7.1e-14 mm；其公式利用了二次边与两条直边。实际选用的路径如下。

1. 首先尝试平面、直纹带、几何四边插值。四边候选在切向有折角的位置分侧；平滑相接的分段按端点导数速度比拼接，保留各段在公共参数中的区间。测试将第二个 STEP 的一条样条在 37% 处拆开，改变首边并反向，检查五条边的生成历史和面积。
2. 对其余闭环，依次尝试面积法向和曲线弓高方向建立局部坐标。二次边的两端切线交点还给出与参数速度无关的候选方向。按光滑区间采样并按物理弧长加权，拟合高度函数。曲面在该平面的投影为恒等映射，非零投影 Jacobian 可由表达式直接得到。投影裁剪线必须在参数范围内且通过最终有效性检查。
3. 高度采用总次数 2、3、5 的多项式，按次数递增。QR 最小二乘含物理尺度的二阶弯曲惩罚，对约束不足的自由度取较光顺的解。系数直接换基为 Bernstein 控制点，写入单跨 B-spline，避免二次曲面逼近。与初版独立双次数基底对照，Part.7 同一曲线拆边后面积差由约 0.04 mm² 降至 0.01 mm² 回归界内。相同次数的多个可行解采用裁剪域内 9×9 采样的面积加权主曲率平方和排序。最多四个投影、12 次小型线性拟合，最大 21 个未知量；每个方向的求解代价约为 O(采样数 × 未知量²)。
4. 投影路径最多处理 64 条边、每边 64 个光滑区间和合计 1024 个采样点。无法确认的候选交还给 GeomPlate。板面初次达到最终预算并通过质量检查即可接纳；需要时分开增加约束点，或增加最终样条的次数和分段数。最多两次 Build，超过 32 条边只做一次。诊断保留板面残差、最终偏差和超限位置。
5. 构造候选和接纳 B-Rep 共用原始三维曲线与最终参数曲线的同参极值检查、面有效性及自交检查。新建边记录实测表示偏差，各源边和端点沿实际生成历史命名。真实开口、分叉由上游闭环匹配拒绝。带支撑的 G1/G2 沿用边界导数与角点相容性检查。近乎平坦的 Plate 结果还比较实际面积与轮廓投影面积。在高宽差异较大的五边反例上，细化得到逐边合格的面，但面积从预期约 4.86 增至 4.906 mm²，现以内部起伏诊断拒绝。其斜率及面积阈值为工程筛查；曲率采样同样属于质量观察。

### 独立几何与建模验证

本机 release 冻结输入，计时包含候选搜索或指定候选构造和 B-Rep 验证。原 GeomPlate 基线只计 Build。以下为单机小样本耗时，均未计入应用显示。Part.7 的最终最差逐边偏差为 3.65e-11 mm，双二次支撑面 3×3 极点，原三边及非线性重参数化、拆边反向均通过。原三边构造约 1.5 ms，内部 17×17 采样曲率变化率约 0.01184 mm⁻²。旋转镜像、偏移 10⁵ mm 量级、缩放 0.1 与 10 后，按尺度平方还原的面积均在基准 0.01 mm² 内。

| 验证族 | 结果 | 本次测量 |
|---|---|---|
| 已知二次或三次高度函数限制到 3、4、5、6、9 边轮廓，包含凹陷、狭长与扭曲 | 15/15 配置通过 1e-6 mm | 最差 4.45e-7 mm，支撑次数 2–5，约 1–14 ms；含三边配置下重合的两个形状 |
| 独立固定随机种子的空间三次 Bézier，交替有理权重，控制点在三个方向独立扰动 | 5/5 通过 0.01 mm | 全部投影候选退出，通用板面首轮接纳，30×30 极点；约 10–35 ms |
| 相同八边留出件，将验收收紧至 0.002 mm | 通过 | 两次板面构造，最差 0.00128806 mm，弧长加权平均 0.00007083 mm |
| 三条直线、一条线加两条曲边、椭圆弧加两条伸出弧平面的直边、窄槽 | 全部通过 | 核对面类型、原始裁边或面积。窄槽宽 0.0002 mm |
| 断口、分叉、重复边、自交、近接独立环、支撑角点冲突、近乎平面却鼓起的结果 | 七类反例均拒绝 | 零个上述反例被接纳；此组不能用来估计工业总体误接纳率 |

独立空间曲线集逐件结果如下。平均值为每条原始边 65 站的梯形弧长加权值，最大值另由 GeomLib 做逐边极值检查。

| 边数 | 最差 mm | 平均 mm | 内部曲率变化率 mm⁻² |
|---:|---:|---:|---:|
| 3 | 0.00018918 | 0.00001018 | 0.00350 |
| 4 | 0.00059452 | 0.00003035 | 0.00746 |
| 5 | 0.00103556 | 0.00008164 | 0.01109 |
| 7 | 0.00389041 | 0.00042094 | 0.10525 |
| 8 | 0.00837328 | 0.00107229 | 0.18383 |

真实 Router/Worker 重建三个模型。每件均完成预览、提交、撤销重做、冷重建、原持久面唯一解析、沿一条原边拉伸侧壁并缝合、加厚成实体及历史读取。原生模型把插值点 M 的 Y 从 100 改为 105 mm 后，原面仍可唯一解析，加厚实体重新生成；应用属性查询的面积从 7097.96 增至 7437.27 mm²。原生测试以自适应面积积分得到修改前 7098.22 mm²，两种面积读数的精度不同。原始三个文档以只读预览复核，Part.7 使用故障记录内原有的持久选取。浏览器提交通过在独立文档中建模验证。

### 研究取舍与边界

- Salvi 的位置约束多边 Coons 在凸多边域用 Wachspress 坐标混合边带，Várady 等的非规则参数域可减少边长差异引起的剪切。Ribbon 和带 fullness 控制的方案可显式表达横向导数、影响内部形状。它们产生的多边参数曲面还需要转换为当前 Worker、STEP、加厚可消费的裁剪样条或多片面。本轮保留原生张量积表示和现有单面身份。[多边 G0 Coons](https://arxiv.org/abs/2002.11347) · [非规则参数域](https://salvi.chaosnet.org/texts/transfinite-surfaces.pdf) · [Coons 比较](https://salvi.chaosnet.org/texts/coons.pdf) · [Ribbon](https://salvi.chaosnet.org/texts/ribbon-based-surfaces.pdf) · [Fullness](https://arxiv.org/abs/2002.11212)
- 三角 Bézier 对低次三边界可精确保边。Gregory、广义 Bézier 和内部多片拼接可处理更复杂的边带条件，但需要协调跨片导数、内部缝、面身份及下游引用。OCCT GeomFill 的三曲线重载构造第四条连接曲线后走四边路径，在已闭三边处会产生退化侧。FreeCAD 的通用 Filling 与按曲线数量选择的 GeomFillSurface 同样区分构造器。现有适配器可直接保存高度图的原边和 UV 曲线。[OCCT GeomFill](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_1/src/GeomFill/GeomFill_BSplineCurves.cxx) · [FreeCAD GeomFillSurface](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Surface/App/FeatureGeomFillSurface.cpp)
- OCCT 的 Plate 分别离散约束、求初始支撑和板面，再由 AdvApp2Var 在矩形域逼近后重建裁边。增加约束密度、增加表达能力、放宽最终接纳是三个不同操作。保留的未来研究方向是按超差边定位细化样条节点，及非图形区域的边界保持多片逼近。[Plate 求解](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_1/src/GeomPlate/GeomPlate_BuildPlateSurface.cxx) · [MakeApprox](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_1/src/GeomPlate/GeomPlate_MakeApprox.cxx)
- Moreton–Séquin 的曲率变化泛函说明合格边界可对应质量不同的内部。这里的离散薄板惩罚、主曲率比较和近乎平坦时的面积筛查各有不同用途。CGAL 和 Shewchuk 提供稳健符号谓词的理论与实现；本轮用恒等投影保证图面的正则性，裁剪与自交仍依赖 OCCT。对高度折返、单图覆盖失败、复杂有理支撑和非四边 G1/G2，当前算法仍可能拒绝。CATIA 帮助将外/内边界、支撑与逐边连续性分别表达；当前产品只接受单一外环。[Moreton–Séquin](https://www2.eecs.berkeley.edu/Pubs/TechRpts/1992/6142.html) · [CGAL Kernel](https://doc.cgal.org/latest/Kernel_23/index.html) · [CATIA Creating Filling Surfaces](https://catia-v5-help.anarkia333data.center/online/sdgug_C2/sdgugbt0206.htm)

## 复测入口

- 原生 `FillAccuracy.NativeInterpolatedBoundaryAndEquivalentTrims`、`CurvedPolygonSweep` 和 `IndependentWeightedSpatialBoundaries` 重建原生样条、等价轮廓、参数扫描及独立有理边界；真实 `TestNativeSplineSideFillThroughRouter` 增加原生拓扑选取与上游改参；Chromium 的 `Fill a native interpolated spline` 使用实际面边的关联提取。
- 原生 `FillAccuracy.*` 比较构造、逐边误差、曲率与耗时，验证平移 1e7 mm、窄净距及周期双参数曲线。`SurfaceFeature.ManagedFillPreservesNarrowSlotAndRejectsNearbyLoops` 检查窄槽、真实断口与两个相邻闭环。已有 `SurfaceShapeControl` 和 `SurfaceFeature` 场景覆盖支撑角点冲突、周期放样、缝合及保留点裁剪。
- 真实 Router/Worker 的 `TestAP242ImportedBoundaryFillThroughRouter` 重跑导入、预览、确认、撤销重做、原持久面在重做及冷重建确认后的唯一解析、历史面测量、沿原边拉伸侧壁并缝为两面壳，以及 0.01 mm 加厚。新样件另将 STEP 坐标和不确定度换算为 cm，比较两次填充的物理面积。
- Chromium 的 `geometric-feature-live.spec.ts` 中 `STEP fill with managed accuracy` 从仓库文件重新导入，选择几何图形集成员，等待实际预览并确认。可在建立真实 API/Jobs/Worker 后用 `pnpm exec playwright test --config playwright.live.config.ts -g 'STEP fill with managed accuracy'` 运行。

## 研究依据

- 裁剪表示需区分空间边、UV 曲线和支撑面。这里按各自职责测量误差，并用同参数的原始边作为验收输入。[Marussig 与 Hughes](https://pmc.ncbi.nlm.nih.gov/articles/PMC6209080/) · [openNURBS 的边与 Trim 表示](https://github.com/mcneel/opennurbs/blob/8.x/opennurbs_brep.h)
- OCCT 的通用填充依次构造 GeomPlate、进行 B-spline 逼近、建立参数曲线与最终边。少量边界可用直接构造。对照结果用于确定被测阶段和候选入口。[OCCT 7.9.1](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_1/src/BRepFill/BRepFill_Filling.cxx) · [Shape Healing](https://dev.opencascade.org/doc/occt-7.9.0/overview/html/occt_user_guides__shape_healing.html) · [FreeCAD Filling](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Surface/App/FeatureFilling.cpp) · [FreeCAD GeomFillSurface](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Surface/App/FeatureGeomFillSurface.cpp)
- 边界参数化和横向导数决定插值面能表达的连续性。四边 G0 候选只使用位置；需要支撑导数时进入已有 Hermite 构造。内部质量另用曲率变化观察。[Salvi 等](https://salvi.chaosnet.org/texts/ribbon-based-surfaces.pdf) · [Moreton 与 Séquin](https://www2.eecs.berkeley.edu/Pubs/TechRpts/1992/6142.html)
- 浮点方向符号与允许移动多远是不同的问题。这里用有余量的投影导数充分条件，无法证明即退出；端点按来源拓扑、物理间隙和唯一性判定。[Shewchuk](https://www.cs.cmu.edu/~quake/robust.html) · [Gale 与 Nikaido 的矩形域单射条件](https://fig.if.usp.br/~marchett/fluidos/jacobian-matrix-global-univalence-mapping_gale-nikaido.pdf)

## 多边界支撑与混合连续性

此前，任意高阶边界会使整个 Fill 进入矩形 Hermite 路径。三边或五边的可行输入在读取支撑导数前即失败。在能完成构造的情况下，求解器报告的误差也不足以说明转换后裁边的物理连续性。本次把来源绑定、角点可行性、最终接触误差放入公共链路。三个 G0 样件沿用原有位置预算。文中耗时为本机 release 单次观测。

### 构造取舍

| 构造 | 数值实验与取舍 |
|---|---|
| 原载面重新裁剪 | 沿周期平移 UV，保留原始空间边。混合约束的圆柱、圆锥、球面和有理 NURBS 留出件均能直接延续。每条自由边也必须落在候选面上。 |
| 物理导数约束的图面 | 在局部坐标中由支撑法向求斜率，由第二基本形式求二阶导数。使用弧长权重的 QR、物理尺度薄板惩罚；在同复杂度、通过逐边验收的图中按采样弯曲能量选择。局部坐标包含支撑法向和相应边切向。受限的七次、九次试算保留至少四分之三局部位置预算作为余量。原始端点连接和角度门槛保持独立。 |
| 带支撑 GeomPlate | 传入边、支撑面和阶次。除位置残差外，最终重建面还须通过切平面和曲率验收。在留出的六边法兰上，前两轮仍有约 0.00118 rad 的偏差；47 个约束点、最高 12 次、48 段得到 0.000902 rad，约 0.4–0.5 s。图面在同一输入上约 12 ms，并得到更低角度误差。大环限制板面重试。 |
| 局部样条空间实验 | 对同一八边有理法兰试验四、八、十二段双三次张量积空间。对齐支撑切向后，八段与十二段方案的边界站点最差位置误差分别约 0.00289 和 0.00325 mm，未得到通过裁边验收的候选。增加板面内部迭代数至五也未改善最终法向。生产代码只保留本组实验有实测收益的构造。 |

Ribbon 和广义 B-spline 将边界带与内部形状分开，可在多边域表达跨边导数。2026 年的多面体方法以辅助多边形与 ribbon 构造光顺拼接；2025 年的内部控制模板覆盖更广的参数域。它们需要从多边域转换到可交换、可加厚且保留边界历史的 B-Rep。这里从支撑的微分几何取得横向条件，并直接输出原生单面。一般多片转换、内部奇点和跨片协调仍值得单独研究。[Ribbon surfaces](https://salvi.chaosnet.org/texts/ribbon-based-surfaces.pdf) · [Salvi 等，2026](https://doi.org/10.1016/j.cad.2026.104110) · [Vaitkus 等，2025](https://salvi.chaosnet.org/texts/mat-gbs.pdf) · [多边参数曲面综述](https://salvi.chaosnet.org/texts/survey.pdf)

CATIA V5 的 Creating Filling Surfaces 按边界提供支撑和连续性。Onshape 区分边、草图、复合曲线及其相邻面。Fusion 提供分组和逐边控制，SOLIDWORKS 允许批量设置及切换实体边的相邻面。由此采用默认位置、整体过渡、局部覆盖和显式采纳建议的交互。商业产品对照依据为帮助页；未对这些软件进行性能基准测试。[CATIA](https://catia-v5-help.anarkia333data.center/online/sdgug_C2/sdgugbt0206.htm) · [Onshape](https://cad.onshape.com/help/Content/PartStudio/fill.htm) · [Fusion](https://help.autodesk.com/cloudhelp/ENU/Fusion-Patch/files/SFC-PATCH.htm) · [SOLIDWORKS](https://help.solidworks.com/2019/English/SolidWorks/sldworks/HIDD_FEAT_FILL_SURFACE.htm) · [Alias 连续性说明](https://help.autodesk.com/cloudhelp/2026/ENU/Alias-Video-Tutorials/files/essential-concepts/continuity-g0-g1-g2-g3.html)

### 实测精度与泛化边界

位置使用原始边与结果曲线及其面上表示。G1 以法向叉积和内积测切平面夹角，上限 0.001 rad。G2 还在正交物理切向基上比较第二基本形式，统一法向符号后取对称差的谱范数，上限为 0.002 / L mm⁻¹，L 为边界周长 / 2π，单位 mm。该尺度使均匀缩放下的判定可比。两侧 C2 分段、端点及单侧邻域纳入检查，残差快速变化时进一步细分。报告的平均角度按检查站点计算，平均位置按弧长加权。这是有界数值检查，区间之间可能有未采到的极值。

| 输入族 | 验收结果 | 最大偏差与耗时 |
|---|---|---|
| STEP 两条端直线、四条空间样条、Part.7 原生三边 | 默认 G0，3/3 单面 | 依次为 5.75e-10、1.08e-14、3.65e-11 mm；内核约 1.9、2.4、1.6 ms |
| 非平面三次法兰，3、5、7、9 边，每组分别请求单边 G1 / G2 | 8/8 通过；均为双三次、4×4 极点、单跨 | 最大位置 9.20e-11 mm，各件弧长平均不超过 2.89e-11 mm；最大切平面角 1.27e-11 rad，G2 最大形算子差 3.75e-14 mm⁻¹。内部曲率变化率 0.0595–0.0719 mm⁻²；约 4–7 ms |
| 两个不同弯曲支撑共同约束五边面，底边 G1、右边 G2，其余 G0，尺度 1、20、200 mm | 3/3 通过；将底边提升为 G2 后，三组均在同一角点检出横向曲率冲突 | 最大切平面角 1.07e-13 rad，最大形算子差 3.73e-13 mm⁻¹，约 6–7 ms；支撑由不同双三次方程独立生成 |
| 旋转平移后的柱、锥、球及有理球面，斜向 3、5、8 边裁剪，交替 G1 / G2 / G0 | 12/12 通过；4 个五边面 STEP 往返通过 | 源载面与结果载面的采样角度和曲率差为零；重新导入后另验距离 ≤1e-6 mm、切平面角 <1e-6 rad、平均和高斯曲率 |
| 独立种子的有理自由边加平面法兰，4、6、8 边 | 2/3 通过，八边超差时明确拒绝 | 四边最大/平均位置 6.85e-6 / 1.13e-6 mm，最大/平均角 9.49e-6 / 8.74e-7 rad；六边为 0.000282 / 0.0000335 mm、0.000442 / 0.000117 rad。两者约 12 ms，内部曲率变化率为 0.0359 和 1.138 mm⁻²。八边最后一轮测得 0.00655 rad，三轮板面后约 0.60 s 拒绝 |
| Part.7 显式相切、半径 10 mm 圆柱与相切平面显式等曲率 | 两个反例均拒绝 | Part.7 相邻直线偏离角点切平面约 68.96°；圆柱母线位置与切平面吻合，横向曲率差为 0.1 mm⁻¹ |

Router/Worker 集成从两份 STEP、独立重建的 Part.7 和 G2/G1/G0 三角法兰出发，核对预览、确认、撤销重做、历史读取、冷重建、原持久面的唯一解析、缝合及加厚。上述四件的 API 预览 / 确认 / 冷预览分别约为 366/35/347、78/17/184、59/23/148、76/15/191 ms。STEP 单位换为 cm 的对照也通过。Chromium 的法兰测试从最后一次拾取计到权威预览可用，含树交互、去抖、通信及渲染，本次为 1191 ms，展开至建议可用为 166 ms。三个已有文档只读复测均生成一个面（4、4、3 条边），Head 保持原值。三条独立边的默认流程共五次操作（打开、三次拾取、确认），已有完整闭环结果需三次。各环节时间不叠加作总耗时。

复测入口为 `FillAccuracy.*`、`TestSurfaceSupportFollowsOnlyPreservedCarriers`、`TestAP242ImportedBoundaryFillThroughRouter`、`TestNativeSplineSideFillThroughRouter`、`TestMixedContactFillThroughRouter` 及 Chromium 的 `Fill adopts`、`Fill a native`、`Fill reports free ends`、`STEP fill with managed accuracy`。支撑分类测例包含同载面复合、不同载面复合、平移后曲线、投影与交线；实体边歧义由真实双邻面选择验证。公开输入集较小，不能由上述比例推导出未知工业零件的成功率。当前支持一个外环，对无法确定支撑、奇异参数、多个孔、非常窄的连续性尖峰以及强扭曲的混合支撑均有能力边界。

### 共用过渡的工程回归

| 命令与输入 | 核验内容 | 复跑入口 |
|---|---|---|
| 边界曲面，内外半径 5、8 mm 的四分之一圆环，内圆弧 G2 | 面积与解析值 39π/4 mm² 相差小于 1e-5 mm²，四个边界角色保留，冷重建 Naming 一致。交换第二、三条边时报顺序错误 | `SurfaceShapeControl.AnnularBoundaryAndTwoRailCurvatureTransition` |
| 桥接曲面，两条相差 2 mm 高度的圆弧，在不同平面请求 G2 和 G1 | 得到单面，冷重建边界角色一致；重合导轨拒绝 | 同上 |
| 法兰提取边与独立直线，边界曲面和桥接分别请求 G1 | 真实 Router/Worker 将唯一支撑面写入 Revision。两件面积均为 150 mm²。撤销重做恢复 BREP/Naming 摘要，原面在冷重建后仍唯一解析，均可接侧壁缝合并加厚 0.01 mm | `TestBoundaryAndBlendContactThroughRouter` |
| 三个曲面编辑器与圆柱端部实体放样 | Chromium 展开建议、高亮支撑、更新草稿、确认与重开。实体放样在 G2 → G1 → G2 后保留两端原选支撑，确认体积与解析值相符 | `Fill adopts`、`verifies a transition proposal before applying it`、`Loft G2 picks stable` |

一次本地 Router/Worker 运行中，四边法兰的预览、确认、冷预览分别为 85、19、237 ms，双导轨法兰分别为 91、22、196 ms。各为单次计时。圆弧和法兰测例覆盖的几何范围有限；桥接仍取用户给定的导轨方向与归一化参数对应。
