let audioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      audioCtx = new Ctor()
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    return audioCtx
  } catch {
    return null
  }
}

function tone(freq: number, endFreq: number, duration: number, gain: number, type: OscillatorType) {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()
    const t = ctx.currentTime
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t + duration)
    amp.gain.setValueAtTime(gain, t)
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(amp)
    amp.connect(ctx.destination)
    osc.start(t)
    osc.stop(t + duration + 0.02)
  } catch {
    /* sound is decorative — never fail on it */
  }
}

/** soft countdown beep */
export function playTick() {
  tone(880, 880, 0.12, 0.06, 'sine')
}

/** shutter click */
export function playShutter() {
  tone(1400, 240, 0.09, 0.07, 'square')
}
