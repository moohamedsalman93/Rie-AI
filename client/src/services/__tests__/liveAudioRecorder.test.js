import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAudioRecorder } from "../liveAudioService";

vi.mock("../chatApi", () => ({ API_BASE_URL: "http://localhost:8000", getAppToken: () => "test" }));

// Mock only browser hardware: exercise the real capture callback and PCM encoder.
describe("live microphone capture", () => {
  let recorder, processor, track, stream, context, getUserMedia, onChunk, onVolume;

  beforeEach(() => {
    processor = { connect: vi.fn(), disconnect: vi.fn() };
    track = { stop: vi.fn(), getSettings: () => ({ echoCancellation: true }) };
    stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    getUserMedia = vi.fn().mockResolvedValue(stream);
    context = {
      state: "running",
      close: vi.fn().mockResolvedValue(),
      createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
      createScriptProcessor: vi.fn(() => processor),
      createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })),
      destination: {},
    };
    vi.stubGlobal("navigator", { mediaDevices: {
      getSupportedConstraints: () => ({ echoCancellation: true }), getUserMedia,
    } });
    vi.stubGlobal("window", {
      AudioContext: vi.fn(function () { return context; }),
      btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    });
    recorder = new LiveAudioRecorder();
    onChunk = vi.fn();
    onVolume = vi.fn();
  });

  afterEach(() => {
    recorder.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function capture(samples) {
    processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
  }

  function pcm(index = 0) {
    const bytes = Buffer.from(onChunk.mock.calls[index][0], "base64");
    return Array.from({ length: bytes.length / 2 }, (_, i) => bytes.readInt16LE(i * 2));
  }

  function enableWorklet() {
    context.audioWorklet = { addModule: vi.fn().mockResolvedValue() };
    window.AudioWorkletNode = vi.fn(function () {
      this.port = { close: vi.fn() };
      this.connect = vi.fn();
      this.disconnect = vi.fn();
    });
  }

  it("recovers a worklet that loads but never delivers PCM on the original device", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    enableWorklet();
    await recorder.start(onChunk, onVolume);
    const staleMessage = recorder.processorNode.port.onmessage;
    vi.advanceTimersByTime(2000);
    expect(context.createScriptProcessor).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledOnce();
    staleMessage({ data: new Float32Array([1]) });
    capture(new Float32Array([0.5]));
    expect(onChunk).toHaveBeenCalledOnce();
    expect(pcm()).toEqual([16383]);
    expect(track.stop).not.toHaveBeenCalled();
  });

  it("tracks frame delivery throughout the call, accepts silence, and cancels on mute", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    enableWorklet();
    const onError = vi.fn();
    recorder = new LiveAudioRecorder(onError);
    await recorder.start(onChunk, onVolume);
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(900);
      recorder.processorNode.port.onmessage({ data: new Float32Array(512) });
    }
    expect(onChunk).toHaveBeenCalledTimes(5);
    expect(context.createScriptProcessor).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(context.createScriptProcessor).toHaveBeenCalledOnce();
    await recorder.setMuted(true);
    vi.advanceTimersByTime(10000);
    expect(onError).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases the microphone and reports an input failure if both processors stall", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    enableWorklet();
    const onError = vi.fn();
    recorder = new LiveAudioRecorder(onError);
    await recorder.start(onChunk, onVolume);
    vi.advanceTimersByTime(10000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/No audio frames/));
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(onChunk).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opens one stream for concurrent starts and discards queued worklet packets after mute", async () => {
    enableWorklet();
    const starting = recorder.start(onChunk, onVolume);
    await Promise.all([starting, recorder.start(onChunk, onVolume)]);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(context.audioWorklet.addModule).toHaveBeenCalledOnce();
    expect(window.AudioWorkletNode).toHaveBeenCalledWith(context, "rie-live-microphone", expect.any(Object));
    expect(context.createScriptProcessor).not.toHaveBeenCalled();
    const node = recorder.processorNode;
    const deliver = node.port.onmessage;
    const frame = { data: new Float32Array(512).fill(0.001) };
    deliver(frame);
    expect(pcm()).toEqual(Array(512).fill(32));
    await recorder.setMuted(true);
    expect(node.port.close).toHaveBeenCalledOnce();
    expect(node.port.onmessage).toBeNull();
    await recorder.setMuted(false);
    deliver(frame);
    expect(onChunk).toHaveBeenCalledOnce();
    recorder.processorNode.port.onmessage(frame);
    expect(onChunk).toHaveBeenCalledTimes(2);
  });

  it("cannot revive a stopped recorder while the worklet module loads", async () => {
    enableWorklet();
    let finish;
    context.audioWorklet.addModule.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const starting = recorder.start(onChunk, onVolume);
    await vi.waitFor(() => expect(finish).toBeDefined());
    recorder.stop();
    finish();
    await starting;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(window.AudioWorkletNode).not.toHaveBeenCalled();
    expect(context.createScriptProcessor).not.toHaveBeenCalled();
    expect(recorder.isRecording).toBe(false);
  });

  it.each(["loading", "processing"])("recovers from a worklet %s error without reopening the device", async (stage) => {
    enableWorklet();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    if (stage === "loading") context.audioWorklet.addModule.mockRejectedValue(new Error("Unavailable"));
    await recorder.start(onChunk, onVolume);
    if (stage === "processing") {
      const node = recorder.processorNode;
      node.onprocessorerror();
      expect(node.port.close).toHaveBeenCalledOnce();
    }
    capture(new Float32Array([0.5]));
    expect(pcm()).toEqual([16383]);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(track.stop).not.toHaveBeenCalled();
  });

  it("preserves quiet syllables below the old noise gate without modifying input", async () => {
    await recorder.start(onChunk, onVolume);
    const input = new Float32Array([0.001, -0.001, 0.0005, -0.0005]);
    const original = input.slice();
    capture(input);
    expect(pcm()).toEqual([32, -32, 16, -16]);
    expect(input).toEqual(original);
    expect(onVolume.mock.calls[0][0]).toBeGreaterThan(0);
  });

  it("streams quiet word endings and silence in order for server speech detection", async () => {
    await recorder.start(onChunk, onVolume);
    for (const amplitude of [0.05, 0.01, 0.002, 0.0005, 0]) {
      capture(new Float32Array([amplitude, -amplitude]));
    }
    expect(onChunk).toHaveBeenCalledTimes(5);
    expect(pcm(2)).toEqual([65, -65]);
    expect(pcm(3)).toEqual([16, -16]);
    expect(pcm(4)).toEqual([0, 0]);
  });

  it("keeps echo cancellation and gain control while encoding mono 16kHz PCM", async () => {
    await recorder.start(onChunk, onVolume);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({
      channelCount: 1, sampleRate: 16000, echoCancellation: { exact: true },
      noiseSuppression: true, autoGainControl: true,
    }) });
    expect(window.AudioContext).toHaveBeenCalledWith({ sampleRate: 16000, latencyHint: "interactive" });
    capture(new Float32Array([-2, -1, 0, 1, 2]));
    expect(pcm()).toEqual([-32768, -32768, 0, 32767, 32767]);
  });

  it("releases hardware on mute and explicitly reacquires on unmute", async () => {
    await recorder.start(onChunk, onVolume);
    const staleCallback = processor.onaudioprocess;
    await recorder.setMuted(true);
    capture(new Float32Array([0.05]));
    expect(onChunk).not.toHaveBeenCalled();
    expect(onVolume).toHaveBeenLastCalledWith(0);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    expect(recorder.mediaStream).toBeNull();
    expect(recorder.isRecording).toBe(false);
    const freshTrack = { ...track, stop: vi.fn() };
    const freshStream = { getTracks: () => [freshTrack], getAudioTracks: () => [freshTrack] };
    getUserMedia.mockResolvedValueOnce(freshStream);
    await recorder.setMuted(false);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(recorder.mediaStream).toBe(freshStream);
    expect(freshTrack.stop).not.toHaveBeenCalled();
    staleCallback({ inputBuffer: { getChannelData: () => new Float32Array([0.5]) } });
    expect(onChunk).not.toHaveBeenCalled();
    capture(new Float32Array([0.001]));
    expect(pcm()).toEqual([32]);
  });

  it("releases the microphone and ignores callbacks after stopping", async () => {
    await recorder.start(onChunk, onVolume);
    recorder.stop();
    capture(new Float32Array([0.05]));
    expect(onChunk).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(processor.disconnect).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("releases late microphone access without starting capture after stop", async () => {
    let resolvePermission;
    getUserMedia.mockReturnValue(new Promise((resolve) => { resolvePermission = resolve; }));
    const starting = recorder.start(onChunk, onVolume);
    recorder.stop();
    resolvePermission(stream);
    await starting;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(window.AudioContext).not.toHaveBeenCalled();
    expect(recorder.isRecording).toBe(false);
  });

  it("does not request hardware when a call starts muted or unmute is called after stop", async () => {
    await recorder.setMuted(true);
    await recorder.start(onChunk, onVolume);
    expect(getUserMedia).not.toHaveBeenCalled();
    recorder.stop();
    await recorder.setMuted(false);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("stops a late permission grant after mute", async () => {
    let resolvePermission;
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => { resolvePermission = resolve; }));
    const starting = recorder.start(onChunk, onVolume);
    await recorder.setMuted(true);
    resolvePermission(stream);
    await starting;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(window.AudioContext).not.toHaveBeenCalled();
    expect(recorder.mediaStream).toBeNull();
  });

  it("does not let an older permission grant replace an unmuted stream", async () => {
    let resolveOld;
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    const oldStart = recorder.start(onChunk, onVolume);
    await recorder.setMuted(true);
    const freshTrack = { ...track, stop: vi.fn() };
    const freshStream = { getTracks: () => [freshTrack], getAudioTracks: () => [freshTrack] };
    getUserMedia.mockResolvedValueOnce(freshStream);
    await recorder.setMuted(false);
    resolveOld(stream);
    await oldStart;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(freshTrack.stop).not.toHaveBeenCalled();
    expect(recorder.mediaStream).toBe(freshStream);
    expect(recorder.isRecording).toBe(true);
  });

  it("deduplicates pending acquisition and handles mute/unmute/mute", async () => {
    let resolvePermission;
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => { resolvePermission = resolve; }));
    const starting = recorder.start(onChunk, onVolume);
    const duplicate = recorder.setMuted(false);
    expect(getUserMedia).toHaveBeenCalledOnce();
    await recorder.setMuted(true);
    resolvePermission(stream);
    await Promise.all([starting, duplicate]);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(recorder.isRecording).toBe(false);
    expect(recorder.isMuted).toBe(true);
  });

  it("cleans up tracks if audio initialization fails on unmute", async () => {
    await recorder.start(onChunk, onVolume);
    await recorder.setMuted(true);
    window.AudioContext.mockImplementationOnce(function () { throw new Error("Audio device unavailable"); });
    await expect(recorder.setMuted(false)).rejects.toThrow("Audio device unavailable");
    expect(track.stop).toHaveBeenCalledTimes(2);
    expect(recorder.mediaStream).toBeNull();
    expect(recorder.isRecording).toBe(false);
  });

  it("ignores rejected obsolete microphone requests after mute", async () => {
    let rejectPermission;
    getUserMedia.mockReturnValueOnce(new Promise((_, reject) => { rejectPermission = reject; }));
    const starting = recorder.start(onChunk, onVolume);
    await recorder.setMuted(true);
    rejectPermission(new Error("Permission cancelled"));
    await expect(starting).resolves.toBeUndefined();
    expect(recorder.mediaStream).toBeNull();
  });

  it("releases a suspended context immediately when muted before resume finishes", async () => {
    let finishResume;
    context.state = "suspended";
    context.resume = vi.fn(() => new Promise((resolve) => { finishResume = resolve; }));
    const starting = recorder.start(onChunk, onVolume);
    await vi.waitFor(() => expect(context.resume).toHaveBeenCalled());
    await recorder.setMuted(true);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    finishResume();
    await starting;
    expect(recorder.isRecording).toBe(false);
    expect(context.createMediaStreamSource).not.toHaveBeenCalled();
  });
});

