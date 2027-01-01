// Runs on the audio thread. Copies the microphone's sound, a batch at a time,
// to the window, with the engine's sample number of the batch's first sample.
// Several microphones connected to it arrive already added together.
const BATCH = 2048

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.batch = new Float32Array(BATCH)
    this.filled = 0
    this.firstFrame = 0
  }

  process(inputs) {
    const channels = inputs[0]
    const frames = channels && channels[0] ? channels[0].length : 128
    if (this.filled === 0) this.firstFrame = currentFrame
    for (let i = 0; i < frames; i++) {
      // Every channel of the input is mixed down to one.
      let sum = 0
      if (channels) for (let channel = 0; channel < channels.length; channel++) sum += channels[channel][i]
      this.batch[this.filled + i] = channels && channels.length > 1 ? sum / channels.length : sum
    }
    this.filled += frames
    if (this.filled + 128 > BATCH) {
      const samples = this.batch.slice(0, this.filled)
      this.port.postMessage({ frame: this.firstFrame, samples }, [samples.buffer])
      this.filled = 0
    }
    return true
  }
}

registerProcessor('capture', CaptureProcessor)
