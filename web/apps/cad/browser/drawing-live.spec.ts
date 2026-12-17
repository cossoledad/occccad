import { test, expect, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function chooseOption(scope: Locator, label: string, option: string) {
  const field = scope.getByRole("combobox", { name: label, exact: true });
  await field.click();
  const popup = scope.page().locator(".cad-select-popup:visible");
  await expect(popup).toBeVisible();
  await popup.locator(".ant-select-item-option").filter({ hasText: option }).first().click();
  await expect(popup).toHaveCount(0);
}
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
  await page.getByRole("button", { name: "选项", exact: true }).click();
  await page.getByText("导航与捕获", { exact: true }).click();
  await page.getByText("延伸至画板边界", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const area = (await plane.boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.41, area.y + area.height * 0.35);
  const hair = plane.locator("[data-crosshair='100']");
  await expect(hair).toBeVisible();
  const extent = await hair.evaluate((el) => {
    const b = (el as SVGPathElement).getBBox();
    return [b.x, b.y, b.width, b.height];
  });
  expect(extent).toEqual([0, 0, area.width, area.height]);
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
  await expect(root.getByLabel("制图属性").locator("button,input,select")).toHaveCount(0);
  await button("编辑对象").click();
  await page.getByLabel("驱动尺寸").fill("30");
  await change("diameter", () => page.getByRole("button", { name: "约束尺寸" }).click());
  await expect(root.getByText("直径 30 mm")).toBeVisible();
  await button("标注").click();
  await change("dimension", () => command("36,20"));
  await expect(plane.getByText("Ø30")).toBeVisible();
  const label = plane.getByText("Ø30");
  const pos = (await label.boundingBox())!;
  // Hold the command before sending so a fast local server cannot hide a flash
  // of the old label between pointer-up and the accepted drawing revision.
  async function dropDimension(outcome: "cancel" | "reject" | "save") {
    await page.mouse.move(pos.x + pos.width / 2, pos.y + pos.height / 2);
    await page.mouse.down();
    await page.mouse.move(pos.x + 60, pos.y - 42, { steps: 5 });
    const dragged = (await label.boundingBox())!;
    expect(dragged.x).toBeGreaterThan(pos.x + 30);
    if (outcome === "cancel") {
      await page.keyboard.press("Escape");
      await page.mouse.up();
      return;
    }
    const gate = await page.evaluateHandle(async () => {
      const { api } = await import("/src/api/client.ts");
      const send = api.command;
      let release!: (fail: boolean) => void;
      const wait = new Promise<boolean>((resolve) => {
        release = resolve;
      });
      api.command = async (...args) => {
        api.command = send;
        if (await wait) throw new Error("DRAWING_DIMENSION_INVALID");
        return send(...args);
      };
      return release;
    });
    await page.mouse.up();
    await expect(root).toHaveAttribute("aria-busy", "true");
    await page.mouse.move(pos.x + 120, pos.y);
    const held = (await label.boundingBox())!;
    expect(held.x).toBeCloseTo(dragged.x, 1);
    expect(held.y).toBeCloseTo(dragged.y, 1);
    await gate.evaluate((resume, reject) => resume(reject), outcome === "reject");
    await gate.dispose();
    await ready();
    const final = (await label.boundingBox())!;
    const expected = outcome === "save" ? dragged : pos;
    expect(final.x).toBeCloseTo(expected.x, 1);
    expect(final.y).toBeCloseTo(expected.y, 1);
  }
  const beforeDrag = await root.getAttribute("data-version");
  for (const outcome of ["cancel", "reject"] as const) {
    await dropDimension(outcome);
    await expect(root).toHaveAttribute("data-version", beforeDrag!);
    expect((await label.boundingBox())!.x).toBeCloseTo(pos.x, 1);
  }
  await change("drag dimension", () => dropDimension("save"));
  await change("undo dimension move", () => root.getByLabel("撤销").click());
  expect((await label.boundingBox())!.x).toBeCloseTo(pos.x, 1);
  await change("redo dimension move", () => root.getByLabel("重做").click());
  expect((await label.boundingBox())!.x).toBeGreaterThan(pos.x + 30);
  await page.keyboard.press("Escape");
  const inspector = root.getByLabel("制图属性");
  await root.getByLabel("工程图结构树").getByText("图页 1", { exact: false }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "属性…" }).click();
  await expect(page.getByRole("dialog").getByLabel("纸张")).toBeVisible();
  await expect(inspector.locator("button,input,select")).toHaveCount(0);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("图名")).toHaveValue(name);
  await expect(dialog.getByLabel("所有者")).not.toHaveValue("");
  await expect(dialog.getByLabel("制图", { exact: true })).not.toHaveValue("");
  await expect(dialog.getByLabel("制图日期")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(dialog.getByLabel("发放日期")).toHaveValue("");
  const status = dialog.getByLabel("状态", { exact: true });
  await expect(status).toHaveValue("草稿");
  const visibleStatus = (await status.boundingBox())!;
  const footer = (await dialog.getByRole("button", { name: /确\s*定/ }).boundingBox())!;
  expect(visibleStatus.y + visibleStatus.height).toBeLessThan(footer.y);
  await dialog.getByLabel("图号").click();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("所有者")).toBeFocused();
  for (const step of ["所有者", "图号", "图名", "中心 Y", "中心 X", "图框"]) {
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const active = document.activeElement!;
            const box = active.closest(".ant-select") ?? active;
            const style = getComputedStyle(box);
            return [
              box.closest("label")?.textContent?.trim(),
              style.outlineWidth,
              style.outlineOffset,
              style.boxShadow,
            ];
          }),
        { timeout: 1500 },
      )
      .toEqual([expect.stringContaining(step), "1px", "-2px", "none"]);
    if (step === "所有者") await dialog.screenshot({ path: testInfo.outputPath("settings.png") });
    await page.keyboard.press("Shift+Tab");
  }
  const propertyBox = (await dialog.boundingBox())!;
  expect(propertyBox.x + propertyBox.width / 2).toBeLessThan(page.viewportSize()!.width / 2);
  const size = dialog.getByRole("combobox", { name: "纸张" });
  await size.click();
  await expect(size).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(size).toHaveAttribute("aria-expanded", "false");
  await expect(dialog).toBeVisible();
  await chooseOption(dialog, "比例", "1∶2");
  await expect(dialog.getByLabel("比例")).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button("图页设置")).toHaveCSS("outline-style", "none");
  await root.getByRole("tab", { name: "图页 1" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "图页设置…" }).click();
  await expect(dialog).toContainText("1∶1");
  await chooseOption(dialog, "比例", "1∶2");
  await chooseOption(dialog, "纸张", "A3");
  await change("sheet", () => dialog.getByRole("button", { name: /确\s*定/ }).click());
  await button("图层管理").click();
  await chooseOption(dialog, "线宽", "0.70 mm");
  await dialog.locator(".ant-color-picker-trigger").click();
  const picker = page.locator(".ant-color-picker-panel:visible");
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(dialog).toContainText("0.70 mm");
  await change("pen", () => dialog.getByRole("button", { name: /确\s*定/ }).click());
  await expect(plane.locator("[data-frame]")).toContainText("1:2");
  await button("文字").click();
  await dialog.getByLabel("文字内容").fill("去毛刺");
  await chooseOption(dialog, "文字对齐", "居中");
  await expect(plane.locator("[data-text-origin]")).toHaveCount(1);
  const bounds = (await plane.boundingBox())!;
  const boundary = plane.locator("[data-text-origin]");
  const initial = (await boundary.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.22);
  await expect.poll(async () => (await boundary.boundingBox())!.x).toBeLessThan(initial.x - 20);
  await page.mouse.click(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.22);
  await expect(plane.getByLabel("图上文字")).toBeFocused();
  await expect(plane.locator("[data-crosshair]")).toHaveCount(0);
  await expect(boundary).toBeVisible();
  await change("note", () => dialog.getByRole("button", { name: /确\s*定/ }).click());
  const reload = Date.now();
  await page.reload();
  await ready();
  console.log("reopen", Date.now() - reload);
  await expect(plane.getByText("Ø30")).toBeVisible();
  await expect(root.locator(".sheet-summary")).toContainText("A3");
  await expect(plane.getByText("去毛刺")).toBeVisible();
  await expect(plane.getByText("去毛刺")).toHaveAttribute("text-anchor", "middle");
  await expect(root.locator(".workbench-ribbon").getByLabel("图层管理")).toBeVisible();
  await root.getByText("历史", { exact: true }).click();
  await root.getByText("属性", { exact: true }).click();
  await button("图层管理").click();
  await expect(dialog).toContainText("0.70 mm");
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
  const image = card.locator(".document-thumbnail img");
  await expect(image).toBeVisible();
  await expect
    .poll(
      async () =>
        (await page.request.get("/api/documents/" + id + "/preview")).headers()["x-occccad-thumbnail-state"],
    )
    .toBe("ready");
  const cover = await page.request.get("/api/documents/" + id + "/preview");
  const tag = cover.headers()["etag"];
  expect(tag).toBeTruthy();
  expect(
    (
      await page.request.get("/api/documents/" + id + "/preview", { headers: { "If-None-Match": tag } })
    ).status(),
  ).toBe(304);
  // A ready response alone does not prove that the card replaced its placeholder.
  const expected = Array.from(await cover.body());
  expect(
    await image.evaluate(async (el) => {
      const img = el as HTMLImageElement;
      await img.decode();
      const bytes = await (await fetch(img.src)).arrayBuffer();
      return Array.from(new Uint8Array(bytes));
    }),
  ).toEqual(expected);
  await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  await card.screenshot({ path: testInfo.outputPath("cover.png") });
  for (const format of ["PDF", "DXF"]) {
    await card.locator(".card-menu").click();
    await page.getByRole("menuitem", { name: /导出/ }).click();
    const dialog = page.getByRole("dialog", { name: `导出“${name}”`, exact: true });
    await expect(dialog.getByText("STEP")).toHaveCount(0);
    await dialog.getByText(format, { exact: true }).click();
    const sent = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/api/exchange/exports"),
    );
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
  const layerGroup = root.locator(".workbench-command-group[aria-label=图层]");
  const currentLayer = layerGroup.getByRole("combobox", { name: "当前图层" });
  await currentLayer.click();
  const menu = page.locator(".cad-select-popup:visible");
  await expect(menu.locator(".drawing-layer-option")).toHaveCount(4);
  await expect(menu.getByTitle("已锁定")).toBeVisible();
  await expect(menu.locator(".drawing-stroke-sample").nth(2)).toHaveCSS("border-top-style", "dashed");
  await menu.getByText("细实线").click();
  await run("L");
  const end = point(60, 30);
  await page.mouse.move(end.x, end.y);
  await expect(plane.getByText("端点")).toBeVisible();
  await click(60, 30);
  await run("@20<45");
  await edit(() => button("完成").click());
  await expect(plane.locator("[data-item]")).toHaveCount(5);
  const beforeStretch = await root.getAttribute("data-version");
  await run("S", "70,40", "80,50");
  await expect(root.getByText("框内没有可拉伸的对象")).toBeVisible();
  await expect(root).toHaveAttribute("data-version", beforeStretch!);
  await edit(() => run("80,50", "70,40", "D", "10,0"));
  const view = await page.evaluate(async () => {
    const { restApi } = await import("/src/api.ts");
    return (await restApi.getDocument(location.pathname.split("/").at(-1)!)).drawing!.sheets[0];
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
  await button("取点").click();
  await click(60, 10);
  await expect(plane.locator("[data-dimension-point]")).toHaveCount(1);
  const midpoint = point(37.5, 10);
  await page.mouse.move(midpoint.x, midpoint.y);
  await expect(plane.locator('[data-snap="中点"]')).toBeVisible();
  await click(37.5, 10);
  await expect(plane.locator("[data-dimension-point]")).toHaveCount(2);
  await page.keyboard.press("Backspace");
  await expect(plane.locator("[data-dimension-point]")).toHaveCount(1);
  await expect(button("取点")).toHaveAttribute("aria-pressed", "true");
  await click(37.5, 10);
  await expect(plane.locator("[data-dimension-point]")).toHaveCount(2);
  await edit(() => click(46, -6));
  await expect(plane.getByText("22.5", { exact: true })).toBeVisible();
  await edit(() => button("撤销").click());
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
    return (
      await restApi.getDocument(location.pathname.split("/").at(-1)!)
    ).drawing!.sheets[0].constraints.map((c) => c.kind);
  });
  expect(kinds.sort()).toEqual(["COINCIDENT", "HORIZONTAL", "VERTICAL"]);
  await edit(() => button("新建图页").click());
  await expect(root.getByRole("tab", { name: "图页 2" })).toHaveAttribute("aria-selected", "true");
  await expect(plane.locator("[data-item]")).toHaveCount(0);
  await expect(plane.locator("[data-frame]")).toContainText("2 / 2");
  await button("文字").click();
  await click(-60, 30);
  const input = plane.getByLabel("图上文字");
  await expect(input).toBeFocused();
  await input.fill("DETAIL B");
  const during = await plane.locator("[data-note]").boundingBox();
  await edit(() => input.press("Enter"));
  expect((await plane.locator("[data-note]").boundingBox())!.y).toBeCloseTo(during!.y, 1);
  await expect(plane.getByText("DETAIL B")).toBeVisible();
  const text = plane.getByText("DETAIL B");
  await text.click();
  await expect(input).toHaveCount(0);
  const textX = (await text.boundingBox())!.x;
  await edit(() => run("M", "0,0", "@12,0"));
  expect((await text.boundingBox())!.x).toBeCloseTo(textX + 12 * z, 0);
  await text.click();
  await edit(() => run("M", "D", "-12,0"));
  expect((await text.boundingBox())!.x).toBeCloseTo(textX, 0);
  await text.click();
  await edit(() => run("M", "12,0", ""));
  expect((await text.boundingBox())!.x).toBeCloseTo(textX + 12 * z, 0);
  await text.dblclick();
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await page.keyboard.press("Escape");
  const original = await root.getAttribute("data-version");
  await run("L", "-45,50", "30,50", "10,20");
  const hover = async (x: number, y: number, label: string) => {
    const p = point(x, y);
    await page.mouse.move(p.x, p.y);
    await expect(plane.locator('[data-snap="' + label + '"]')).toBeVisible();
  };
  await hover(-7.5, 50, "中点");
  await hover(10, 50, "垂足");
  await hover(-21, 50, "最近点");
  await page.keyboard.press("Escape");
  await expect(root).toHaveAttribute("data-version", original!);
  const frame = plane.locator('[data-border="top"]');
  const box = (await frame.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.28, box.y + box.height / 2);
  await expect(frame.locator("path").first()).toHaveAttribute("stroke", "#1677ff");
  await page.keyboard.press("Escape");
  await run("L");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 1);
  await expect(plane.getByText("中点", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  if ((await button("自动约束").getAttribute("aria-pressed")) === "true") await button("自动约束").click();
  await edit(() => run("L", "-72,-12", "-25,-10", ""));
  await button("水平").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await edit(() => click(-50, -11));
  await expect(plane.locator(".drawing-badge")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await click(-50, -12);
  await expect(plane.locator(".drawing-badge")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await button("显示约束").click();
  await edit(() => run("REC", "15,5", "55,35"));
  await expect(plane.locator(".drawing-badge")).toHaveCount(1);
  await edit(() => button("撤销").click());
  await button("自动约束").click();
  await edit(() => run("REC", "15,5", "55,35"));
  await expect(plane.locator(".drawing-badge")).toHaveCount(9);
  await expect(plane.locator('[data-relation="COINCIDENT"]')).toHaveCount(4);
  await expect(plane.locator('[data-relation="VERTICAL"]')).toHaveCount(2);
  await expect(plane.locator('[data-relation="HORIZONTAL"]')).toHaveCount(3);
  await edit(() => button("撤销").click());
  await expect(plane.locator(".drawing-badge")).toHaveCount(1);
  await click(-50, -12);
  await edit(() => button("固定").click());
  await expect(plane.locator(".drawing-badge")).toHaveCount(2);
  await edit(() => run("L", "-15,-7", "-5,18", ""));
  await button("重合").click();
  const firstEnd = point(-25, -12);
  await page.mouse.move(firstEnd.x + 3, firstEnd.y);
  await expect(plane.locator('[data-snap="端点"]')).toBeVisible();
  await click(-25, -12);
  await edit(() => click(-15, -7));
  await expect(plane.locator('[data-relation="COINCIDENT"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  const attached = await page.evaluate(async () => {
    const { restApi } = await import("/src/api.ts");
    return (
      await restApi.getDocument(location.pathname.split("/").at(-1)!)
    ).drawing!.sheets[1].constraints.find((c) => c.kind === "COINCIDENT");
  });
  expect(attached?.references.map((r) => r.subElement)).toEqual(["END", "START"]);
  const rev = await root.getAttribute("data-version");
  await root.getByRole("tab", { name: "图页 1" }).click();
  await expect(plane.getByText("DETAIL B")).toHaveCount(0);
  await expect(root).toHaveAttribute("data-version", rev!);
  await root.getByRole("tab", { name: "图页 2" }).dblclick();
  await page.getByLabel("图页名称").fill("局部详图");
  await edit(() =>
    page
      .getByRole("dialog", { name: "重命名图页" })
      .getByRole("button", { name: /确\s*定/ })
      .click(),
  );
  await expect(root.getByRole("tab", { name: "局部详图" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("sheets.png") });
  await edit(() => button("撤销").click());
  await expect(root.getByRole("tab", { name: "图页 2" })).toBeVisible();
  await page.reload();
  await ready();
  await root.getByRole("tab", { name: "图页 2" }).click();
  await expect(plane.getByText("DETAIL B")).toBeVisible();
  const job = await page.evaluate(async () => {
    const { restApi } = await import("/src/api.ts");
    return restApi.startExport(location.pathname.split("/").at(-1)!, "DXF");
  });
  const jobPath = "/api/jobs/" + job.id;
  await expect.poll(async () => (await (await page.request.get(jobPath)).json()).state).toBe("SUCCEEDED");
  const archive = await page.request.get(jobPath + "/download");
  expect(archive.headers()["content-type"]).toContain("application/zip");
  expect(archive.headers()["content-disposition"]).toMatch(/\.zip/i);
  expect((await archive.body()).subarray(0, 2).toString()).toBe("PK");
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
  await expect(root.getByTestId("drawing-plane")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(svg.locator("[data-view-base]")).toHaveCount(1);
  const preview = svg.locator('[data-view="FRONT"]');
  const start = (await preview.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await preview.boundingBox())!.width).toBeGreaterThan(start.width);
  await expect(dialog.getByLabel("视图比例")).toHaveValue(/^1(?:\.0+)?$/);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await preview.boundingBox())!.width).toBeCloseTo(start.width, 2);
  await page.keyboard.press("Escape");
  await expect(svg.locator("[data-view-base]")).toHaveCount(0);
  await dialog.getByText("三视图").click();
  await expect(svg.locator("[data-view]")).toHaveCount(3);
  await expect(svg.locator('[data-projection="LEFT"] path[data-ink]').first()).toHaveAttribute("d", /M/);
  await page.screenshot({ path: info.outputPath("projection.png") });
  expect(calls).toBe(3);
  await expect(svg.locator("[data-ink]")).toHaveCount(3);
  await dialog.getByText("显示隐藏线").click();
  await expect(svg.locator("[data-ink]")).toHaveCount(4);
  await dialog.getByText("1 ∶ 2", { exact: true }).click();
  await expect(svg.locator('[data-projection="FRONT"]')).toHaveAttribute("transform", /scale\(0.5\)/);
  expect(calls).toBe(3);
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await expect(dialog).toBeHidden();
  await expect(root).toHaveAttribute("data-version", version!);
  await root.getByRole("button", { name: "添加投影" }).click();
  await dialog.getByText("轴测", { exact: true }).click();
  await expect(svg.locator('[data-projection="ISO"] [data-ink]')).toHaveCount(1);
  const commandField = root.getByLabel("命令行");
  const placeAt = async (value: string) => {
    await commandField.fill(value);
    await commandField.press("Enter");
  };
  await placeAt("10,0");
  await expect(svg.locator("[data-view-base]")).toHaveCount(1);
  await dialog.getByRole("button", { name: "逆时针旋转90度", exact: true }).click();
  await expect(svg.locator('[data-projection="ISO"]')).toHaveAttribute("transform", /rotate\(90\)/);
  await placeAt("@15,16");
  await expect(dialog).toBeHidden();
  const iso = root.getByTestId("drawing-plane").locator('[data-projection="ISO"]');
  await expect(iso).toHaveCount(1);
  const drawing = await page.evaluate(
    async (id) => (await (await import("/src/api.ts")).restApi.getDocument(id)).drawing!.sheets[0],
    id,
  );
  expect(drawing.sheet.title).toBe(name);
  const placed = drawing.views![0];
  expect(placed.direction).toBe("ISO");
  expect(placed.showHidden).toBe(false);
  expect(placed.position.x).toBeCloseTo(25, 5);
  expect(placed.position.y).toBeCloseTo(6, 5);
  await page.screenshot({ path: info.outputPath("iso.png") });
  await page.reload();
  await expect(iso.locator("[data-ink]")).toHaveCount(1);
  const projectedCenter = await iso.evaluate(async (el, view) => {
    const { restApi: api } = await import("/src/api.ts");
    const projection = await api.previewPartProjection(view.partId, view.revisionId, "ISO");
    const rim = projection.curves.find(
      (c) => !c.hidden && "ellipse" in c && c.ellipse && Math.hypot(c.ellipse.major.x, c.ellipse.major.y) > 9,
    );
    if (!rim || !("ellipse" in rim) || !rim.ellipse) throw Error("expected projected bore");
    const center = rim.ellipse.center;
    const { x, y } = new DOMPoint(center.x, center.y).matrixTransform((el as SVGGElement).getScreenCTM()!);
    return { x, y };
  }, placed);
  await root.getByRole("button", { name: "直线", exact: true }).click();
  await page.mouse.move(projectedCenter.x, projectedCenter.y);
  await expect(root.locator('[data-snap="椭圆中心"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await root.getByLabel("撤销").click();
  await expect(iso).toHaveCount(0);
  await root.getByRole("button", { name: "添加投影" }).click();
  await dialog.getByText("三视图").click();
  await expect(svg.locator("[data-ink]")).toHaveCount(3);
  // A base from the draft and a target on the existing frame must use the same sheet cursor.
  const draft = await svg
    .locator('[data-projection="FRONT"] [data-ink]')
    .first()
    .evaluate((el) => {
      const path = el as SVGPathElement;
      const { x, y } = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
      return { x, y };
    });
  await page.mouse.move(draft.x, draft.y);
  await expect(root.locator("[data-snap]")).toBeVisible();
  await page.mouse.click(draft.x, draft.y);
  await expect(svg.locator("[data-view-base]")).toHaveCount(1);
  const frameTop = (await root.locator('[data-border="top"]').boundingBox())!;
  await page.mouse.move(frameTop.x + frameTop.width / 2, frameTop.y + frameTop.height / 2);
  await expect(root.locator('[data-snap="中点"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("placement.png") });
  await page.keyboard.press("Escape");
  await expect(svg.locator("[data-view-base]")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  for (const dir of ["俯视", "左视"]) {
    await dialog.getByRole("button", { name: dir, exact: true }).click();
    await dialog.getByText("显示隐藏线").click();
  }
  await dialog.getByRole("button", { name: "放置视图" }).click();
  await expect(dialog).toBeHidden();
  const plane = page.getByTestId("drawing-plane");
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator("[data-projection]")).toHaveCount(0);
  await root.getByRole("button", { name: "重做", exact: true }).click();
  await expect(plane.locator("[data-projection]")).toHaveCount(3);
  await root.getByRole("button", { name: "从模型提取尺寸" }).click();
  const extract = page.locator('[data-command-panel="drawing-extract"]');
  const length = extract.locator(".extract-row").filter({ hasText: "长度" }).first();
  await expect(length).toContainText("20");
  await length.hover();
  await expect(plane.locator('[data-dimension][color="#008474"]')).toHaveCount(1);
  await length.click();
  await extract.getByRole("button", { name: "已选", exact: true }).click();
  await expect(extract.locator(".extract-row")).toHaveCount(1);
  await expect(plane.locator('[data-dimension][color="#1269ef"]')).toHaveCount(1);
  await extract.getByRole("button", { name: "全部", exact: true }).click();
  await extract.getByLabel("搜索尺寸").fill("Radius");
  await expect(extract.getByRole("button", { name: "添加 (1)" })).toBeEnabled();
  await extract.getByRole("button", { name: "添加 (1)" }).click();
  await expect(extract).toBeHidden();
  await expect(plane.locator("[data-dimension]")).toHaveCount(1);
  const source = await page.evaluate(
    async (id) =>
      (await (await import("/src/api.ts")).restApi.getDocument(id)).drawing!.sheets[0].dimensions[0].source,
    id,
  );
  expect(source?.featureId).toBeTruthy();
  expect(source?.parameterId).toBeTruthy();
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator("[data-dimension]")).toHaveCount(0);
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
  await expect(root.locator(".sheet-summary")).toBeVisible();
  await tree.getByText("主视图", { exact: true }).click();
  await expect(plane.locator('[data-projection="FRONT"] [data-view-boundary]')).toHaveCount(1);
  const boundary = plane.locator('[data-projection="FRONT"] [data-view-boundary]');
  const vb = (await boundary.boundingBox())!;
  await page.mouse.click(vb.x + 2, vb.y + vb.height * 0.5, { button: "right" });
  const properties = page.getByRole("dialog", { name: "视图属性" });
  await expect(properties).toBeVisible();
  await properties.getByText("显示相切边").click();
  await page.keyboard.press("Escape");
  await expect(properties).toBeHidden();
  await tree.getByText("主视图", { exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /属性/ }).click();
  await expect(properties.getByRole("checkbox", { name: "显示相切边" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(root).toHaveAttribute("data-version", initialVersion!);
  const midProjection = async (dir: string) =>
    plane
      .locator('[data-direction="' + dir + '"][data-support="LINE"] path')
      .first()
      .evaluate((el) => {
        const edge = el as SVGPathElement;
        const { x, y } = edge
          .getPointAtLength(edge.getTotalLength() / 2)
          .matrixTransform(edge.getScreenCTM()!);
        return { x, y };
      });
  await expect(tree.getByText(/补绘|标注|绘图区/)).toHaveCount(0);
  await tree.getByText("来源", { exact: true }).click({ button: "right" });
  await expect(page.locator(".specification-tree-context-menu:visible")).toHaveCount(0);
  const auto = root.getByRole("button", { name: "自动约束", exact: true });
  if ((await auto.getAttribute("aria-pressed")) !== "true") await auto.click();
  const top = await midProjection("TOP"),
    other = await midProjection("LEFT");
  await root.getByRole("button", { name: "直线", exact: true }).click();
  await page.mouse.move(top.x, top.y);
  await expect(plane.getByText("中点", { exact: true })).toBeVisible();
  await page.mouse.click(top.x, top.y);
  await expect(tree.locator(".specification-tree-row.selected")).toContainText("图页 1");
  await page.mouse.move(other.x, other.y);
  await expect(plane.getByText("中点", { exact: true })).toBeVisible();
  await page.mouse.click(other.x, other.y);
  const linkedRev = await root.getAttribute("data-version");
  await root.getByRole("button", { name: "完成", exact: true }).click();
  await expect(root).not.toHaveAttribute("data-version", linkedRev!);
  const links = await page.evaluate(async (id) => {
    const { restApi } = await import("/src/api.ts");
    return (await restApi.getDocument(id)).drawing!.sheets[0].links!;
  }, id);
  expect(links.map((l) => [l.end, l.anchor])).toEqual([
    ["START", "MID"],
    ["END", "MID"],
  ]);
  expect(links[0].supportId.split(":")[0]).not.toBe(links[1].supportId.split(":")[0]);
  await auto.click();
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(plane.locator(".item:not([data-support],[data-ink-stroke],[data-note])")).toHaveCount(0);
  await tree.getByText("主视图", { exact: true }).click();
  for (const dir of ["TOP", "LEFT"]) {
    await root.getByRole("button", { name: "标注", exact: true }).click();
    const target = plane.locator('[data-direction="' + dir + '"][data-support="LINE"] path').first();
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
  // Start outside the active view. Centres have no painted SVG hit target.
  const centers = await plane.locator('[data-direction="FRONT"][data-support="CIRCLE"]').evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .map((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 }))
      .sort((a, b) => a.y - b.y)
      .slice(0, 2),
  );
  const clickPair = async (pair: { x: number; y: number }[], value: string, role?: string) => {
    await root.getByRole("button", { name: "标注", exact: true }).click();
    for (const q of pair) {
      await page.mouse.move(q.x, q.y);
      if (role) await expect(plane.locator('[data-snap="' + role + '"]')).toBeVisible();
      await page.mouse.click(q.x, q.y);
    }
    if (role) await expect(plane.locator("[data-dimension-point]")).toHaveCount(2);
    const before = await root.getAttribute("data-version");
    await root.getByLabel("命令行").fill("46,38");
    await root.getByLabel("命令行").press("Enter");
    await expect(root).not.toHaveAttribute("data-version", before!);
    await expect(plane.getByText(value, { exact: true }).first()).toBeVisible();
    await expect(root).toHaveAttribute("aria-busy", "false");
  };
  await clickPair(centers, "68", "圆心");
  const saved = await page.evaluate(async (id) => {
    const { restApi } = await import("/src/api.ts");
    return (await restApi.getDocument(id)).drawing!.sheets[0].dimensions.at(-1);
  }, id);
  expect(saved).toMatchObject({ anchor: "CENTER", secondAnchor: "CENTER", kind: "DISTANCE" });
  await root.getByLabel("撤销").click();
  await expect(plane.getByText("68", { exact: true })).toHaveCount(0);
  await root.getByRole("button", { name: "标注", exact: true }).click();
  await root.getByRole("button", { name: "取点", exact: true }).click();
  for (const at of [top, other]) await page.mouse.click(at.x, at.y);
  await expect(plane.locator("[data-dimension-point]")).toHaveCount(2);
  await root.getByLabel("命令行").fill("46,38");
  await root.getByLabel("命令行").press("Enter");
  await expect(plane.locator("[data-dimension] text").filter({ hasText: "(P)" })).toHaveCount(1);
  await root.getByLabel("撤销").click();
  await expect(plane.locator("[data-dimension] text").filter({ hasText: "(P)" })).toHaveCount(0);
  const virtual = plane.locator(
    '[data-direction="TOP"][data-hidden=true][data-support=LINE] path:first-child',
  );
  await expect(virtual).toHaveCount(2);
  // Two pairs of aligned small holes produce four distinct ink spans.
  // Each is drawn once and exposes two named sources only after picking.
  const overlapping=plane.locator('[data-direction="TOP"][data-hidden=true][data-candidates="2"] path:first-child');
  await expect(overlapping).toHaveCount(4);
  const coincidence=await overlapping.first().evaluate(el=>{
    const path=el as SVGPathElement;
    const {x,y}=path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM()!);
    return {x,y}
  })
  await root.getByRole("button",{name:"标注",exact:true}).click();
  await page.mouse.click(coincidence.x,coincidence.y)
  const choices=plane.locator(".drawing-pick-list button");
  await expect(choices).toHaveCount(2)
  expect(new Set(await choices.allTextContents()).size).toBe(2)
  await choices.first().hover()
  await page.keyboard.press("Escape")
  await expect(choices).toHaveCount(0)
  await expect(plane).toHaveAttribute("data-tool","dimension")
  await page.keyboard.press("Escape")

  const walls = await virtual.evaluateAll((els) =>
    els.map((el) => {
      const path = el as SVGPathElement;
      const { x, y } = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
      return { x, y };
    }),
  );
  await root.getByRole("button", { name: "直线", exact: true }).click();
  await page.mouse.move(walls[0].x, walls[0].y);
  await expect(plane.locator('[data-snap="中点"]')).toBeVisible();
  await page.keyboard.press("Escape");
  const wallDims = plane.getByText("20", { exact: true });
  const previousCount = await wallDims.count();
  await clickPair(walls, "20");
  await expect(wallDims).toHaveCount(previousCount + 1);
  await root.getByLabel("图层管理").click();
  await dialog.getByLabel("隐藏投影虚线").click();
  await dialog.getByRole("button", { name: /确\s*定/ }).click();
  await expect(dialog).toBeHidden();
  await expect(plane.locator("[data-hidden=true][data-support]")).toHaveCount(0);
  await expect(wallDims).toHaveCount(previousCount + 1);
  await root.getByLabel("撤销").click();
  await expect(plane.locator("[data-hidden=true][data-support]")).toHaveCount(4);
  await root.getByLabel("撤销").click();
  await expect(wallDims).toHaveCount(previousCount);
  await expect(root).toHaveAttribute("aria-busy", "false");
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
  await root.getByRole("button", { name: "编辑对象" }).click();
  await page.getByText("添加同心圆").click();
  await expect(
    plane.locator(
      ".item:not([data-support],[data-ink-stroke],[data-note]),.chosen:not([data-support],[data-ink-stroke],[data-note])",
    ),
  ).toHaveCount(4);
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
  // One sheet window includes annotations, editable geometry and all three projections.
  const windowBounds = (await plane.boundingBox())!;
  await page.mouse.move(windowBounds.x + 5, windowBounds.y + 5);
  await page.mouse.down();
  await page.mouse.move(windowBounds.x + windowBounds.width - 5, windowBounds.y + windowBounds.height - 5, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(plane.locator("[data-dimension]")).toHaveCount(3);
  await expect(plane.locator("[data-note]")).toHaveCount(3);
  await expect(plane.locator("[data-view-boundary]")).toHaveCount(3);
  await page.keyboard.press("Delete");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /删\s*除/ })
    .click();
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
  const sourceNode = tree.locator("[data-tree-key=part]");
  const updateMenu = page.getByRole("menuitem", { name: "更新", exact: true });
  await expect(root.locator(".workbench-inspector")).not.toContainText("来源零件");
  await sourceNode.click({ button: "right" });
  await expect(updateMenu).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitem", { name: "属性…" }).click();
  await expect(dialog).toHaveAccessibleName("来源零件属性");
  await expect(dialog).toContainText("已同步");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await change(false);
  await sourceNode.click({ button: "right" });
  await expect(tree.getByLabel("待更新")).toBeVisible();
  await updateMenu.click();
  await expect(dialog.getByText("Ø24", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Ø20 → Ø24 mm|个视图/)).toHaveCount(0);
  const comparison = dialog.getByTestId("update-comparison");
  const camera = await comparison.getAttribute("viewBox");
  await dialog.getByRole("button", { name: "更新前", exact: true }).click();
  await expect(comparison.getByText("Ø20", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "接受更新" })).toBeDisabled();
  await dialog.getByRole("button", { name: "更新后", exact: true }).click();
  await expect(comparison.getByText("Ø24", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "整合对比" }).click();
  await expect(comparison).toHaveAttribute("viewBox", camera!);
  await expect(comparison.getByText("Ø20", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("update.png") });
  await dialog.getByText("接受更新").click();
  await expect(dialog).toBeHidden();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByLabel("撤销").click();
  await expect(plane.getByText("Ø20")).toBeVisible();
  await root.getByLabel("重做").click();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await change(true);
  await sourceNode.click({ button: "right" });
  await expect(tree.getByLabel("待更新")).toBeVisible();
  await updateMenu.click();
  const locate = dialog.getByRole("button", { name: /断连对象不出图/ });
  await expect(locate).toBeVisible();
  await expect(comparison).toBeVisible();
  const width = () => comparison.evaluate((el) => (el as SVGSVGElement).viewBox.baseVal.width);
  const whole = await width();
  await locate.click();
  await expect.poll(width).toBeLessThan(whole / 2);
  await dialog.getByRole("button", { name: "适合图形", exact: true }).click();
  // SVG text bounds can vary slightly between zoom levels when fitting again.
  await expect.poll(async () => (await width()) / whole).toBeCloseTo(1, 2);
  await locate.click();
  await expect.poll(width).toBeLessThan(whole / 2);
  await expect(dialog.getByRole("button", { name: /选择替代边/ })).toHaveCount(0);
  await dialog.getByText("接受更新").click();
  await expect(dialog).toBeHidden();
  await expect(plane.getByText("Ø24")).toBeVisible();
  await expect(plane.locator("[data-detached=true]")).toHaveCount(2);
  await expect(tree.getByLabel("已断连")).toHaveCount(0);
  await root.getByRole("button", { name: "编辑对象" }).click();
  await page.getByRole("button", { name: "2 项断连 · 不出图" }).click();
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
  await expect(root.getByRole("button", { name: "调整视图" })).toHaveCount(0);
  const front = plane.locator('[data-projection="FRONT"]');
  const position = await front.getAttribute("transform");
  const enter = async (text: string) => {
    const field = root.getByLabel("命令行");
    await field.fill(text);
    await field.press("Enter");
  };
  await tree.getByText("主视图", { exact: true }).click();
  await page.keyboard.press("Escape");
  await enter("M");
  const base = await midProjection("FRONT");
  await page.mouse.click(base.x, base.y);
  await enter("");
  await page.mouse.move(base.x, base.y);
  await expect(plane.locator('[data-snap="中点"]')).toBeVisible();
  await page.mouse.click(base.x, base.y);
  const edge = (await plane.locator('[data-border="top"]').boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await expect(plane.locator('[data-snap="中点"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(front).toHaveAttribute("transform", position!);
  await tree.getByText("主视图", { exact: true }).click();
  await enter("M");
  await enter("0,0");
  await enter("@15,8");
  await expect(front).not.toHaveAttribute("transform", position!);
  await expect(root).toHaveAttribute("aria-busy", "false");
  await tree.getByText("主视图", { exact: true }).click();
  await enter("RO");
  await enter("0,0");
  await enter("90");
  await expect(front).toHaveAttribute("transform", /rotate\(90\) scale\(1\)/);
  await expect(plane.getByText("Ø24")).toBeVisible();
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(front).toHaveAttribute("transform", /rotate\(0\) scale\(1\)/);
  await root.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(front).toHaveAttribute("transform", position!);
});
