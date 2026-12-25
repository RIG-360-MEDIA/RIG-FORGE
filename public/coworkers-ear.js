/**
 * How loud it is, measured in the browser's own sound part. A timer of the page is slowed to about once a second when
 * another tab is in front, and then one quiet moment looked like the end of a turn.
 */
class Ear extends AudioWorkletProcessor {
  constructor() { super(); this.sum = 0; this.n = 0; this.most = Math.round(sampleRate * 0.04) }
  process(inputs) {
    const wave = inputs[0]?.[0]
    if (!wave) return true
    for (const x of wave) this.sum += x * x
    this.n += wave.length
    if (this.n >= this.most) { this.port.postMessage({ level: Math.sqrt(this.sum / this.n), ms: (this.n / sampleRate) * 1000 }); this.sum = 0; this.n = 0 }
    return true
  }
}
registerProcessor('coworkers-ear', Ear)
