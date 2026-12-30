import { createServer } from "vite";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = await mkdtemp(join(tmpdir(), "studio-"));
console.log(dir);
process.env.ADMIN_PASSWORD = randomUUID();
process.env.PORTAL_TEST_MEMORY = "1";
process.env.ACE_MODAL_URL = "";
process.env.SUPABASE_DB_URL = "";
const server = await createServer({
  server: { host: "127.0.0.1", port: 5194, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const base = "http://127.0.0.1:5194";
  const response = await fetch(base + "/api/portal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "compose" }),
  });
  assert.equal(response.status, 401);
  const page = await browser.newPage({
    viewport: { width: 1360, height: 950 },
  });
  page.on("pageerror", (e) => console.error(e));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  await page.goto(base + "/admin");
  assert.equal(await page.locator(".studio").count(), 0);
  await page.fill("[type=password]", process.env.ADMIN_PASSWORD);
  await page.getByText("Prijava", { exact: true }).click();
  await page.getByText("Studio", { exact: true }).click();
  await page.getByText("ACE-Step 1.5", { exact: true }).click();
  await page.getByText(/Generiranje je isključeno/).waitFor();
  assert.ok(await page.getByText("Pokreni ACE-Step").isDisabled());
  await page.getByRole("combobox", { name: "Vokal" }).selectOption("instrumental");
  assert.equal(
    await page.locator(".studio:visible").getByText("Stihovi").count(),
    0,
  );
  await page.getByText("Lokalni Studio", { exact: true }).click();
  const pane = page.locator(".studio:visible");
  await pane
    .getByLabel("Tekst pjesme")
    .fill(
      Array.from({ length: 16 }, (_, i) =>
        i === 15 ? "Zadnji stih je tu" : "Jedan glas u moru boja",
      ).join("\n"),
    );
  await pane.getByLabel("Trajanje pjesme").selectOption("3");
  await pane.getByText("Generiraj pjesmu").click();
  await pane.locator("audio").waitFor();
  const duration = await page.evaluate(async () => {
    const a = document.querySelector("audio");
    if (!a.readyState) await new Promise((r) => (a.onloadedmetadata = r));
    return a.duration;
  });
  assert(duration >= 180);
  console.log("Generated", duration);
  async function download(text, filename) {
    const wait = page.waitForEvent("download", { timeout: 180000 });
    await pane.getByText(text, { exact: true }).click();
    const result = await wait;
    await result.saveAs(join(dir, filename));
  }
  await download("Audio", "track.wav");
  await download("Titlovi SRT", "song.srt");
  const srt = await readFile(join(dir, "song.srt"), "utf8");
  assert.match(srt, /00:02:[^\n]+\nZadnji stih je tu/);
  await page.screenshot({ path: join(dir, "screen.png") });
  await pane.getByLabel("Automatski titlovi").uncheck();
  assert.equal(await pane.getByText("Titlovi SRT").count(), 0);
  await pane.getByLabel("Automatski titlovi").check();
  if (process.env.EXPORT_TEST) {
    page.on("console", (m) => console.log(m.text().slice(0, 120)));
    await page.evaluate(() =>
      new MutationObserver(() =>
        console.log(document.querySelector(".studio [role=status]").innerText),
      ).observe(document.querySelector(".studio [role=status]"), {
        childList: true,
        subtree: true,
        characterData: true,
      }),
    );
    await download("Video WebM", "song.webm");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await pane.getByLabel("Način rada").selectOption("original");
  await pane.getByLabel("Automatski titlovi").uncheck();
  await pane.locator("input[type=file]").setInputFiles(join(dir, "track.wav"));
  await pane.getByText("Učitaj pjesmu").click();
  await pane.getByText("Snimka je spremna.").waitFor();
  await pane.getByLabel("Način rada").selectOption("backing");
  await pane.getByText("Generiraj pjesmu").click();
  await pane.getByText(/Spremno ·/).waitFor();
  await page.getByText("Natrag na portal", { exact: true }).click();
  await page.getByText("Studio", { exact: true }).click();
  await pane.locator("audio").waitFor();
  console.log("Studio PASS");
} finally {
  await browser.close();
  await server.close();
}
