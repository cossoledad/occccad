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
  await expect(button("添加投影")).toHaveCount(0);
  await expect(root.locator("datalist,summary")).toHaveCount(0);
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
  const dialog = page.getByRole("dialog");
  await button("图层管理").click();
  await dialog.getByLabel("线宽").selectOption("0.7");
  await change("pen", () => dialog.getByRole("button", { name: /确\s*定/ }).click());
  await expect(plane.locator("[data-frame]")).toContainText("1:2");
  await button("文字").click();
  await dialog.getByLabel("文字内容").fill("去毛刺");
  await dialog.getByLabel("文字对齐").selectOption("center");
  await expect(plane.locator("[data-text-boundary]")).toHaveCount(1);
  const bounds = (await plane.boundingBox())!;
  const boundary = plane.locator("[data-text-boundary]");
  const initial = (await boundary.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.22);
  await expect.poll(async () => (await boundary.boundingBox())!.x).toBeLessThan(initial.x - 20);
  await page.mouse.click(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.22);
  await change("note", () => dialog.getByRole("button", { name: /确\s*定/ }).click());
  const reload = Date.now();
  await page.reload();
  await ready();
  console.log("reopen", Date.now() - reload);
  await expect(plane.getByText("Ø30")).toBeVisible();
  await expect(root.getByLabel("纸张")).toHaveValue("A3");
  await expect(plane.getByText("去毛刺")).toBeVisible();
  await expect(plane.getByText("去毛刺")).toHaveAttribute("text-anchor", "middle");
  await expect(root.locator(".workbench-ribbon").getByLabel("图层管理")).toBeVisible();
  await root.getByText("历史", { exact: true }).click();
  await root.getByText("属性", { exact: true }).click();
  await button("图层管理").click();
  await expect(dialog.getByLabel("线宽")).toHaveValue("0.7");
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await expect(root.getByRole("button", { name: /打印|导出/ })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("drawing.png") });
  // Both paper text and dimension graphics participate in a selection window.
  for (const label of ["去毛刺", "Ø30"]) {
    const item = plane.getByText(label, { exact: true });
    const box = (await item.boundingBox())!;
    await page.mouse.move(box.x + box.width + 4, box.y - 4);
    await page.mouse.down();
    await page.mouse.move(box.x - 4, box.y + box.height + 4, { steps: 5 });
    await page.mouse.up();
    await change("erase " + label, () => page.keyboard.press("Delete"));
    await expect(item).toHaveCount(0);
    await change("undo erase", () => root.getByLabel("撤销").click());
    await expect(item).toBeVisible();
  }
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
      expect(bytes).toContain("/FontFile2");
    } else {
      expect(bytes).toContain("去毛刺");
      expect(bytes).toContain("图框");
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
  async function layerAction(label: string) {
    const dialog = page.getByRole("dialog", { name: "图层管理" });
    await button("图层管理").click();
    await dialog.getByLabel(label, { exact: true }).click();
    await edit(() => dialog.getByRole("button", { name: /确\s*定/ }).click());
  }
  await layerAction("隐藏轮廓线");
  await expect(plane.locator("[data-item]")).toHaveCount(0);
  await layerAction("显示轮廓线");
  await layerAction("锁定轮廓线");
  await root.getByLabel("当前图层", { exact: true }).selectOption("detail");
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
  await page.keyboard.press("Escape");
  await button("标注").click();
  await click(35, 10);
  await click(35, 30);
  await edit(() => click(88, 20));
  await expect(plane.getByText("20", { exact: true })).toBeVisible();
  await button("标注").click();
  await click(35, 10);
  await click(15, -8);
  await edit(() => click(32, -10));
  await expect(plane.getByText("90°", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("drawing-tools.png") });
  await page.keyboard.press("Escape");
  await button("自动约束").click();
  await edit(() => run("L", "-90,-50", "-50,-50", "-50,-32", ""));
  const kinds = await page.evaluate(async () => {
    const { restApi } = await import("/src/api.ts");
    return (await restApi.getDocument(location.pathname.split("/").at(-1)!)).drawing!.constraints.map(
      (c) => c.kind,
    );
  });
  expect(kinds.sort()).toEqual(["COINCIDENT", "HORIZONTAL", "VERTICAL"]);
});