describe("microphone worklet", () => {
  let Processor;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("AudioWorkletProcessor", class {
      port = { postMessage: vi.fn() };
    });
    vi.stubGlobal("registerProcessor", (name, implementation) => {
      expect(name).toBe("rie-live-microphone");
      Processor = implementation;
    });
    await import("../liveAudioRecorder.worklet.js");
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([16000, 44100, 48000])("preserves 32 ms packets across render quanta at %i Hz", (rate) => {
    vi.stubGlobal("sampleRate", rate);
    const worklet = new Processor();
    expect(worklet.process([[]])).toBe(true);
    // A 160 ms ramp spans five packets, including fractional sample positions.
    const ramp = Float32Array.from({ length: rate * 0.16 }, (_, i) => i / rate);
    for (let i = 0; i < ramp.length; i += 128) {
      worklet.process([[ramp.subarray(i, i + 128)]]);
    }
    expect(worklet.port.postMessage).toHaveBeenCalledTimes(5);
    worklet.port.postMessage.mock.calls.forEach(([packet, transfers], i) => {
      expect(packet).toHaveLength(512);
      expect(transfers[0]).toBe(packet.buffer);
      expect(packet[0]).toBeCloseTo(i * 512 / 16000, 6);
      expect(packet[511]).toBeCloseTo((i * 512 + 511) / 16000, 6);
    });
  });
});
