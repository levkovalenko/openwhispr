import { createStreamingThinkFilter } from "./streamingThinkFilter";

// Preserve the existing completion validators by reconstructing the chat response.
// A partial stream never becomes an authoritative completion.
export async function readPreviewCompletion(
  response: Response,
  onPreviewText: (text: string) => void,
  signal: AbortSignal
) {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    return response.json();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing completion stream");
  const decoder = new TextDecoder();
  const filter = createStreamingThinkFilter();
  let buffer = "";
  let raw = "";
  let visible = "";
  let finishReason: string | null = null;
  let done = false;
  let lastUpdate = 0;
  let usage: unknown;
  const line = (value: string) => {
    if (!value.startsWith("data:")) return;
    const data = value.slice(5).trim();
    if (data === "[DONE]") {
      done = true;
      return;
    }
    const event = JSON.parse(data);
    if (event.error) throw new Error("Completion stream returned an error");
    if (event.usage) usage = event.usage;
    const choice = event.choices?.find((item: { index?: number }) => (item.index ?? 0) === 0);
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = choice?.delta?.content;
    if (typeof delta !== "string") return;
    raw += delta;
    visible += filter(delta);
    if (visible.trim() && Date.now() - lastUpdate >= 80) {
      lastUpdate = Date.now();
      onPreviewText(visible);
    }
  };
  try {
    while (!done) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const value of lines) line(value.trim());
    }
    buffer += decoder.decode();
    if (buffer.trim()) line(buffer.trim());
    signal.throwIfAborted();
    if (!finishReason) throw new Error("Completion stream ended before final status");
    visible += filter.finish();
    if (visible.trim()) onPreviewText(visible);
    return {
      choices: [{ message: { content: raw }, finish_reason: finishReason }],
      usage,
    };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
