/** Browser UI fixtures only; domain and authorization are tested separately against MongoDB. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { chromium } from "playwright-core";
async function main() {
  const app = express();
  app.use(express.static("apps/pharmacist/dist"));
  app.get("*", (_req, res) =>
    res.sendFile(resolve("apps/pharmacist/dist/index.html")),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const port = (server.address() as any).port;
  const browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
      chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1024 },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const dir =
    process.env.PHARMACIST_SCREENSHOT_DIR ?? "/tmp/amicure-pharmacist-ui";
  mkdirSync(dir, { recursive: true });
  const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
  const findings: any[] = [];
  const oid = "000000000000000000000001",
    mid = "000000000000000000000002",
    pid = "000000000000000000000003";
  const now = new Date().toISOString();
  let signed = false;
  const account = {
    id: mid,
    name: "QA Pharmacist",
    role: "pharmacist",
    owner: true,
    storeId: pid,
    storeName: "QA Partner Pharmacy",
    storeStatus: "active",
    status: "active",
    phoneMasked: "+91******1111",
  };
  const order: any = {
    id: oid,
    state: "PENDING_PRESCRIPTION",
    paymentState: "NOT_REQUIRED",
    paymentMethod: "cod",
    version: 1,
    createdAt: now,
    itemCount: 1,
    totalPaise: 25000,
    requiresPrescription: true,
    prescriptionId: pid,
    items: [
      {
        medicineId: mid,
        name: "UI fixture medicine",
        quantity: 2,
        linePaise: 25000,
        unitPaise: 12500,
        rxRequired: true,
      },
    ],
    allowedActions: [],
    deliveryState: "UNASSIGNED",
    refundDuePaise: 0,
    timeline: [{ state: "PENDING_PRESCRIPTION", at: now }],
    ddi: {
      severity: "UNKNOWN",
      message: "Coverage is incomplete. Pharmacist verification required.",
      datasetVersion: "uncovered",
      findings: [],
      licensed: false,
    },
  };
  const stock: any = {
    id: pid,
    medicineId: mid,
    name: "UI fixture medicine",
    packSize: "10 tablets",
    onHandQty: 12,
    reservedQty: 2,
    availableQty: 10,
    pricePaise: 12500,
    lastVerifiedAt: null,
    stale: true,
    version: 0,
  };
  await page.route("**/api/v2/pharmacist/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      "/api/v2/pharmacist",
      "",
    );
    let data: any = { data: [] },
      status = 200;
    const body = () => route.request().postDataJSON();
    if (path === "/auth/refresh") {
      if (signed) data = { token: "ui-fixture", account };
      else {
        status = 401;
        data = { error: { message: "Sign in again" } };
      }
    } else if (path === "/auth/request-otp")
      data = { challengeId: "ui-challenge" };
    else if (path === "/auth/verify") {
      signed = true;
      data = { token: "ui-fixture", account };
    } else if (path === "/auth/logout") {
      signed = false;
      status = 204;
    } else if (path === "/overview")
      data = {
        counts: { PLACED: 0, PENDING_PRESCRIPTION: 1, PACKED: 0 },
        inventory: { items: 1, low: 0, unverified: 1 },
      };
    else if (path === "/orders") data = { data: [order] };
    else if (path === `/orders/${oid}`) data = order;
    else if (path === `/orders/${oid}/claim`)
      data = {
        leaseToken: "UI lease only",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        prescriptionId: pid,
      };
    else if (path === `/prescriptions/${pid}/view`)
      data = {
        url: "/logo.png",
        mimeType: "image/png",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      };
    else if (path === `/orders/${oid}/review`) {
      assert.equal(body().verificationConfirmed, true);
      assert.deepEqual(body().checkedItemIds, [mid]);
      order.version++;
      order.state = "PLACED";
      order.allowedActions = ["accept", "reject"];
      data = order;
    } else if (path === `/orders/${oid}/transition`) {
      const x = body();
      assert.equal(x.version, order.version);
      order.version++;
      order.state = x.action === "accept" ? "ACCEPTED" : "PACKED";
      order.allowedActions = x.action === "accept" ? ["pack", "reject"] : [];
      data = order;
    } else if (path === "/inventory" && route.request().method() === "POST") {
      const x = body();
      assert.equal(x.pricePaise, 12650);
      stock.onHandQty = x.onHandQty;
      stock.pricePaise = x.pricePaise;
      stock.version++;
      data = { id: pid, version: stock.version };
    } else if (path === "/inventory")
      data = {
        data: [stock],
        policy: { staleHours: null, lowStockThreshold: 5 },
      };
    else if (path === "/catalog")
      data = { data: [{ _id: mid, name: stock.name }] };
    else if (path === "/staff")
      data = { data: [{ ...account, clinicalApproved: true, version: 1 }] };
    else if (path === "/history")
      data = {
        data: [
          {
            _id: pid,
            action: "pharmacy.stock_confirmed",
            resourceId: mid,
            actorRole: "pharmacist",
            at: now,
            reason: "UI fixture count",
          },
        ],
      };
    else if (path === "/application")
      data = {
        status: "active",
        licenseNumber: "UI-LICENCE",
        registration: "UI-REG",
        clinicalApproved: true,
        documentUploadedAt: now,
      };
    else if (path === "/readiness")
      data = {
        transport: "REST polling",
        policy: { lowStock: 5, freshnessHours: null },
        capabilities: [
          { id: "inventory", label: "Inventory & freshness", available: true },
          { id: "review", label: "Prescription review", available: true },
          {
            id: "emergency",
            label: "Emergency sourcing",
            available: false,
            reason: "Awaiting approved rules and dependent integrations.",
          },
        ],
      };
    await route.fulfill({
      status,
      contentType: "application/json",
      body: status === 204 ? undefined : JSON.stringify(data),
    });
  });
  async function check(name: string) {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `${name}: horizontal overflow`,
    );
    await page.addScriptTag({ content: axe });
    const a = await page.evaluate(async () =>
      (window as any).axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      }),
    );
    findings.push({
      page: name,
      violations: a.violations.map((v: any) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n: any) => n.target),
      })),
    });
  }
  async function nav(name: string) {
    if (await page.getByLabel("Open navigation").isVisible())
      await page.getByLabel("Open navigation").click();
    await page.getByRole("link", { name, exact: true }).click();
  }
  try {
    await page.goto(`http://127.0.0.1:${port}`);
    await page
      .getByRole("heading", { name: "Welcome to your workspace." })
      .waitFor();
    await check("login");
    await page.getByLabel("Mobile number").fill("+919111111111");
    await page.getByRole("button", { name: "Send verification code" }).click();
    await page.getByLabel("Verification code", { exact: true }).fill("123456");
    await page.getByRole("button", { name: "Verify & sign in" }).click();
    await page.getByRole("heading", { name: "Good to see you, QA." }).waitFor();
    await check("desktop-overview");
    await page.screenshot({
      path: `${dir}/desktop-overview.png`,
      fullPage: true,
    });
    await nav("Prescription review");
    await page
      .getByRole("heading", { name: "Prescription review", exact: true })
      .waitFor();
    await check("prescription-queue");
    await page
      .getByRole("link", { name: "Open order #0000001", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Claim review", exact: true })
      .click();
    await page.getByRole("button", { name: "Open prescription" }).click();
    await page.getByLabel("Verify UI fixture medicine, quantity 2").check();
    await page.getByRole("button", { name: "Review approval" }).click();
    await check("clinical-approval-dialog");
    await page
      .getByLabel(
        "I verified the prescription, each item and quantity, and clinical suitability including unknown DDI coverage.",
      )
      .check();
    await page.getByRole("button", { name: "Confirm decision" }).click();
    await page
      .getByRole("button", { name: "Accept order", exact: true })
      .click();
    await page.getByLabel(/^Reason/).fill("UI fixture acceptance");
    await page.getByRole("button", { name: "Confirm decision" }).click();
    await page.getByRole("button", { name: "Confirm packing" }).click();
    await page.getByLabel(/^Reason/).fill("UI fixture items checked");
    await page.getByRole("button", { name: "Confirm decision" }).click();
    await page.getByRole("heading", { name: "Fulfilment controls" }).waitFor();
    assert.equal(order.state, "PACKED");
    await check("packed-order");
    await nav("Inventory");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await check("inventory-dialog");
    await page.getByLabel("On-hand quantity").fill("15");
    await page.getByLabel("Selling price in rupees").fill("126.50");
    await page.getByLabel(/^Reason/).fill("Physical inventory verification");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page
      .getByText("Shared inventory updated.", { exact: true })
      .waitFor();
    await check("inventory");
    await page.setViewportSize({ width: 1024, height: 900 });
    await nav("Overview");
    await page.getByRole("heading", { name: "Good to see you, QA." }).waitFor();
    await check("1024-overview");
    await page.setViewportSize({ width: 768, height: 1024 });
    await nav("Order workspace");
    await page
      .getByRole("heading", { name: "Order workspace", exact: true })
      .waitFor();
    await check("768-orders");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [name, heading] of [
      ["Store team", "Store team"],
      ["Activity log", "Activity log"],
      ["Service readiness", "Service readiness"],
      ["Store & credentials", "Store & credentials"],
    ]) {
      await nav(name);
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      await check(`mobile-${name}`);
    }
    await page.getByLabel("Color theme", { exact: true }).selectOption("dark");
    await check("mobile-dark");
    await page.screenshot({ path: `${dir}/mobile-dark.png`, fullPage: true });
    await page.reload();
    await page.getByRole("heading", { name: "Store & credentials" }).waitFor();
    await page.getByLabel("Open navigation").click();
    await page.getByLabel("Sign out").click();
    await page
      .getByRole("heading", { name: "Welcome to your workspace." })
      .waitFor();
    assert.equal(errors.length, 0, JSON.stringify(errors));
    writeFileSync(
      `${dir}/results.json`,
      JSON.stringify({ errors, findings }, null, 2),
    );
    console.log(
      JSON.stringify({ states: findings.length, errors, findings }, null, 2),
    );
    assert.equal(
      findings.flatMap((x) => x.violations).length,
      0,
      "Accessibility violations",
    );
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
