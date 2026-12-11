// Best-effort, opt-in preview for an ordinary OpenAI-compatible HTTP ASR server.
// The existing final transcription remains the authoritative transcript.
export function pcm16PreviewWav(chunks, sampleRate) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const ascii = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + size, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, size, true);
  return new Blob([header, ...chunks], { type: "audio/wav" });
}

export class RemoteDictationPreview {
  constructor({
    sampleRate = 16000,
    request,
    onText,
    onError,
    canSend,
    intervalMs = 2000,
    timeoutMs = 10000,
  }) {
    this.sampleRate = sampleRate;
    this.request = request;
    this.onText = onText;
    this.onError = onError;
    this.canSend = canSend;
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.maxBytes = sampleRate * 2 * 8;
    this.minBytes = sampleRate * 2 * 0.75;
    this.chunks = [];
    this.bytes = 0;
    this.text = "";
    this.active = true;
    this.controller = null;
    this.timer = null;
    this.display = Promise.resolve();
  }

  start() {
    if (this.active && !this.timer) this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  push(buffer) {
    if (!this.active || !(buffer instanceof ArrayBuffer) || buffer.byteLength % 2) return;
    if (buffer.byteLength > this.maxBytes) return;
    const chunk = new Uint8Array(buffer);
    this.chunks.push(chunk);
    this.bytes += chunk.byteLength;
    // A slow server must not cause an unbounded queue. Only preview loses audio;
    // the original recording and final transcription are independent.
    while (this.bytes > this.maxBytes) this.bytes -= this.chunks.shift().byteLength;
  }

  async tick() {
    if (!this.active || this.controller || this.bytes < this.minBytes) return;
    if (!this.canSend()) {
      this.stop();
      return;
    }
    const chunks = this.chunks;
    this.chunks = [];
    this.bytes = 0;
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const text = await this.request(pcm16PreviewWav(chunks, this.sampleRate), controller.signal);
      if (!this.active || controller.signal.aborted || !this.canSend()) return;
      if (typeof text !== "string" || !text.trim()) return;
      this.text = [this.text, text.trim()].filter(Boolean).join(" ").slice(-20000);
      // Keep display updates ordered, and drain them before the normal stop IPC.
      const snapshot = this.text;
      this.display = this.display
        .catch(() => {})
        .then(() => {
          if (this.active) return this.onText(snapshot);
        });
      await this.display;
    } catch (error) {
      if (this.active) this.onError?.(error);
      // A failed preview must not interfere with final transcription.
    } finally {
      clearTimeout(timeout);
      if (this.controller === controller) this.controller = null;
    }
  }

  stop() {
    this.active = false;
    clearInterval(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.chunks = [];
    this.bytes = 0;
    return this.display.catch(() => {});
  }
}
