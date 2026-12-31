// The gate consumes consecutive 32 ms frames of mono 16 kHz audio. Render
// quanta can be shorter and device rates can differ from the requested rate.
class LiveMicrophoneProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.packet = new Float32Array(512);
    this.written = 0;
    this.previous = 0;
    this.phase = 0;
  }

  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;

    // Carry the fractional source position across quanta using integer ticks.
    for (let i = 0; i < mono.length; i++) {
      const sample = mono[i];
      while (this.phase <= 0) {
        this.packet[this.written++] = sample + (sample - this.previous) * (this.phase / 16000);
        if (this.written === this.packet.length) {
          this.port.postMessage(this.packet, [this.packet.buffer]);
          this.packet = new Float32Array(512);
          this.written = 0;
        }
        this.phase += sampleRate;
      }
      this.phase -= 16000;
      this.previous = sample;
    }
    return true;
  }
}

registerProcessor("rie-live-microphone", LiveMicrophoneProcessor);
