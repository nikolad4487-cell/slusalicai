import { createServer } from "vite";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
Object.assign(process.env, {
  ADMIN_PASSWORD: randomUUID(),
  PORTAL_TEST_MEMORY: "1",
  SUPABASE_DB_URL: "",
  AIMUSICAPI_KEY: "private_fixture",
  AIMUSICAPI_MODEL: "sonic-v6-1",
  STORAGE_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  STORAGE_REGION: "eu-west-1",
  STORAGE_ACCESS_KEY_ID: "example",
  STORAGE_SECRET_ACCESS_KEY: "example",
});
let submitted = 0,
  polled = 0;
let rejectCover = false,
  missingSource = false;
const stored = new Set();
global.fetch = async (input, opts) => {
  if (input instanceof Request) {
    assert.match(input.headers.get("authorization"), /^AWS4/);
    if (input.method === "HEAD")
      return new Response(null, { status: stored.has(input.url) ? 200 : 404 });
    assert.equal(input.method, "PUT");
    assert.match(await input.text(), /^ID3/);
    stored.add(input.url);
    return new Response(null);
  }
  const url = new URL(input);
  if (url.host === "audio.example.org") {
    assert.ok(!opts.headers?.Authorization);
    return new Response("ID3fixture");
  }
  assert.equal(url.host, "api.aimusicapi.ai");
  assert.equal(opts.headers.Authorization, "Bearer private_fixture");
  if (url.pathname.endsWith("/get-credits"))
    return Response.json({ data: { credits: 30 - submitted * 14 } });
  if (url.pathname.endsWith("/sonic/create")) {
    submitted++;
    const body = JSON.parse(opts.body);
    assert.equal(body.mv, "sonic-v6-1");
    assert.equal(body.prompt, "Čujem more");
    assert.equal(body.custom_mode, true);
    return Response.json({ task_id: "fixture" });
  }
  if (url.pathname.endsWith("/sonic/upload-cover")) {
    const payload = JSON.parse(opts.body);
    if (rejectCover === "timeout")
      throw new DOMException("timeout", "TimeoutError");
    if (rejectCover)
      return Response.json(
        {
          error:
            "The 'duration' field is invalid. private_fixture " + payload.url,
        },
        { status: 400 },
      );
    assert.equal(payload.mv, "chirp-v6.1");
    assert.equal(payload.duration, 241);
    assert.equal(payload.vocal_gender, "f");
    assert.equal(payload.prompt, "I hear the sea");
    assert.match(payload.tags, /English/);
    assert.doesNotMatch(payload.tags, /Croatian/);
    assert.equal(payload.audio_weight, 0.95);
    const reference = new URL(payload.url);
    assert.equal(reference.href, "https://audio.example.org/2.mp3");
    submitted++;
    return Response.json({ steps: { cover: { task_id: "cover-fixture" } } });
  }
  if (url.pathname.endsWith("/sonic/task/recover-fixture")) {
    assert.equal(opts.method, "GET");
    return Response.json({
      data: [
        {
          state: "succeeded",
          audio_url: "https://audio.example.org/recovered.mp3",
        },
      ],
    });
  }
  assert.ok(
    url.pathname.endsWith("sonic/task/fixture") ||
      url.pathname.endsWith("sonic/task/cover-fixture"),
  );
  polled++;
  const data = [1, 2].map((n) => ({
    duration: 241,
    tags: "Croatian pop, female vocals",
    prompt: "Čujem more",
    status: "succeeded",
    audio_url: missingSource ? null : "https://audio.example.org/" + n + ".mp3",
  }));
  if (url.pathname.endsWith("/cover-fixture"))
    return Response.json({
      data: [{ state: "succeeded", audio_url: data[0].audio_url }],
    });
  if (polled === 1)
    data[1] = {
      status: "running",
      stream_audio_url: "https://audio.example.org/preview",
    };
  return Response.json(
    { data, code: 200 },
    { status: polled === 1 ? 202 : 200 },
  );
};
const server = await createServer({
  server: { host: "127.0.0.1", port: 5197, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const base = "http://127.0.0.1:5197";
  const endpoint = base + "/api/portal";
  for (const action of [
    "sonic.checkCover",
    "sonic.source",
    "sonic.cover",
    "sonic.recover",
    "sonic.history",
    "sonic.credits",
    "sonic.create",
    "sonic.status",
  ])
    assert.equal(
      (await page.request.post(endpoint, { data: { action } })).status(),
      401,
    );
  const api = (data) =>
    page.request.post(endpoint, {
      data,
      headers: { "X-Admin-Session": "read" },
    });
  let sent;
  page.on("request", (r) => {
    if (r.url() === endpoint && r.postDataJSON()?.action === "sonic.create")
      sent = r.postDataJSON();
  });
  await page.goto(base + "/admin");
  await page.fill("[type=password]", process.env.ADMIN_PASSWORD);
  await page.getByText("Prijava", { exact: true }).click();
  await page.getByText("Studio", { exact: true }).click();
  await page.getByRole("button", { name: "Sonic v6.1" }).click();
  const pane = page.locator(".studio:visible");
  await pane.getByText("Stanje kredita · 30").waitFor();
  await pane.locator("[name=title]").fill("More");
  await pane.locator("[name=style]").fill("Pop");
  await pane.getByLabel("Stihovi").fill("Čujem more");
  const create = pane.getByText(/Generiraj dvije/);
  page.once("dialog", (d) => d.dismiss());
  await create.click();
  assert.equal(submitted, 0);
  page.once("dialog", (d) => d.accept());
  await create.click();
  await pane.getByText("Provjeri status").waitFor();
  assert.equal((await api({ ...sent, confirmedCredits: 0 })).status(), 400);
  assert.equal((await api(sent)).status(), 409);
  await pane
    .getByText("Preuzmi verziju 2", { exact: false })
    .waitFor({ timeout: 30000 });
  assert.equal(stored.size, 2);
  assert.equal(polled, 2);
  assert.equal(submitted, 1);
  assert.equal(await pane.locator("audio").count(), 2);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const ready = await (
    await api({ action: "sonic.status", id: sent.id })
  ).json();
  assert.equal(ready.tracks.length, 2);
  assert.match(ready.tracks[0].download, /X-Amz-Expires=900/);
  assert.equal(polled, 2);
  const original = sent.id;
  const originals = [...stored];
  const bad = {
    ...sent,
    action: "sonic.cover",
    sourceId: original,
    version: 3,
    id: randomUUID(),
  };
  assert.equal((await api(bad)).status(), 400);
  assert.equal(
    (await api({ ...bad, sourceId: randomUUID(), version: 1 })).status(),
    404,
  );
  assert.equal(submitted, 1);
  await pane.getByText("Napravi cover · verzija 2").click();
  await pane.getByText("Odustani od covera").waitFor();
  assert.equal(await pane.locator("[name=language]").inputValue(), "en");
  assert.equal(await pane.locator("[name=style]").inputValue(), "English pop");
  await pane.locator("[name=lyrics]").fill("I hear the sea");
  await pane.getByText("Provjeri cover bez trošenja kredita").click();
  await pane.getByText(/Provjera prošla/).waitFor();
  assert.equal(submitted, 1);
  assert.equal(
    (await (await api({ action: "sonic.history" })).json()).songs.length,
    1,
  );
  page.once("dialog", (d) => d.accept());
  await pane.getByText(/Generiraj cover/).click();
  await pane.getByText("Provjeri status").waitFor();
  const history = await (await api({ action: "sonic.history" })).json();
  assert.equal(history.songs.length, 2);
  assert.equal(history.songs[1].id, original);
  const cover = await (
    await api({ action: "sonic.status", id: history.songs[0].id })
  ).json();
  assert.equal(cover.state, "ready");
  assert.equal(submitted, 2);
  assert.equal(stored.size, 3);
  assert.equal(cover.tracks.length, 1);
  const reopened = await (
    await api({ action: "sonic.status", id: history.songs[0].id })
  ).json();
  assert.equal(reopened.tracks.length, 1);
  const source = await (
    await api({ action: "sonic.status", id: original })
  ).json();
  assert.equal(source.tracks.length, 2);
  assert.ok(originals.every((url) => stored.has(url)));
  missingSource = true;
  const unavailable = await api({
    ...bad,
    id: randomUUID(),
    version: 2,
    url: "https://ignored.example/unknown.mp3",
  });
  assert.equal(unavailable.status(), 409);
  assert.equal(submitted, 2);
  missingSource = false;
  rejectCover = true;
  const rejected = await api({ ...bad, version: 2, id: randomUUID() });
  assert.equal(rejected.status(), 400);
  const { error } = await rejected.json();
  assert.match(error, /polje duration/);
  assert.doesNotMatch(error, /private_fixture|https|X-Amz/);
  assert.equal(stored.size, 3);
  rejectCover = "timeout";
  const lost = randomUUID();
  const timeout = await api({ ...bad, id: lost, version: 2 });
  assert.equal(timeout.status(), 502);
  assert.match((await timeout.json()).error, /Isteklo/);
  const rescue = { action: "sonic.recover", task: "recover-fixture", id: lost };
  assert.equal((await api({ ...rescue, id: original })).status(), 409);
  assert.equal((await api({ ...rescue, task: "../wrong" })).status(), 400);
  const recovered = await (await api(rescue)).json();
  assert.equal(recovered.tracks.length, 1);
  assert.equal((await api(rescue)).status(), 409);
  assert.equal(submitted, 2);
  assert.equal(stored.size, 4);
  console.log(
    "Nested cover task ID and recovery after timeout without generation PASS",
  );
  console.log("Cover from version 2 saved alongside both original files PASS");
  console.log(
    "Sonic admin, confirmation, duplicate, 202, two private downloads and mobile UI PASS",
  );
} finally {
  await browser.close();
  await server.close();
}
