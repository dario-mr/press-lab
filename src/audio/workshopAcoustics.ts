import type { SoundEvent } from '../simulation/soundEvents'

/** Two quiet early reflections give the press some width without repeating the hit. */
export function reflectWorkshop(context: BaseAudioContext, send: AudioNode, output: AudioNode) {
  const input = new GainNode(context, { gain: 0.055, channelCount: 1, channelCountMode: 'explicit' })
  const damp = new BiquadFilterNode(context, { type: 'lowpass', frequency: 3200, Q: -3 })
  send.connect(input).connect(damp)
  const stereo = context.createChannelMerger(2)
  stereo.connect(output)
  for (const [side, seconds] of [0.013, 0.021].entries()) {
    const delay = new DelayNode(context, { delayTime: seconds, maxDelayTime: 0.03 })
    damp.connect(delay).connect(stereo, 0, side)
  }
}

/** Strike a short, inharmonic set of modes in the bed. The sharp upper modes die first. */
export function steelResponse(context: BaseAudioContext) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(1, Math.ceil(rate * 0.52), rate)
  const data = buffer.getChannelData(0)
  for (const [frequency, amplitude, damping] of [[92, 0.55, 24], [231, 0.24, 13], [537, 0.14, 17], [1263, 0.09, 32]]) {
    let level = amplitude
    const decay = Math.exp(-damping / rate)
    for (let i = 0; i < data.length; i++) {
      data[i] += level * Math.sin(2 * Math.PI * frequency * i / rate)
      level *= decay
    }
  }
  return buffer
}

export function strikeLevel({ kind, position, mass, intensity }: SoundEvent) {
  if (!mass || (kind !== 'impact' && kind !== 'fracture')) return 0
  if (Math.max(Math.abs(position.x), Math.abs(position.z)) > 1 || position.y < -0.02) return 0
  return Math.min(1, Math.sqrt(mass / 2)) * intensity
}
