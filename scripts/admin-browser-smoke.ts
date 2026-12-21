/** UI fixture smoke test only. Network fixtures never enter the production app or database. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { chromium } from "playwright-core";

async function main() {
  const serverApp = express();
  serverApp.use(express.static("apps/admin/dist"));
  serverApp.get("*", (_req, res) =>
    res.sendFile(resolve("apps/admin/dist/index.html")),
  );
  const server = serverApp.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const address = server.address() as { port: number };
  const browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
      chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1024 },
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const identity = {
    id: "000000000000000000000001",
    name: "QA Operator",
    email: "qa@example.test",
    role: "super_admin",
    status: "active",
    version: 1,
  };
  const empty = {
    data: [],
    meta: { total: 0, hasMore: false, nextCursor: null },
  };
  const catalog: any[] = [];
  let signedIn = false;
  const now = new Date().toISOString();
  const orderId = "000000000000000000000002";
  const order = {
    _id: orderId,
    storeName: "QA pharmacy",
    state: "PLACED",
    paymentState: "CAPTURED",
    totals: { payablePaise: 25000 },
    createdAt: now,
    version: 1,
    items: [
      { medicineId: "m1", name: "UI fixture", quantity: 1, linePaise: 25000 },
    ],
    timeline: [{ state: "PLACED", at: now }],
    requests: [],
  };
  await page.route("**/api/v2/admin/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      "/api/v2/admin",
      "",
    );
    let data: any = empty;
    let status = 200;
    if (path === "/auth/refresh") {
      if (signedIn) data = { token: "ui-fixture", account: identity };
      else {
        status = 401;
        data = { error: { message: "Sign in again" } };
      }
    } else if (path === "/auth/login") {
      signedIn = true;
      data = { token: "ui-fixture", account: identity };
    } else if (path === "/auth/logout") {
      signedIn = false;
      status = 204;
    } else if (path === "/overview")
      data = {
        counts: {
          activeOrders: 1,
          delivered: 0,
          pendingStores: 0,
          refundDue: 0,
          reviewRequests: 0,
        },
        finance: { netPaise: 25000 },
        series: Array.from({ length: 14 }, (_, i) => ({
          day: `2026-12-${String(i + 1).padStart(2, "0")}`,
          orders: i === 13 ? 1 : 0,
        })),
        capabilities: [
          { id: "catalog", label: "Medicine catalog", available: true },
        ],
        generatedAt: now,
      };
    else if (path === "/orders") data = { ...empty, data: [order] };
    else if (path === `/orders/${orderId}`) data = order;
    else if (path === "/medicines" && route.request().method() === "POST") {
      const input = route.request().postDataJSON();
      assert.equal(input.mrpPaise, 12550);
      assert.equal(input.isTestData, false);
      catalog.push({
        ...input,
        _id: "000000000000000000000003",
        mrp: input.mrpPaise / 100,
        __v: 0,
      });
      data = { id: catalog[0]._id, version: 0 };
    } else if (path === "/medicines") data = { ...empty, data: catalog };
    else if (path === "/accounts") data = { data: [identity] };
    else if (path === "/sessions")
      data = {
        data: [
          { _id: "qa-session", current: true, createdAt: now, lastSeenAt: now },
        ],
      };
    else if (path === "/readiness")
      data = {
        capabilities: [
          {
            id: "catalog",
            label: "Medicine catalog",
            available: true,
            reason: "Shared catalog",
          },
          {
            id: "riders",
            label: "Rider dispatch",
            available: false,
            reason: "Owning module pending",
          },
        ],
        ddi: { licensed: false, version: "unbound" },
        limitations: ["Private production ingress verification is pending."],
      };
    await route.fulfill({
      status,
      contentType: "application/json",
      body: status === 204 ? undefined : JSON.stringify(data),
    });
  });
  const artifactDir =
    process.env.ADMIN_SCREENSHOT_DIR ?? "/tmp/amicure-admin-ui";
  mkdirSync(artifactDir, { recursive: true });
  const findings: any[] = [];
  const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
  async function check(label: string) {
    await page.locator("main").waitFor();
    if (
      !(await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ))
    ) {
      console.log(
        await page.evaluate(() =>
          [...document.querySelectorAll("*")]
            .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
            .map((e) => ({
              tag: e.tagName,
              class: e.className,
              width: e.getBoundingClientRect().width,
              right: e.getBoundingClientRect().right,
            }))
            .slice(0, 20),
        ),
      );
      await page.screenshot({
        path: `${artifactDir}/overflow.png`,
        fullPage: true,
      });
      throw new Error(`${label}: horizontal overflow`);
    }
    await page.addScriptTag({ content: axe });
    const result = await page.evaluate(async () =>
      (window as any).axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      }),
    );
    findings.push({
      page: label,
      violations: result.violations.map((x: any) => ({
        id: x.id,
        impact: x.impact,
        selectors: x.nodes.map((n: any) => n.target),
      })),
    });
  }
  try {
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Work email").fill(identity.email);
    await page
      .getByLabel("Password", { exact: true })
      .fill("UI-only fixture password");
    await page.getByLabel("Authenticator or recovery code").fill("123456");
    await page.getByRole("button", { name: "Sign in securely" }).click();
    await page.getByRole("heading", { name: "Hello, QA." }).waitFor();
    await check("desktop-overview");
    await page.screenshot({
      path: `${artifactDir}/desktop-overview.png`,
      fullPage: true,
    });
    await page
      .getByRole("link", { name: "Medicine catalog", exact: true })
      .click();
    await page.getByRole("button", { name: "Add medicine" }).click();
    await page.getByLabel("Medicine name").fill("UI smoke medicine");
    await page.getByLabel("MRP in rupees").fill("125.50");
    await page
      .getByLabel("Verified source / change reason")
      .fill("UI fixture source only");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("UI smoke medicine", { exact: true }).waitFor();
    await check("desktop-catalog");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [title, heading] of [
      ["Orders", "Orders"],
      ["Partner pharmacies", "Partner pharmacies"],
      ["Payments & reviews", "Payments & reviews"],
      ["Audit trail", "Audit trail"],
      ["Zone controls", "Zone controls"],
      ["Access & security", "Access & security"],
      ["Operations", "Operations readiness"],
    ]) {
      await page.getByLabel("Open navigation").click();
      await page.getByRole("link", { name: title, exact: true }).click();
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      await check(`mobile-${title}`);
    }
    await page.getByLabel("Toggle color theme").click();
    await check("mobile-dark");
    await page.screenshot({
      path: `${artifactDir}/mobile-dark.png`,
      fullPage: true,
    });
    await page.reload();
    await page.getByRole("heading", { name: "Operations readiness" }).waitFor();
    await page.getByLabel("Open navigation").click();
    await page.getByLabel("Sign out").click();
    await page.getByRole("button", { name: "Sign in securely" }).waitFor();
    assert.equal(errors.length, 0, JSON.stringify(errors));
    console.log(
      JSON.stringify(
        {
          mode: "UI network fixtures only; not backend integration",
          pages: findings,
          errors,
          catalogCreate: "passed",
          reload: "passed",
          logout: "passed",
          artifactDir,
        },
        null,
        2,
      ),
    );
    assert(
      !findings.some((x) =>
        x.violations.some((v: any) =>
          ["serious", "critical"].includes(v.impact),
        ),
      ),
      "Accessibility issues found; see report",
    );
  } finally {
    await browser.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