test("零件投影预览、挂载、三视图补绘与改孔后更新与断连", async ({ page }, info) => {
  const login = await page.request.post("/api/auth/login", {
    data: {
      email: process.env.OCCCCAD_ADMIN_EMAIL ?? "admin@occccad.local",
      password: process.env.OCCCCAD_ADMIN_PASSWORD,
    },
  });
  expect(login.ok()).toBeTruthy();
  await page.goto("/");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { name, partID, sketchId } = await page.evaluate(async () => {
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
    return { name, partID, sketchId };
  });
  await page.goto("/documents/" + partID);
  await expect(page.getByLabel("新建或挂载工程图")).toHaveCount(0);
  let calls = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/drawing-projection")) calls++;
  });
  await page.getByRole("button", { name: "生成工程图", exact: true }).click();
  const root = page.locator(".drawing-workbench");
  await expect(root).toHaveAttribute("aria-busy", "false");
  const id = page.url().split("/").at(-1)!;
  const version = await root.getAttribute("data-version");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  const svg = root.getByTestId("drawing-plane").getByTestId("part-projection");
  await expect(svg.locator('[data-projection="FRONT"] path').last()).toHaveAttribute("d", /A10 10/);
  await dialog.getByText("三视图").click();
  await expect(svg.locator("[data-view]")).toHaveCount(3);
  await expect(svg.locator('[data-projection="LEFT"] path[data-ink]').first()).toHaveAttribute("d", /M/);
  await page.screenshot({ path: info.outputPath("projection.png") });
  expect(calls).toBe(3);
  await dialog.getByText("显示隐藏线").click();
  await expect(svg.locator("[data-ink]")).toHaveCount(5);
  await dialog.getByText("1 ∶ 2", { exact: true }).click();
  await expect(svg.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /scale\(0.5\)/);
  expect(calls).toBe(3);
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await expect(dialog).toBeHidden();
  await expect(root).toHaveAttribute("data-version", version!);
  await root.getByRole("button", { name: "添加投影" }).click();
  await dialog.getByText("三视图").click();
  await dialog.getByRole("button", { name: "放置视图" }).click();
  await expect(dialog).toBeHidden();
  const plane = page.getByTestId("drawing-plane");
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator("[data-projection]")).toHaveCount(0);
  await root.getByRole("button", { name: "重做", exact: true }).click();
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  // Sustained pointer updates used to re-register the toolbar and unmount the entire React root.
  const bounds = (await plane.boundingBox())!;
  const initialVersion = await root.getAttribute("data-version");
  for (const reverse of [false, true, false]) {
    const edge = (right: boolean) => bounds.x + bounds.width * (right ? 0.92 : 0.08);
    await page.mouse.move(edge(reverse), bounds.y + bounds.height * 0.08);
    await page.mouse.down();
    await page.mouse.move(edge(!reverse), bounds.y + bounds.height * 0.65, { steps: 72 });
    expect(errors).toEqual([]);
    await expect(root).toBeVisible();
    await page.mouse.up();
  }
  await page.keyboard.press("Escape");
  await expect(root).toHaveAttribute("data-version", initialVersion!);
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  const tree = root.getByLabel("工程图结构树");
  await expect(tree).toContainText("主视图");
  expect((await tree.boundingBox())!.y).toBeGreaterThanOrEqual((await plane.boundingBox())!.y - 1);
  await tree.getByText("图页 1", { exact: false }).click();
  await expect(root.getByLabel("纸张")).toBeVisible();
  await tree.getByText("主视图", { exact: true }).click();
  await expect(plane.locator('[data-projection="FRONT"] [data-view-boundary]')).toHaveCount(1);
  for (const dir of ["TOP", "LEFT"]) {
    await root.getByRole("button", { name: "标注", exact: true }).click();
    const target = plane.locator('[data-projection="' + dir + '"] [data-support="LINE"] path').first();
    const at = await target.evaluate((el) => {
      const p = el as SVGPathElement;
      const { x, y } = p.getPointAtLength(p.getTotalLength() * 0.4).matrixTransform(p.getScreenCTM()!);
      return { x, y };
    });
    await page.mouse.click(at.x, at.y);
    await expect(plane.locator(".chosen[data-support=LINE]")).toHaveCount(1);
    await expect(tree.locator(".specification-tree-row.selected")).toContainText(
      dir === "TOP" ? "俯视图" : "左视图",
    );
    const rev = await root.getAttribute("data-version");
    await root.getByLabel("命令行").fill("60,50");
    await root.getByLabel("命令行").press("Enter");
    await expect(root).not.toHaveAttribute("data-version", rev!);
    await expect(root).toHaveAttribute("aria-busy", "false");
  }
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
  await root.getByRole("button", { name: "标注", exact: true }).click();
  await root.getByLabel("命令行").fill("20,20");
  await root.getByLabel("命令行").press("Enter");
  await expect(plane.locator("[data-item]").getByText("Ø20")).toBeVisible();
  await expect(root).toHaveAttribute("aria-busy", "false");
  await bore();
  await root.getByText("添加同心圆").click();
  await expect(plane.locator(".item:not([data-support]),.chosen:not([data-support])")).toHaveCount(2);
  await expect(plane).toHaveAttribute("data-strokes", "gpu");
  await page.screenshot({ path: info.outputPath("placed.png") });
  // Integrate pixel coverage across the first straight edge in the active view.
  const sampleStroke = () =>
    plane.evaluate((svg) => {
      const canvas = svg.querySelector("canvas")!;
      const gl = canvas.getContext("webgl2")!;
      const rect = canvas.getBoundingClientRect();
      const line = svg.querySelector<SVGPathElement>(
        ".item[data-support=LINE] path, .chosen[data-support=LINE] path",
      )!;
      const p = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
      const width = line.getBoundingClientRect().width > 10 ? 1 : 11;
      const height = 12 - width;
      const samples = new Uint8Array(44);
      gl.readPixels(
        Math.floor(p.x - rect.left) - Math.floor(width / 2),
        Math.floor(rect.bottom - p.y) - Math.floor(height / 2),
        width,
        height,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        samples,
      );
      return {
        x: p.x,
        y: p.y,
        coverage: samples.filter((_, i) => i % 4 === 3).reduce((a, b) => a + b, 0) / 255,
        length: line.getBoundingClientRect().width + line.getBoundingClientRect().height,
      };
    });
  const before = await sampleStroke();
  expect(before.coverage).toBeGreaterThan(0.8);
  await page.mouse.move(before.x, before.y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await sampleStroke()).length).toBeGreaterThan(before.length * 1.5);
  expect(Math.abs((await sampleStroke()).coverage - before.coverage)).toBeLessThan(0.55);
  await root.getByRole("button", { name: "适合图纸", exact: true }).click();

  await expect(root.getByText("挂载到来源零件")).toBeHidden();
  await page.keyboard.press("Escape");
  // One window includes annotations owned by different view frames.
  const windowBounds = (await plane.boundingBox())!;
  await page.mouse.move(windowBounds.x + 5, windowBounds.y + 5);
  await page.mouse.down();
  await page.mouse.move(windowBounds.x + windowBounds.width - 5, windowBounds.y + windowBounds.height - 5, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(plane.locator("[data-dimension]")).toHaveCount(3);
  await expect(plane.locator("[data-note]")).toHaveCount(3);
  await page.keyboard.press("Delete");
  await expect(plane.locator("[data-dimension],[data-note]")).toHaveCount(0);
  await root.getByLabel("撤销").click();
  await expect(plane.locator("[data-dimension]")).toHaveCount(3);
  await expect(plane.locator("[data-note]")).toHaveCount(3);
  await expect(root).toHaveAttribute("aria-busy", "false");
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
  await expect(tree.getByLabel("待更新")).toBeVisible();
  await tree.locator("[data-tree-key=part]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "属性…" }).click();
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
  await expect(dialog.getByText(/断连对象不出图/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /选择替代边/ })).toHaveCount(0);
  await dialog.getByText("接受更新").click();
  await expect(dialog).toBeHidden();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await expect(plane.locator("[data-detached=true]")).toHaveCount(2);
  await expect(tree.getByLabel("已断连")).toHaveCount(1);
  await root.getByRole("button", { name: "2 项断连 · 不出图" }).click();
  await expect(plane.locator(".chosen[data-detached=true]")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: info.outputPath("detached.png") });
  await tree.locator("[data-tree-key=part]").click();
  await expect(page).toHaveURL(new RegExp(id + "$"));
  await tree.locator("[data-tree-key=part]").dblclick();
  const branch = page.locator('[data-tree-key="drawings/' + partID + '"]');
  const mounted = page.locator('[data-tree-key="drawing/' + id + '"]');
  async function expand() {
    await expect(branch).toHaveAttribute("aria-expanded", /true|false/);
    if ((await branch.getAttribute("aria-expanded")) === "false")
      await branch.getByLabel("展开", { exact: true }).click();
  }
  await expand();
  await mounted.getByTitle(name + " 工程图").click();
  await expect(page).toHaveURL(new RegExp(partID + "$"));
  await expect(mounted).toHaveAttribute("aria-selected", "true");
  await mounted.getByTitle(name + " 工程图").dblclick();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByLabel("图层管理").click();
  await dialog.getByLabel("隐藏投影轮廓").click();
  await dialog.getByRole("button", { name: /确\s*定/ }).click();
  await expect(dialog).toBeHidden();
  await expect(plane.locator("[data-support]")).toHaveCount(0);
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByLabel("图层管理").click();
  await dialog.getByLabel("显示投影轮廓").click();
  await dialog.getByRole("button", { name: /确\s*定/ }).click();
  await expect(dialog).toBeHidden();
  await expect(plane.locator('[data-support="CIRCLE"]')).toHaveCount(4);
  await root.getByRole("button", { name: "调整视图" }).click();
  const front = svg.locator('[data-view="FRONT"]');
  const b = (await front.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2 + 18, { steps: 4 });
  await page.mouse.up();
  expect((await front.boundingBox())!.x).toBeGreaterThan(b.x + 15);
  await page.mouse.wheel(0, 120);
  await dialog.getByLabel("逆时针旋转90度").click();
  await expect(svg.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /rotate\(90\) scale\(0.5\)/);
  await dialog.getByRole("button", { name: /应\s*用/ }).click();
  await expect(dialog).toBeHidden();
  await expect(plane.locator('[data-projection="FRONT"]')).toHaveAttribute(
    "transform",
    /rotate\(90\) scale\(0.5\)/,
  );
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /rotate\(0\) scale\(1\)/);
});
