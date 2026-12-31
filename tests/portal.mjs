import { createServer } from "vite";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
process.env.ADMIN_PASSWORD = randomUUID();
process.env.PORTAL_TEST_MEMORY = "1";
process.env.SUPABASE_DB_URL = process.env.TEST_PG_PORT
  ? `postgresql://postgres@127.0.0.1:${Number(process.env.TEST_PG_PORT)}/postgres`
  : "";
const native = global.fetch;
const channel = "UC" + "a".repeat(22);
delete process.env.YOUTUBE_CHANNEL_ID;
process.env.YOUTUBE_API_KEY = "";
global.fetch = async (url, ...args) => {
  if (String(url).startsWith("https://www.youtube.com/@"))
    return new Response("channel_id=" + channel);
  if (url === "https://www.youtube.com/feeds/videos.xml?channel_id=" + channel)
    return new Response(
      "<feed><yt:channelId>" +
        channel +
        "</yt:channelId><entry><yt:videoId>aaaaaaaaaaa</yt:videoId><title>Test</title><published>2026-01-01T10:00:00Z</published></entry></feed>",
    );
  return native(url, ...args);
};
const server = await createServer({
  server: { host: "127.0.0.1", port: 5193, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const base = "http://127.0.0.1:5193";
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => console.error(e));
  await page.route("https://i.ytimg.com/**", (r) => r.abort());
  await page.goto(base + "/studio");
  await page.waitForURL(base + "/");
  assert.equal(await page.locator('a[href^="/studio"]').count(), 0);
  await page.route("https://www.youtube-nocookie.com/**", (r) =>
    r.fulfill({ body: "Player" }),
  );
  await page.locator(".videoCard").click();
  assert.equal(
    await page.locator("dialog iframe").getAttribute("src"),
    "https://www.youtube-nocookie.com/embed/aaaaaaaaaaa?autoplay=1&playsinline=1",
  );
  assert.equal(page.url(), base + "/");
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.fill("[name=name]", "Test");
  await page.fill("[name=email]", "test@example.org");
  await page.fill("[name=body]", "Testna pjesma");
  await page.getByText("Pošalji", { exact: true }).click();
  await page.getByText(/Zaprimljeno/).waitFor();
  await page.goto(base + "/admin");
  await page.fill("[type=password]", process.env.ADMIN_PASSWORD);
  await page.click("button");
  await page.getByText(/Testna pjesma/).waitFor();
  await page.reload();
  await page.getByText(/Testna pjesma/).waitFor();
  const second = await page.context().newPage();
  await second.goto(base + "/admin");
  await second.getByText("Odjava", { exact: true }).click();
  await second.locator("[type=password]").waitFor();
  await page.locator("[type=password]").waitFor();
  await second.close();
  await page.fill("[type=password]", process.env.ADMIN_PASSWORD);
  await page.getByText("Prijava", { exact: true }).click();
  await page.fill("[name=title]:visible", "Novost");
  await page.fill("[name=body]:visible", "Tekst ".repeat(1000) + "Kraj članka");
  await page.getByText("Spremi", { exact: true }).click();
  await page.getByText("Novost").waitFor();
  const url = base + "/api/portal";
  const get = () => fetch(url).then((r) => r.json());
  const post = (kind, date) =>
    fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.ADMIN_PASSWORD,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ kind, date, title: "Kasnije", body: "Tekst" }),
    });
  assert.equal(
    (await fetch(url, { headers: { Authorization: "Bearer wrong" } })).status,
    401,
  );
  assert.ok((await post("Događaj", new Date(Date.now() + 60000))).ok);
  assert.ok((await post("Objava", new Date(Date.now() + 1200))).ok);
  const data = await get();
  assert.equal(data.inbox, undefined);
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].kind, "Događaj");
  assert.equal(data.videos.length, 1);
  await new Promise((r) => setTimeout(r, 1400));
  assert.equal((await get()).items.length, 3);
  await page.getByRole("button", { name: "Raspored", exact: true }).click();
  await page.getByLabel("Naziv pjesme").fill("Nova pjesma");
  const releaseDate = new Date(Date.now() + 86400000);
  await page
    .locator("[name=date]:visible")
    .fill(releaseDate.toISOString().slice(0, 16));
  await page.getByRole("button", { name: "Dodaj u raspored" }).click();
  await page.getByText("Nova pjesma", { exact: true }).waitFor();
  await page.goto(base);
  await page.locator("#raspored").getByText("Nova pjesma").waitFor();
  assert.equal(
    await page.locator("#raspored h3").first().innerText(),
    "Kasnije",
  );
  assert.equal(
    await page.locator("#objave").getByText("Nova pjesma").count(),
    0,
  );
  await page.getByText("Pročitaj više").click();
  await page.getByText(/Kraj članka/).waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("Portal PASS");
} finally {
  await browser.close();
  await server.close();
}
