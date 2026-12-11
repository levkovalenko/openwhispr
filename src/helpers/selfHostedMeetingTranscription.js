// Buffered meeting ASR over the same OpenAI-compatible HTTP contract as uploads.
const MAX_ATTEMPTS = 2;
const REQUEST_TIMEOUT_MS = 30_000;

async function transcribeSelfHostedMeetingChunk(
  wav,
  { route, headers = {}, signal, fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }
) {
  if (route?.transport !== "http-batch" || route.provider !== "self-hosted" || !route.model) {
    throw new Error("Invalid self-hosted meeting transcription route.");
  }
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    signal?.throwIfAborted();
    const body = new FormData();
    body.append("file", new Blob([wav], { type: "audio/wav" }), "meeting.wav");
    body.append("model", route.model);
    if (route.language) body.append("language", route.language);
    body.append("response_format", "json");
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetchImpl(route.endpoint, {
        method: "POST",
        headers,
        // Meeting audio must never be redirected to another endpoint.
        redirect: "error",
        body,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === "DEVICE_POLICY_BLOCKED") throw error;
      if (attempt + 1 < MAX_ATTEMPTS) continue;
      throw new Error("Self-hosted meeting ASR request failed or timed out.");
    }
    signal?.throwIfAborted();
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
        await response.body?.cancel().catch(() => {});
        continue;
      }
      throw new Error(`Self-hosted meeting ASR returned HTTP ${response.status}.`);
    }
    let data;
    try {
      data = await response.json();
    } catch {
      signal?.throwIfAborted();
      throw new Error("Self-hosted meeting ASR returned invalid JSON.");
    }
    signal?.throwIfAborted();
    if (typeof data?.text !== "string") {
      throw new Error("Self-hosted meeting ASR returned no text field.");
    }
    return { success: true, text: data.text };
  }
  throw new Error("Self-hosted meeting ASR request failed.");
}

module.exports = { transcribeSelfHostedMeetingChunk };
