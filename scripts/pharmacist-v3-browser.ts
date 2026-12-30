// Real portal + Express facade + ephemeral Mongo replica set. All content is synthetic.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";

async function main() {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/pharmacist-v3-demo.ts"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "development" },
    },
  );
  let output = "",
    diagnostics = "";
  child.stdout.on("data", (chunk) => {
    output = (output + chunk.toString()).slice(-12000);
  });
  child.stderr.on("data", (chunk) => {
    diagnostics = (diagnostics + chunk.toString()).slice(-2000);
  });
  async function read(pattern: RegExp, seconds: number) {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
      const match = output.match(pattern);
      if (match) return match;
      if (child.exitCode !== null)
        throw new Error("Training server stopped: " + diagnostics);
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(
      "Timed out waiting for the training server. " + diagnostics,
    );
  }
  let browser;
  try {
    const [, url, phone] = await read(
      /Open (http:\/\/localhost:\d+\/prescription-review) and request a code for (\+\d+)/,
      120,
    );
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
        chromium.executablePath(),
      args: ["--no-sandbox"],
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.getByLabel("Mobile number").fill(phone);
    await page.getByRole("button", { name: "Send verification code" }).click();
    const [, code] = await read(/Training sign-in code: (\d{6})/, 15);
    await page.getByLabel("Verification code", { exact: true }).fill(code);
    await page.getByRole("button", { name: "Verify & sign in" }).click();
    const row = (id: string) => page.locator("article").filter({ hasText: id });
    await row("RX-201").getByRole("button").click();
    await page.getByRole("button", { name: "Check consent & view" }).click();
    await page
      .getByText("The patient requested a review of the package label.", {
        exact: false,
      })
      .waitFor();
    await page.getByLabel("Strength", { exact: true }).fill("10");
    await page.getByLabel("Catalog match").selectOption("training-a10");
    await page
      .getByLabel("Correction or patient-facing reason")
      .fill("Checked the original strength.");
    await page.getByLabel("I independently checked").check();
    await page.getByLabel("I checked the exact").check();
    await page.getByRole("button", { name: "Approve revision" }).click();
    await page.getByRole("heading", { name: "Approved · RX-201" }).waitFor();
    await page.getByRole("button", { name: "Back to queue" }).click();
    await page.getByLabel("Queue filter").selectOption("Manual review");
    await row("RX-202").getByRole("button").click();
    await page
      .getByLabel("Correction or patient-facing reason")
      .fill("Please resend the directions.");
    await page.getByRole("button", { name: "Request clarification" }).click();
    await page
      .getByRole("heading", { name: "Needs clarification · RX-202" })
      .waitFor();
    await page
      .getByRole("link", { name: "Incoming e-prescriptions", exact: true })
      .click();
    await row("RX-204").getByRole("button").click();
    await page.getByText("Training issuer", { exact: true }).waitFor();
    await context.setOffline(true);
    await page
      .getByRole("heading", { name: "Connection unavailable" })
      .waitFor();
    assert.equal(
      await page.getByText("Training issuer", { exact: true }).count(),
      0,
    );
    await context.setOffline(false);
    await row("RX-204").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: "Handoffs", exact: true }).click();
    await row("H-101").getByRole("button").click();
    await page
      .getByRole("button", { name: "View training attachment" })
      .click();
    await page.getByText("Synthetic attachment", { exact: false }).waitFor();
    await page
      .getByLabel("Message", { exact: true })
      .fill("Please confirm the upload is legible.");
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await page
      .getByText("Please confirm the upload is legible.", { exact: true })
      .waitFor();
    await page.reload();
    await page
      .getByRole("link", { name: "Patient chats", exact: true })
      .click();
    await row("H-101").getByRole("button").click();
    await page
      .getByText("Please confirm the upload is legible.", { exact: true })
      .waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    await page
      .getByLabel("Requeue reason or resolution category")
      .fill("Document clarification provided");
    await page.getByRole("button", { name: "Resolve handoff" }).click();
    await page
      .getByRole("heading", { name: "No assigned conversations" })
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Passed desktop and mobile clinical journeys: OTP login, corrected approval, manual clarification, provider intake, consent, offline purge, handoff, attachment, message recovery and resolution.",
    );
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, "exit");
      child.kill("SIGTERM");
      await stopped;
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
