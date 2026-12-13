import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.use({ actionTimeout: 10000 });
test("独立工程图从空白到后台导出，约束和历史重开有效", async ({ page }, testInfo) => {
  const login = await page.request.post("/api/auth/login", {
    data: {
      email: process.env.OCCCCAD_ADMIN_EMAIL ?? "admin@occccad.local",
      password: process.env.OCCCCAD_ADMIN_PASSWORD,
    },
  });
  expect(login.ok()).toBeTruthy();
  const failures: string[] = [];
  page.on("pageerror", (err) => {
    failures.push(err.message);
    console.error(err.message);
  });
  await page.goto("/");
  const { id, name } = await page.evaluate(async () => {
    const { restApi: api } = await import("/src/api.ts");
    const v = await api.createDocument("DRAWING", "工程图验收 " + Date.now());
    return { id: v.document.id, name: v.document.name };
  });
  const root = page.locator(".drawing-workbench"),
    plane = page.getByTestId("drawing-plane");
  const button = (name: string) => root.getByRole("button", { name, exact: true });
  const command = async (text: string) => {
    const input = root.getByLabel("命令行");
    await input.fill(text);
    await input.press("Enter");
  };
  const ready = () => expect(root).toHaveAttribute("aria-busy", "false");
  async function change(name: string, action: () => Promise<unknown>) {
    const rev = await root.getAttribute("data-version");
    const t = Date.now();
    await action();
    await expect(root).not.toHaveAttribute("data-version", rev!);
    await ready();
    const wait = Date.now() - t;
    const rpc = await page.evaluate(async () => {
      const { clientPerformanceSnapshot } = await import("/src/utils/performance.ts");
      return clientPerformanceSnapshot()
        .filter((sample) => sample.name === "WS workspace.command.execute.v1")
        .at(-1)?.durationMs;
    });
    console.log(name, { interactionMs: wait, commandRoundTripMs: rpc });
  }
  const open = Date.now();
  await page.goto("/documents/" + id);
  await ready();
  console.log("open", Date.now() - open);
  await expect(page.locator("canvas")).toHaveCount(0);
  const before = await root.getAttribute("data-version");
  for (const text of ["L", "-60,-30", "@120,0", "@20<90", "U", "@60<90", "@-120,0"]) await command(text);
  expect(await root.getAttribute("data-version")).toBe(before);
  await expect(plane.locator("circle")).toHaveCount(4);
  const items = plane.locator("[data-item]");
  await expect(items).toHaveCount(0);
  await change("polyline", () => button("闭合").click());
  await expect(items).toHaveCount(4);
  await change("undo", () => button("撤销").click());
  await expect(items).toHaveCount(0);
  await change("redo", () => button("重做").click());
  await expect(items).toHaveCount(4);
  await button("圆").click();
  await command("0,0");
  await change("circle", () => command("12"));
  await expect(items).toHaveCount(5);
  const rect = (await plane.boundingBox())!;
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const z = Math.min(rect.width / 321, rect.height / 234);
  await page.mouse.click(center.x + 12 * z, center.y);
  await root.getByLabel("驱动尺寸").fill("30");
  await change("diameter", () => button("约束尺寸").click());
  await expect(root.getByText("直径 30 mm")).toBeVisible();
  await button("标注").click();
  await change("dimension", () => command("36,20"));
  await expect(plane.getByText("Ø30")).toBeVisible();
  const label = plane.getByText("Ø30");
  const pos = (await label.boundingBox())!;
  await page.mouse.move(pos.x + pos.width / 2, pos.y + pos.height / 2);
  await page.mouse.down();
  await page.mouse.move(pos.x + 60, pos.y - 42, { steps: 5 });
  await change("drag dimension", () => page.mouse.up());
  expect((await label.boundingBox())!.x).toBeGreaterThan(pos.x + 30);
  await change("scale", () => root.getByLabel("比例").selectOption("0.5"));
  await change("paper", () => root.getByLabel("纸张").selectOption("A3"));
  await change("pen", () => root.getByLabel("线宽").selectOption("0.7"));
  const reload = Date.now();
  await page.reload();
  await ready();
  console.log("reopen", Date.now() - reload);
  await expect(plane.getByText("Ø30")).toBeVisible();
  await expect(root.getByLabel("纸张")).toHaveValue("A3");
  await expect(root.getByLabel("线宽")).toHaveValue("0.7");
  await expect(root.getByRole("button", { name: /打印|导出/ })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("drawing.png") });
  const mismatch = page.waitForResponse(
    (r) => r.url().endsWith("/api/exchange/exports") && r.request().method() === "POST",
  );
  await page.evaluate(async (id) => {
    const { restApi } = await import("/src/api.ts");
    await restApi.startExport(id, "STEP").catch(() => {});
  }, id);
  expect((await mismatch).status()).toBe(400);
  await page.goto("/");
  const card = page.locator(".document-card").filter({ hasText: name });
  for (const format of ["PDF", "DXF"]) {
    await card.locator(".card-menu").click();
    await page.getByRole("menuitem", { name: /导出/ }).click();
    const dialog = page.getByRole("dialog", { name: `导出“${name}”`, exact: true });
    await expect(dialog.getByText("STEP")).toHaveCount(0);
    await dialog.getByText(format, { exact: true }).click();
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/exchange/exports"));
    await dialog.getByRole("button", { name: /导\s*出/ }).click();
    expect((await sent).postDataJSON()).toEqual({ documentId: id, format });
    const complete = page
      .locator(".ant-notification-notice")
      .filter({ hasText: "导出完成" })
      .filter({ hasText: name })
      .last();
    await expect(complete).toBeVisible({ timeout: 60_000 });
    const download = page.waitForEvent("download");
    await complete.getByRole("button", { name: "下载文件" }).click();
    const file = testInfo.outputPath("drawing." + format.toLowerCase());
    const saved = await download;
    expect(saved.suggestedFilename()).toMatch(new RegExp("\\." + format + "$", "i"));
    await saved.saveAs(file);
    const bytes = await readFile(file, "utf8");
    if (format === "PDF") {
      expect(bytes).toMatch(/MediaBox\s*\[0 0 1190\.55\d* 841\.89\d*\]/);
      expect(bytes).not.toContain("/Subtype /Image");
    } else {
      expect(bytes).toContain("轮廓线");
      expect(bytes).toContain("CIRCLE");
      expect(bytes).toContain("DIMENSION");
    }
    await page.reload();
  }
  expect(failures).toEqual([]);
});

