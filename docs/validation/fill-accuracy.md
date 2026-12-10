# 曲面填充的精度与候选选择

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

## 复测入口

- 原生 `FillAccuracy.*` 比较构造、逐边误差、曲率与耗时，验证平移 1e7 mm、窄净距及周期双参数曲线。`SurfaceFeature.ManagedFillPreservesNarrowSlotAndRejectsNearbyLoops` 检查窄槽、真实断口与两个相邻闭环。已有 `SurfaceShapeControl` 和 `SurfaceFeature` 场景覆盖支撑角点冲突、周期放样、缝合及保留点裁剪。
- 真实 Router/Worker 的 `TestAP242ImportedBoundaryFillThroughRouter` 重跑导入、预览、确认、撤销重做、原持久面在重做及冷重建确认后的唯一解析、历史面测量、沿原边拉伸侧壁并缝为两面壳，以及 0.01 mm 加厚。新样件另将 STEP 坐标和不确定度换算为 cm，比较两次填充的物理面积。
- Chromium 的 `geometric-feature-live.spec.ts` 中 `STEP fill with managed accuracy` 从仓库文件重新导入，选择几何图形集成员，等待实际预览并确认。可在建立真实 API/Jobs/Worker 后用 `pnpm exec playwright test --config playwright.live.config.ts -g 'STEP fill with managed accuracy'` 运行。

## 研究依据

- 裁剪表示需区分空间边、UV 曲线和支撑面。这里按各自职责测量误差，并用同参数的原始边作为验收输入。[Marussig 与 Hughes](https://pmc.ncbi.nlm.nih.gov/articles/PMC6209080/) · [openNURBS 的边与 Trim 表示](https://github.com/mcneel/opennurbs/blob/8.x/opennurbs_brep.h)
- OCCT 的通用填充依次构造 GeomPlate、进行 B-spline 逼近、建立参数曲线与最终边。少量边界可用直接构造。对照结果用于确定被测阶段和候选入口。[OCCT 7.9.1](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_1/src/BRepFill/BRepFill_Filling.cxx) · [Shape Healing](https://dev.opencascade.org/doc/occt-7.9.0/overview/html/occt_user_guides__shape_healing.html) · [FreeCAD Filling](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Surface/App/FeatureFilling.cpp) · [FreeCAD GeomFillSurface](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Surface/App/FeatureGeomFillSurface.cpp)
- 边界参数化和横向导数决定插值面能表达的连续性。四边 G0 候选只使用位置；需要支撑导数时进入已有 Hermite 构造。内部质量另用曲率变化观察。[Salvi 等](https://salvi.chaosnet.org/texts/ribbon-based-surfaces.pdf) · [Moreton 与 Séquin](https://www2.eecs.berkeley.edu/Pubs/TechRpts/1992/6142.html)
- 浮点方向符号与允许移动多远是不同的问题。这里用有余量的投影导数充分条件，无法证明即退出；端点按来源拓扑、物理间隙和唯一性判定。[Shewchuk](https://www.cs.cmu.edu/~quake/robust.html) · [Gale 与 Nikaido 的矩形域单射条件](https://fig.if.usp.br/~marchett/fluidos/jacobian-matrix-global-univalence-mapping_gale-nikaido.pdf)
