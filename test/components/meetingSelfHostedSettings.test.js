const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { mountSettingsPanel } = require("../lib/settingsPanelHarness");

test("signed-out user can select Self-Hosted in Note Recording and configure a distinct server", async (t) => {
  const panel = await mountSettingsPanel(t, {
    module: "/components/settings/MeetingSettings.tsx",
    exportName: "MeetingTranscriptionPanel",
    settings: {
      meetingTranscriptionMode: "local",
      meetingUseLocalWhisper: "true",
      transcriptionMode: "self-hosted",
      remoteTranscriptionUrl: "https://dictation.example/v1",
      remoteTranscriptionModel: "dictation-model",
    },
    secrets: { isSignedIn: false },
    policy: { status: "unmanaged", policy: null, appVersion: "1.12.5" },
  });
  const selector = () =>
    panel.find((node) => node.props?.modes?.some?.((mode) => mode.id === "self-hosted"))[0];
  const option = selector().props.modes.find((mode) => mode.id === "self-hosted");
  assert.ok(option, "must offer self-hosted");
  assert.notEqual(option.disabled, true, "must not be disabled");
  assert.equal(option.badge, undefined, "must not show Coming Soon");
  await React.act(async () => selector().props.onSelect("self-hosted"));
  assert.equal(panel.state().meetingTranscriptionMode, "self-hosted");
  assert.equal(panel.state().meetingUseLocalWhisper, false);
  assert.equal(selector().props.activeMode, "self-hosted");
  const form = () =>
    panel.find((node) => typeof node.props?.onHeadersChange === "function" && node.props.service === "transcription")[0];
  assert.ok(form(), "URL/model/header panel must be rendered");
  await React.act(async () => {
    form().props.onUrlChange("https://meetings.example/v1");
    form().props.onModelChange("whisper-large-v3-turbo");
    form().props.onHeadersChange([{ name: "Authorization", value: "Bearer meeting-test" }]);
  });
  const state = panel.state();
  assert.equal(state.meetingRemoteTranscriptionUrl, "https://meetings.example/v1");
  assert.equal(state.meetingRemoteTranscriptionModel, "whisper-large-v3-turbo");
  assert.deepEqual(state.selfHostedSttHeaders.meeting, [{ name: "Authorization", value: "Bearer meeting-test" }]);
  assert.equal(state.remoteTranscriptionUrl, "https://dictation.example/v1");
  assert.equal(state.remoteTranscriptionModel, "dictation-model");
  assert.deepEqual(state.selfHostedSttHeaders.dictation, []);
  const { selectResolvedMeetingTranscription } = await panel.vite.ssrLoadModule("/stores/settingsStore.ts");
  const { resolveMeetingTranscriptionOptions } = await panel.vite.ssrLoadModule("/helpers/meetingTranscriptionRouting.js");
  const resolved = selectResolvedMeetingTranscription(state);
  assert.deepEqual(resolveMeetingTranscriptionOptions({
    transcriptionMode: resolved.transcriptionMode,
    remoteTranscriptionUrl: resolved.remoteTranscriptionUrl,
    remoteTranscriptionModel: resolved.remoteTranscriptionModel,
    language: "ru",
  }), {
    provider: "self-hosted", mode: "self-hosted",
    remoteTranscriptionUrl: "https://meetings.example/v1",
    model: "whisper-large-v3-turbo", language: "ru",
  });
});