test("从文档中心创建工程图，鼠标捕捉、图层和修改工具", async ({ page }, testInfo) => {
  const auth = await page.request.post("/api/auth/login", {
    data: {
      email: process.env.OCCCCAD_ADMIN_EMAIL ?? "admin@occccad.local",
      password: process.env.OCCCCAD_ADMIN_PASSWORD,
    },
  });
  expect(auth.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("button", { name: "创建文档", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "创建设计文档" });
  await dialog.getByText("工程图", { exact: true }).click();
  await expect(dialog.getByLabel("文档名称")).toHaveValue(/^Drawing/);
  await dialog.getByRole("button", { name: /创\s*建/ }).click();
  const root = page.locator(".drawing-workbench"),
    plane = page.getByTestId("drawing-plane");
  const button = (name: string) => root.getByRole("button", { name, exact: true });
  const ready = () => expect(root).toHaveAttribute("aria-busy", "false");
  await ready();
  const run = async (...commands: string[]) => {
    const input = root.getByLabel("命令行");
    for (const cmd of commands) {
      await input.fill(cmd);
      await input.press("Enter");
    }
  };
  async function edit(action: () => Promise<unknown>) {
    const rev = await root.getAttribute("data-version");
    await action();
    await expect(root).not.toHaveAttribute("data-version", rev!);
    await ready();
  }
  await edit(() => run("L", "-70,10", "60,10", ""));
  await edit(() => run("L", "15,-20", "15,45", ""));
  const rect = (await plane.boundingBox())!,
    z = Math.min(rect.width / 321, rect.height / 234);
  const point = (x: number, y: number) => ({
    x: rect.x + rect.width / 2 + x * z,
    y: rect.y + rect.height / 2 - y * z,
  });
  async function click(x: number, y: number) {
    const p = point(x, y);
    await page.mouse.click(p.x, p.y);
  }
  await run("P");
  const q = point(15, 10);
  await page.mouse.move(q.x + 2, q.y - 1);
  await expect(plane.getByText("交点")).toBeVisible();
  await edit(() => click(15, 10));
  await expect(plane.locator("[data-item]")).toHaveCount(3);
  await button("修剪").click();
  await edit(() => click(-40, 10));
  await page.keyboard.press("Escape");
  await button("偏移").click();
  await click(40, 10);
  await edit(() => run("20"));
  await expect(plane.locator("[data-item]")).toHaveCount(4);
  await edit(() => button("隐藏轮廓线").click());
  await expect(plane.locator("[data-item]")).toHaveCount(0);
  await edit(() => button("显示轮廓线").click());
  await edit(() => button("锁定轮廓线").click());
  await button("当前图层设为细实线").click();
  await run("L");
  const end = point(60, 30);
  await page.mouse.move(end.x, end.y);
  await expect(plane.getByText("端点")).toBeVisible();
  await click(60, 30);
  await run("@20<45");
  await edit(() => button("完成").click());
  await expect(plane.locator("[data-item]")).toHaveCount(5);
  await edit(() => run("S", "70,40", "80,50", "0,0", "@10,0"));
  const view = await page.evaluate(async () => {
    const { restApi } = await import("/src/api.ts");
    return (await restApi.getDocument(location.pathname.split("/").at(-1)!)).drawing!;
  });
  expect(view.entities.find((e) => e.kind === "POINT")?.point).toEqual({ x: 15, y: 10 });
  expect(view.entities.at(-1)?.end.x).toBeCloseTo(70 + Math.sqrt(200));
  await page.screenshot({ path: testInfo.outputPath("drawing-tools.png") });
});

test("零件投影预览、挂载、三视图补绘与改孔后更新修复", async ({ page }, info) => {
  const login = await page.request.post("/api/auth/login", {
    data: {
      email: process.env.OCCCCAD_ADMIN_EMAIL ?? "admin@occccad.local",
      password: process.env.OCCCCAD_ADMIN_PASSWORD,
    },
  });
  expect(login.ok()).toBeTruthy();
  await page.goto("/");
  const { id, name, partID, sketchId } = await page.evaluate(async () => {
    const { restApi: api } = await import("/src/api.ts");
    const name = "端盖 " + Date.now();
    let p = await api.createDocument("PART", name);
    const partID = p.document.id;
    p = await api.command(partID, { type: "CREATE_SKETCH", plane: "XY" });
    const sketchId = p.part!.features.at(-1)!.id;
    await api.command(partID, {
      type: "EDIT_SKETCH",
      sketchId,
      operations: [
        { type: "ADD_RECTANGLE", first: { x: -45, y: -30 }, second: { x: 45, y: 30 } },
        ...[
          [0, 0, 10],
          [-34, -20, 4],
          [34, -20, 4],
          [-34, 20, 4],
          [34, 20, 4],
        ].map(([x, y, radius], i) => ({
          type: "ADD_ENTITY",
          entity: { id: "bore-" + i, kind: "CIRCLE", role: "PROFILE", center: { x, y }, radius },
        })),
        {
          type: "ADD_CONSTRAINT",
          constraint: {
            id: "rad",
            kind: "RADIUS",
            unit: "mm",
            value: 10,
            references: [{ target: "ENTITY", entityId: "bore-0", subElement: "WHOLE" }],
          },
        },
      ],
    });
    await api.command(partID, {
      type: "CREATE_SOLID_FEATURE",
      sketchId,
      generator: "LINEAR_EXTRUDE",
      operation: "ADD",
      length: 20,
    });
    const drawing = await api.createDocument("DRAWING", name + " 图纸");
    return { id: drawing.document.id, name, partID, sketchId };
  });
  console.log("projection sample", id, partID);
  await page.goto("/documents/" + id);
  const root = page.locator(".drawing-workbench");
  await expect(root).toHaveAttribute("aria-busy", "false");
  const version = await root.getAttribute("data-version");
  let calls = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/drawing-projection")) calls++;
  });
  await root.getByRole("button", { name: "零件投影预览" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "来源零件" }).click();
  await page.getByText(name, { exact: true }).last().click();
  const svg = dialog.getByTestId("part-projection");
  await expect(svg.locator('[data-view="FRONT"] path').last()).toHaveAttribute("d", /A10 10/);
  await dialog.getByText("三视图").click();
  await expect(svg.locator("[data-view]")).toHaveCount(3);
  await expect(svg.locator('[data-view="LEFT"] path').first()).toHaveAttribute("d", /M/);
  await page.screenshot({ path: info.outputPath("projection.png") });
  expect(calls).toBe(3);
  const projected = calls;
  await dialog.getByText("显示隐藏线").click();
  await expect(svg.locator("[data-view] path")).toHaveCount(3);
  await dialog.getByRole("combobox", { name: "视图比例" }).click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: /^1 ∶ 2$/ })
    .first()
    .click();
  await expect(svg.locator('[data-view="TOP"]')).toHaveAttribute("transform", /scale\(0.5 -0.5\)/);
  expect(calls).toBe(projected);
  await dialog
    .getByRole("button", { name: /关\s*闭/ })
    .last()
    .click();
  await expect(dialog).toBeHidden();
  await expect(root).toHaveAttribute("data-version", version!);

  const open = () => root.getByRole("button", { name: "零件投影预览" }).click();
  await open();
  await dialog.getByRole("combobox", { name: "来源零件" }).click();
  await page.getByText(name, { exact: true }).last().click();
  await dialog.getByText("三视图").click();
  await dialog.getByRole("button", { name: "放置视图" }).click();
  await expect(dialog).toBeHidden();
  const plane = page.getByTestId("drawing-plane");
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  const bore = async () => {
    const hit = await plane.locator('[data-support="CIRCLE"]').evaluateAll(
      (els) =>
        els
          .map((e) => e.getBoundingClientRect())
          .sort((a, b) => b.width - a.width)
          .map((b) => ({ x: b.right, y: b.y + b.height / 2 }))[0],
    );
    await page.mouse.click(hit.x, hit.y);
  };
  await expect(plane.locator('[data-support="CIRCLE"]')).toHaveCount(5);
  await bore();
  await root.getByText("标注尺寸").click();
  await root.getByLabel("命令行").fill("20,20");
  await root.getByLabel("命令行").press("Enter");
  await expect(plane.locator("[data-item]").getByText("Ø20")).toBeVisible();
  await expect(root).toHaveAttribute("aria-busy", "false");
  await bore();
  await root.getByText("添加同心圆").click();
  await expect(plane.locator(".item:not([data-support]),.chosen:not([data-support])")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("placed.png") });
  await root.getByText("挂载到来源零件").click();
  await expect(root.getByText("挂载到来源零件")).toBeHidden();
  const change = async (remove: boolean) =>
    page.evaluate(
      async ({ partID, sketchId, remove }) => {
        const { restApi } = await import("/src/api.ts");
        await restApi.command(partID, {
          type: "EDIT_SKETCH",
          sketchId,
          operations: [
            remove
              ? { type: "UPDATE_ENTITY_ROLE", entityId: "bore-0", role: "CONSTRUCTION" }
              : { type: "UPDATE_CONSTRAINT_VALUE", constraintId: "rad", value: 12 },
          ],
        });
      },
      { partID, sketchId, remove },
    );
  await change(false);
  await root.getByLabel("检查来源更新").click();
  await root.getByText("预览更新").click();
  await expect(dialog.getByText("Ø24", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Ø20 → Ø24 mm/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("update.png") });
  await dialog.getByText("接受更新").click();
  await expect(dialog).toBeHidden();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByLabel("撤销").click();
  await expect(plane.getByText("Ø20")).toBeVisible();
  await root.getByLabel("重做").click();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await change(true);
  await root.getByLabel("检查来源更新").click();
  await root.getByText("预览更新").click();
  await expect(dialog.getByRole("button", { name: "接受更新" })).toBeDisabled();
  await dialog.getByLabel("选择替代边").selectOption({ index: 1 });
  await dialog.getByText("接受更新").click();
  await expect(dialog).toBeHidden();
  await expect(plane.getByText("Ø8")).toBeVisible();
  await page.goto("/documents/" + partID);
  const branch = page.locator('[data-tree-key="drawings/' + partID + '"]');
  const mounted = page.locator('[data-tree-key="drawing/' + id + '"]');
  async function expand() {
    await expect(branch).toHaveAttribute("aria-expanded", /true|false/);
    if ((await branch.getAttribute("aria-expanded")) === "false")
      await branch.getByLabel("展开", { exact: true }).click();
  }
  await expand();
  await mounted.getByLabel("取消挂载 " + name + " 图纸", { exact: true }).click();
  await page.locator(".ant-popconfirm").getByText("取消挂载", { exact: true }).click();
  await expect(mounted).toBeHidden();
  await branch.getByLabel("新建或挂载工程图").click();
  await dialog.getByText("挂载已有图纸").click();
  await dialog.getByRole("combobox").fill(name + " 图纸");
  await dialog
    .locator(".ant-select-item-option-content")
    .filter({ hasText: name + " 图纸" })
    .click();
  await dialog.getByRole("button", { name: /挂\s*载/ }).click();
  await expect(dialog).toBeHidden();
  await expand();
  await mounted.getByTitle(name + " 图纸").click();
  await expect(plane.getByText("Ø8")).toBeVisible();
  await root.getByLabel("当前视图比例").selectOption("0.5");
  await expect(plane.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /scale\(0.5\)/);
  await expect(plane.getByText("Ø8")).toBeVisible();
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /scale\(1\)/);
  await page.goto("/documents/" + partID);
  await page.getByLabel("新建或挂载工程图").click();
  await dialog.getByText("创建并打开").click();
  await expect(dialog.getByTestId("part-projection")).toBeVisible();
  await dialog.getByText("放置视图").click();
  await expect(plane.locator("[data-projection]")).toHaveCount(1);
});
