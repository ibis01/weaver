import assert from "node:assert/strict";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createTestHarness } from "wrangler";

const ALLOWED_ORIGIN = "https://ibis01.github.io";
const UPSTREAM = "https://api.dexscreener.com";
const target = UPSTREAM + "/latest/dex/tokens/0xconc";
const body = JSON.stringify({ token: "conc" });

const network = setupServer();
const server = createTestHarness({
  workers: [{ configPath: "./wrangler.test.toml" }],
});

let calls = 0;
network.use(
  http.get(target, () => {
    calls += 1;
    return HttpResponse.json({ token: "conc" }, { status: 200 });
  }),
);

try {
  network.listen({ onUnhandledRequest: "error" });
  await server.listen();

  const worker = server.getWorker();
  const [a, b] = await Promise.all([
    worker.fetch("https://worker.example/proxy?url=" + encodeURIComponent(target), {
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    worker.fetch("https://worker.example/proxy?url=" + encodeURIComponent(target), {
      headers: { Origin: ALLOWED_ORIGIN },
    }),
  ]);
  const [aBody, bBody] = await Promise.all([a.text(), b.text()]);

  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(aBody, body);
  assert.equal(bBody, body);
  assert.equal(calls, 1, "concurrent identical GETs must coalesce to one upstream fetch");
  console.log("✓ concurrent proxy GETs coalesced to one upstream fetch");
} finally {
  network.close();
  await server.close();
}
