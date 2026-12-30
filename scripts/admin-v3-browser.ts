// Real portal + Express facade + ephemeral Mongo replica set. All content is synthetic.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";

async function main() {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/admin-v3-demo.ts"],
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
    const [, url] = await read(
      /Open (http:\/\/localhost:\d+\/healthcare)/,
      120,
    );
    const [, password] = await read(/Training password: (\S+)/, 10);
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
    await page.getByLabel("Work email").fill("operator@example.test");
    await page.getByLabel("Password", { exact: true }).fill(password);
    const code = [...output.matchAll(/Training authenticator: (\d{6})/g)].at(
      -1,
    )?.[1];
    assert.ok(code);
    await page.getByLabel("Authenticator or recovery code").fill(code);
    await page.getByRole("button", { name: "Sign in securely" }).click();
    await page
      .getByRole("heading", { name: "Healthcare operations", exact: true })
      .waitFor();
    const nav = page.getByRole("navigation", { name: "Healthcare sections" });
    const tab = (name: string) =>
      nav.getByRole("button", { name, exact: true }).click();
    await page.getByText("OCR backlog", { exact: true }).waitFor();
    await tab("OCR jobs");
    await page
      .getByLabel("Reason for queue action")
      .fill("Training processor restored");
    await page
      .getByRole("button", { name: "retry", exact: true })
      .first()
      .click();
    await page.getByText(/Extraction 2/).waitFor();
    await tab("Professionals");
    await page.getByText("Training clinician", { exact: true }).click();
    await page
      .getByRole("button", { name: "Inspect evidence reference" })
      .click();
    await page.getByText("TRAIN-REG-01").waitFor();
    await page
      .getByLabel("Decision reason")
      .fill("Checked synthetic training registry");
    await page
      .getByLabel("Credential expiry")
      .fill(new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10));
    await page.getByLabel(/I checked the registration/).check();
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.getByText(/^VERIFIED$/i).waitFor();
    await tab("Knowledge");
    await page.getByText("Where can I find my receipt?").click();
    await page
      .getByLabel("Knowledge decision reason")
      .fill("Independent training review");
    await page.getByLabel(/I reviewed the clinical content/).check();
    await page.getByRole("button", { name: "Approve edition" }).click();
    await page.getByText(/^APPROVED$/i).waitFor();
    await page.getByText("Where can I find my receipt?").click();
    await page
      .getByLabel("Knowledge decision reason")
      .fill("Publish reviewed training copy");
    await page.getByRole("button", { name: "Publish edition" }).click();
    await page.getByText(/^PUBLISHED$/i).waitFor();
    await tab("Privacy");
    await page.getByText("TRAIN-ACCESS-01").click();
    await page.getByRole("button", { name: "Inspect access audit" }).click();
    await page.getByText("DENIED", { exact: true }).waitFor();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export this case" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "case-access.json");
    await tab("Services");
    await page
      .getByLabel("Rollout reason")
      .fill("Enable synthetic local records");
    const records = page
      .locator("article")
      .filter({ has: page.getByText("RECORDS", { exact: true }) });
    await records.getByRole("button", { name: "Enable demo" }).click();
    await records
      .getByRole("button", { name: "Disable", exact: true })
      .waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    for (const section of [
      "Overview",
      "OCR jobs",
      "Professionals",
      "Knowledge",
      "Privacy",
      "Services",
    ]) {
      await tab(section);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
        section + " overflows mobile width",
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "Passed private MFA login, six healthcare sections, OCR retry, independent verification, knowledge approval/publication, privacy inspection/export, rollout and mobile layout.",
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
