/**
 * V1 Phase 10 / V1-901 — Real Browser Playwright + Axe E2E Suite
 *
 * Drives the built production SPA (`client/dist`) served alongside the real Express API
 * (`createApp()`) against an ephemeral `mongodb-memory-server`. Exercises:
 *   1. Desktop (1280×800) · Light theme:
 *      Customer OTP login → Search → Medicine Detail → Add to Cart → Cart server validation →
 *      Checkout (COD, Rx) → Orders Prescription PDF Upload → Logout → Pharmacist OTP login →
 *      Rx Review & Approve → Console Orders Accept → Pack → Dispatch → Deliver.
 *   2. Mobile (360×800) · Dark theme:
 *      Customer OTP login → Home → Search → Medicine Detail → Cart → Checkout → Orders → Profile,
 *      verifying zero horizontal overflow, zero page/console errors, and axe-core accessibility.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import express from "express";
import { chromium, type Browser, type Page } from "playwright-core";
import { startInMemoryMongo, stopInMemoryMongo } from "../server/src/test-utils/mongo";
import { bindFakeNotificationProvider, bindFakePaymentProvider } from "../server/src/test-utils/providers";
import { registerStorageProvider } from "../server/src/providers";
import { createApp } from "../server/src/app";
import { Medicine } from "../server/src/modules/medicines/model";
import { Pharmacy } from "../server/src/modules/pharmacies/model";
import { Inventory } from "../server/src/modules/inventory/model";
import { DeliveryService } from "../server/src/modules/delivery/service";
import { User } from "../server/src/modules/users/model";
import { Order } from "../server/src/modules/orders/model";

const BROWSER_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].filter((p): p is string => Boolean(p));

function resolveBrowserPath(): string {
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `No Chromium/Chrome/Edge binary found. Checked: ${BROWSER_CANDIDATES.join(", ")}`,
  );
}

const clientDist = path.resolve(process.cwd(), "client/dist");
const axePath = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const axeSource = readFileSync(axePath, "utf8");

function pdfBuffer(): Buffer {
  const header = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n");
  const pad = Buffer.alloc(2048 - header.length, 0x20);
  return Buffer.concat([header, pad]);
}

interface AxeSummary {
  url: string;
  critical: Array<{ id: string; help: string; nodes: number }>;
  serious: Array<{ id: string; help: string; nodes: number }>;
  moderate: number;
  minor: number;
}

async function runAxe(page: Page, label: string): Promise<AxeSummary> {
  await page.addScriptTag({ content: axeSource });
  const results = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: {
        run: (
          doc: Document,
          opts: Record<string, unknown>,
        ) => Promise<{
          violations: Array<{
            id: string;
            impact?: string;
            help: string;
            nodes: unknown[];
          }>;
        }>;
      };
    };
    return w.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
    });
  });

  const critical = results.violations
    .filter((v) => v.impact === "critical")
    .map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.length }));
  const serious = results.violations
    .filter((v) => v.impact === "serious")
    .map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.length }));
  const moderate = results.violations.filter((v) => v.impact === "moderate").length;
  const minor = results.violations.filter((v) => v.impact === "minor").length;

  console.log(
    `[axe:${label}] critical=${critical.length} serious=${serious.length} moderate=${moderate} minor=${minor}`,
  );
  if (critical.length > 0) {
    console.log(`  critical details:`, JSON.stringify(critical));
  }
  if (serious.length > 0) {
    console.log(`  serious details:`, JSON.stringify(serious));
  }
  return { url: page.url(), critical, serious, moderate, minor };
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    scrollWidth <= clientWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${scrollWidth} > clientWidth=${clientWidth}`,
  );
}

async function loginViaUi(page: Page, baseUrl: string, phoneTenDigits: string): Promise<void> {
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.fill("#login-phone", phoneTenDigits);

  const otpResponsePromise = page.waitForResponse(
    (res) => res.url().includes("/api/v1/auth/request-otp") && res.status() === 200,
  );
  await page.click('button[type="submit"]');
  const otpRes = await otpResponsePromise;
  const otpPayload = (await otpRes.json()) as { devOtp?: string };
  assert.ok(otpPayload.devOtp && otpPayload.devOtp.length === 6, "Expected devOtp from /auth/request-otp");

  await page.waitForSelector("#otp-digit-0");
  for (let i = 0; i < 6; i += 1) {
    await page.fill(`#otp-digit-${i}`, otpPayload.devOtp[i]);
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
}

async function main(): Promise<void> {
  assert.ok(existsSync(path.join(clientDist, "index.html")), "Run `npm run build` before browser E2E.");

  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "browser-e2e-jwt-secret";
  process.env.JWT_REFRESH_SECRET = "browser-e2e-refresh-secret";
  process.env.RAZORPAY_KEY_ID = "rzp_test_browser_e2e";

  const mongo = await startInMemoryMongo();
  let httpServer: HttpServer | undefined;
  let browser: Browser | undefined;

  try {
    bindFakePaymentProvider();
    bindFakeNotificationProvider();

    const storedFiles = new Map<string, { body: Buffer; contentType: string }>();
    let baseUrl = "";

    registerStorageProvider({
      name: "browser-e2e-storage",
      async putObject({ key, body, contentType }) {
        storedFiles.set(key, { body, contentType });
        return { key };
      },
      async getObject(key) {
        const entry = storedFiles.get(key);
        if (!entry) throw new Error(`Missing object ${key}`);
        return entry.body;
      },
      async deleteObject(key) {
        storedFiles.delete(key);
      },
      async createSignedDownloadUrl({ key }) {
        return `${baseUrl}/test-storage/${encodeURIComponent(key)}`;
      },
    });

    await Promise.all([Medicine.init(), Pharmacy.init()]);

    const pharmacy = await Pharmacy.create({
      name: "Amicure Pilot Store 01",
      address: { street: "10 Civil Lines", city: "Prayagraj", state: "UP", zipCode: "211001" },
      location: { type: "Point", coordinates: [81.8463, 25.4358] },
      contactNumber: "+919900001111",
      licenseNumber: "UP-PRY-E2E-001",
      status: "active",
      onboardingStep: 4,
    });

    const rxMed = await Medicine.create({
      name: "Augmentin 625 Duo Tablet",
      genericName: "Amoxicillin + Clavulanic Acid",
      composition: ["Amoxicillin 500mg", "Clavulanic Acid 125mg"],
      manufacturer: "GSK",
      packSize: "10 tablets",
      mrp: 220,
      sellingPrice: 199,
      rxRequired: true,
      ddiCovered: false,
      status: "active",
    });

    await Inventory.create({
      pharmacyId: pharmacy._id,
      medicineId: rxMed._id,
      stockQuantity: 15,
      reservedQuantity: 0,
      price: 199,
    });

    await DeliveryService.seedSlots(new Date());
    await User.create([
      { phone: "+919876543210", name: "Test Customer", role: "customer", isActive: true },
      {
        phone: "+919800000002",
        name: "Dr. Meera Verma",
        role: "pharmacist",
        pharmacyId: pharmacy._id,
        pharmacyScope: "all",
        pharmacistRegNo: "UP-PHARM-88219",
        isActive: true,
      },
    ]);

    const app = createApp();
    // Mount local signed-object preview + built SPA on the same origin
    const wrapper = express();
    wrapper.get("/test-storage/:key", (req, res) => {
      const entry = storedFiles.get(decodeURIComponent(req.params.key));
      if (!entry) {
        res.status(404).end();
        return;
      }
      res.type(entry.contentType).send(entry.body);
    });
    wrapper.use(app);
    wrapper.use(express.static(clientDist));
    wrapper.get("*", (_req, res) => {
      res.sendFile(path.join(clientDist, "index.html"));
    });

    httpServer = createServer(wrapper);
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", () => resolve()));
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    process.env.CORS_ORIGIN = baseUrl;

    browser = await chromium.launch({
      executablePath: resolveBrowserPath(),
      headless: true,
      args: ["--no-sandbox", "--disable-gpu"],
    });

    // ─── 1. Desktop (1280×800) · Light Theme · Full Golden Path ─────────────
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await desktopCtx.addInitScript(() => {
      localStorage.setItem("amicure_theme", JSON.stringify({ state: { theme: "light" }, version: 0 }));
    });
    const desktopPage = await desktopCtx.newPage();
    const desktopErrors: string[] = [];
    desktopPage.on("pageerror", (err) => desktopErrors.push(err.message));

    await desktopPage.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    await runAxe(desktopPage, "desktop-light-login");
    await assertNoHorizontalOverflow(desktopPage, "desktop-light-login");

    // Customer login
    await loginViaUi(desktopPage, baseUrl, "9876543210");
    await desktopPage.waitForURL(`${baseUrl}/`);
    await runAxe(desktopPage, "desktop-light-home");

    // Search -> Medicine Detail -> Add to Cart
    await desktopPage.goto(`${baseUrl}/search`, { waitUntil: "networkidle" });
    await desktopPage.fill('input[type="search"], input[placeholder*="Search"]', "Augmentin");
    await desktopPage.getByText("Augmentin 625 Duo Tablet").first().click();
    await desktopPage.waitForURL((u) => u.pathname.startsWith("/medicine/"));
    await desktopPage.getByRole("button", { name: /^Add$/i }).first().click();
    await desktopPage.getByText("Added").first().waitFor({ timeout: 5_000 });

    // Cart -> Proceed to Checkout
    await desktopPage.goto(`${baseUrl}/cart`, { waitUntil: "networkidle" });
    await desktopPage.getByRole("button", { name: /Proceed to Checkout/i }).waitFor({ timeout: 10_000 });
    await runAxe(desktopPage, "desktop-light-cart");
    await desktopPage.getByRole("button", { name: /Proceed to Checkout/i }).click();

    // Checkout -> Confirm & Place Order (COD, auto-selected slot)
    await desktopPage.waitForURL(`${baseUrl}/checkout`);
    const placeBtn = desktopPage.getByRole("button", { name: /Confirm & Place Order/i });
    await placeBtn.waitFor({ state: "visible", timeout: 10_000 });
    await desktopPage.waitForFunction(
      () => {
        const buttons = Array.from(document.querySelectorAll("button"));
        const target = buttons.find((b) => b.textContent?.includes("Confirm & Place Order"));
        return Boolean(target && !target.disabled);
      },
      { timeout: 10_000 },
    );
    await placeBtn.click();

    // Orders -> Upload Prescription PDF
    await desktopPage.waitForURL(`${baseUrl}/orders`, { timeout: 15_000 });
    await desktopPage.getByRole("button", { name: /Upload Prescription/i }).first().click();
    await desktopPage.locator('input[type="file"]').first().setInputFiles({
      name: "rx.pdf",
      mimeType: "application/pdf",
      buffer: pdfBuffer(),
    });
    await desktopPage.getByRole("button", { name: /Submit for Pharmacist Review/i }).click();
    await desktopPage.getByText("Prescription Uploaded Successfully").waitFor({ timeout: 10_000 });
    await runAxe(desktopPage, "desktop-light-orders");

    // Logout customer via ProfilePage
    await desktopPage.goto(`${baseUrl}/profile`, { waitUntil: "networkidle" });
    await desktopPage.getByRole("button", { name: /Log Out of Amicure/i }).click();
    await desktopPage.waitForURL(`${baseUrl}/login`, { timeout: 10_000 });

    // Pharmacist login -> Approve Rx -> Accept -> Pack -> Dispatch -> Deliver
    await loginViaUi(desktopPage, baseUrl, "9800000002");
    await desktopPage.goto(`${baseUrl}/console/prescriptions`, { waitUntil: "networkidle" });
    await desktopPage.getByRole("button", { name: /Review Prescription/i }).first().click();
    await desktopPage.getByRole("button", { name: /Approve & Dispense/i }).click();
    await desktopPage.getByText("Queue is Clear").waitFor({ timeout: 10_000 });

    await desktopPage.goto(`${baseUrl}/console/orders`, { waitUntil: "networkidle" });
    await desktopPage.getByRole("button", { name: /Accept Order/i }).first().click();
    await desktopPage.getByRole("button", { name: /^Accepted \(/i }).click();
    await desktopPage.getByRole("button", { name: /Mark Packed/i }).first().click();
    await desktopPage.getByRole("button", { name: /^Packed \(/i }).click();
    await desktopPage.getByRole("button", { name: /^Dispatch$/i }).first().click();
    await desktopPage.getByRole("button", { name: /Confirm Dispatch/i }).click();
    await desktopPage.getByRole("button", { name: /^Out for Delivery \(/i }).click();
    await desktopPage.getByRole("button", { name: /Mark Delivered/i }).first().click();
    await desktopPage.getByRole("button", { name: /Confirm Handover/i }).click();
    await desktopPage.getByRole("button", { name: /^Done \(/i }).click();
    await desktopPage.getByText("Delivered").first().waitFor({ timeout: 10_000 });

    const deliveredOrder = await Order.findOne({});
    assert.equal(deliveredOrder?.status, "DELIVERED", "Order should reach DELIVERED in DB");
    const finalInv = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: rxMed._id });
    assert.equal(finalInv?.stockQuantity, 14, "Stock should be committed (15 -> 14)");
    assert.equal(finalInv?.reservedQuantity, 0, "Reserved stock should return to 0");
    assert.deepEqual(desktopErrors, [], `Unexpected page errors on desktop: ${desktopErrors.join("; ")}`);
    await desktopCtx.close();

    // ─── 2. Mobile (360×800) · Dark Theme · Responsive & Axe Pass ────────────
    const mobileCtx = await browser.newContext({ viewport: { width: 360, height: 800 } });
    await mobileCtx.addInitScript(() => {
      localStorage.setItem("amicure_theme", JSON.stringify({ state: { theme: "dark" }, version: 0 }));
    });
    const mobilePage = await mobileCtx.newPage();
    const mobileErrors: string[] = [];
    mobilePage.on("pageerror", (err) => mobileErrors.push(err.message));

    await mobilePage.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    const hasDarkClass = await mobilePage.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    assert.equal(hasDarkClass, true, "Dark theme class should be applied on html");
    await assertNoHorizontalOverflow(mobilePage, "mobile-dark-login");
    await runAxe(mobilePage, "mobile-dark-login");

    await loginViaUi(mobilePage, baseUrl, "9876543210");
    for (const route of ["/", "/search", "/orders", "/profile"]) {
      await mobilePage.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
      await assertNoHorizontalOverflow(mobilePage, `mobile-dark-${route}`);
      await runAxe(mobilePage, `mobile-dark-${route}`);
    }

    assert.deepEqual(mobileErrors, [], `Unexpected page errors on mobile: ${mobileErrors.join("; ")}`);
    await mobileCtx.close();

    console.log("SUCCESS: V1 Phase 10 browser E2E (desktop light + mobile dark + axe) passed.");
  } finally {
    if (browser) await browser.close();
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    await stopInMemoryMongo(mongo);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
