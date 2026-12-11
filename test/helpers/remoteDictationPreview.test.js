const test = require("node:test");
const assert = require("node:assert/strict");
const load = () => import("../../src/helpers/remoteDictationPreview.js");

test("encodes a valid mono PCM16 WAV", async () => {
  const { pcm16PreviewWav } = await load();
  const blob = pcm16PreviewWav([new Uint8Array([1, 2, 3, 4])], 16000);
  const b = Buffer.from(await blob.arrayBuffer());
  assert.equal(b.toString("ascii", 0, 4), "RIFF");
  assert.equal(b.readUInt32LE(4), 40);
  assert.equal(b.readUInt16LE(22), 1);
  assert.equal(b.readUInt32LE(24), 16000);
  assert.equal(b.readUInt16LE(34), 16);
  assert.equal(b.readUInt32LE(40), 4);
  assert.deepEqual([...b.subarray(44)], [1, 2, 3, 4]);
});

test("sends sequential chunks and updates cumulative preview", async () => {
  const { RemoteDictationPreview } = await load();
  const displayed = [];
  const responses = ["Привет", "мир"];
  const preview = new RemoteDictationPreview({
    canSend: () => true,
    request: async () => responses.shift(),
    onText: (text) => displayed.push(text),
  });
  preview.push(new ArrayBuffer(32000));
  await preview.tick();
  preview.push(new ArrayBuffer(32000));
  await preview.tick();
  await preview.stop();
  assert.deepEqual(displayed, ["Привет", "Привет мир"]);
});

test("bounds pending audio, prevents overlap and cancels in-flight preview", async () => {
  const { RemoteDictationPreview } = await load();
  let resolveRequest;
  let signal;
  let calls = 0;
  const displayed = [];
  const preview = new RemoteDictationPreview({
    canSend: () => true,
    request: (_, s) => {
      calls++;
      signal = s;
      return new Promise((resolve) => { resolveRequest = resolve; });
    },
    onText: (text) => displayed.push(text),
  });
  preview.push(new ArrayBuffer(32000));
  const running = preview.tick();
  for (let i = 0; i < 20; i++) preview.push(new ArrayBuffer(32000));
  assert.ok(preview.bytes <= preview.maxBytes);
  await preview.tick();
  assert.equal(calls, 1);
  await preview.stop();
  assert.equal(signal.aborted, true);
  resolveRequest("stale");
  await running;
  assert.deepEqual(displayed, []);
  assert.equal(preview.bytes, 0);
});

test("does not send when policy or settings disallow preview", async () => {
  const { RemoteDictationPreview } = await load();
  const preview = new RemoteDictationPreview({
    canSend: () => false,
    request: () => assert.fail("must not send audio"),
    onText: () => assert.fail("must not update preview"),
  });
  preview.push(new ArrayBuffer(32000));
  await preview.tick();
  assert.equal(preview.active, false);
});
