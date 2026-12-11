const test = require("node:test");
const assert = require("node:assert/strict");
const { transcribeSelfHostedMeetingChunk } = require("../../src/helpers/selfHostedMeetingTranscription");

const route = {
  transport: "http-batch",
  provider: "self-hosted",
  endpoint: "https://asr.example/v1/audio/transcriptions",
  model: "whisper-large-v3-turbo",
  language: "ru",
};

test("meeting sends WAV, model, language and only scoped headers to the configured endpoint", async () => {
  const wav = Buffer.from([82, 73, 70, 70]);
  const result = await transcribeSelfHostedMeetingChunk(wav, {
    route,
    headers: { authorization: "Bearer meeting-test-key" },
    fetchImpl: async (url, init) => {
      assert.equal(url, route.endpoint);
      assert.equal(init.redirect, "error");
      assert.equal(init.method, "POST");
      assert.equal(init.headers.authorization, "Bearer meeting-test-key");
      assert.equal(init.body.get("model"), route.model);
      assert.equal(init.body.get("language"), "ru");
      assert.equal(init.body.get("response_format"), "json");
      const file = init.body.get("file");
      assert.equal(file.type, "audio/wav");
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), wav);
      return Response.json({ text: "тест" });
    },
  });
  assert.deepEqual(result, { success: true, text: "тест" });
});

test("retries a transient failure once, never a credential refusal", async () => {
  let calls = 0;
  const result = await transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route,
    fetchImpl: async () => ++calls === 1 ? new Response("", { status: 503 }) : Response.json({ text: "ok" }),
  });
  assert.equal(calls, 2);
  assert.equal(result.text, "ok");
  calls = 0;
  await assert.rejects(transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route,
    fetchImpl: async () => { calls++; return new Response("secret", { status: 401 }); },
  }), /HTTP 401/);
  assert.equal(calls, 1);
});

test("invalid routes and aborted sessions never send audio", async () => {
  const fetchImpl = () => assert.fail("must not send audio");
  await assert.rejects(transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route: { ...route, provider: "openai" }, fetchImpl,
  }), /Invalid self-hosted/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route, signal: controller.signal, fetchImpl,
  }), { name: "AbortError" });
});

test("rejects malformed responses rather than committing a false empty transcript", async () => {
  await assert.rejects(transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route,
    fetchImpl: async () => Response.json({ unexpected: true }),
  }), /no text field/);
});

test("invalid JSON does not expose a server response body", async () => {
  await assert.rejects(transcribeSelfHostedMeetingChunk(Buffer.alloc(2), {
    route,
    fetchImpl: async () => new Response("sensitive upstream message"),
  }), { message: "Self-hosted meeting ASR returned invalid JSON." });
});
