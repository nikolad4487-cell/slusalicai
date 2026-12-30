import { createServer } from "vite";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
Object.assign(process.env, {
  PORTAL_TEST_MEMORY: "1",
  SUPABASE_DB_URL: "",
  ADMIN_PASSWORD: randomUUID(),
  ACE_MODAL_URL: "https://test.modal.run",
  ACE_MODAL_KEY: "test",
  ACE_MODAL_SECRET: "test",
  ACE_DAILY_LIMIT: "1",
});
let sent;
global.fetch = async (url, options) => {
  assert.equal(url.host, "test.modal.run");
  const body = JSON.parse(options.body);
  if (body.action === "generate") {
    sent = body;
    return Response.json({ job: "fake" });
  }
  return Response.json({
    state: "ready",
    url: "https://test.r2.cloudflarestorage.com/audio",
    download: "https://test.r2.cloudflarestorage.com/example.wav",
  });
};
const server = await createServer({
  server: { host: "127.0.0.1", port: 5196, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  await page.route("https://test.r2.cloudflarestorage.com/**", (r) =>
    r.abort(),
  );
  await page.goto("http://127.0.0.1:5196/admin");
  assert.equal(await page.getByText("ACE-Step 1.5").count(), 0);
  await page.fill("[type=password]", process.env.ADMIN_PASSWORD);
  await page.getByText("Prijava", { exact: true }).click();
  await page.getByText("Studio", { exact: true }).click();
  await page.getByText("ACE-Step 1.5", { exact: true }).click();
  const pane = page.locator(".studio:visible");
  await pane.locator("[name=title]").fill("Test pjesma");
  await pane.locator("[name=prompt]").fill("Akustična balada");
  await pane.locator("[name=format]").selectOption("wav");
  await pane.getByLabel("Stihovi").fill("Čuješ li me");
  page.once("dialog", (d) => d.accept());
  await pane.getByText("Pokreni ACE-Step").click();
  await pane.getByText("Provjeri status").click();
  await pane.getByText("Otvori snimku", { exact: true }).waitFor();
  assert.equal(sent.language, "hr");
  assert.equal(sent.lyrics, "Čuješ li me");
  assert.equal(sent.voice, "female");
  assert.equal(sent.duration, 180);
  assert.equal(sent.format, "wav");
  assert.equal(
    await pane.locator("audio").getAttribute("src"),
    "https://test.r2.cloudflarestorage.com/audio",
  );
  assert.ok(await pane.getByText("Pokreni ACE-Step").isDisabled());
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("ACE browser workflow PASS");
} finally {
  await browser.close();
  await server.close();
}
