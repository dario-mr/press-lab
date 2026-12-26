import { useEffect, useState } from 'react'
import { soundEngine } from '../audio/SoundEngine'
import { savedVolume, saveVolume, type Volume } from '../audio/volume'
import { qualityLevels, type QualityLevel } from '../rendering/quality'
import { sliderProps } from './PressControls'

export function Settings({ quality, setQuality }: { quality: QualityLevel; setQuality: (level: QualityLevel) => void }) {
  const [volume, setVolume] = useState(savedVolume)
  useEffect(() => soundEngine.setVolume(volume), [volume])
  function change(next: Volume) {
    setVolume(next)
    saveVolume(next)
  }
  const percent = `${Math.round(volume.level * 100)}%`

  return <>
    <button type="button" aria-label="Settings" title="Settings" popoverTarget="settings">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10.3 5.0L10.5 2.1L13.5 2.1L13.7 5.0L15.7 5.8L17.9 4.0L20.0 6.1L18.2 8.3L19.0 10.3L21.9 10.5L21.9 13.5L19.0 13.7L18.2 15.7L20.0 17.9L17.9 20.0L15.7 18.2L13.7 19.0L13.5 21.9L10.5 21.9L10.3 19.0L8.3 18.2L6.1 20.0L4.0 17.9L5.8 15.7L5.0 13.7L2.1 13.5L2.1 10.5L5.0 10.3L5.8 8.3L4.0 6.1L6.1 4.0L8.3 5.8Z" /><circle cx="12" cy="12" r="3" />
      </svg>
    </button>
    <div id="settings" popover="auto" aria-label="Settings">
      <div className="setting" role="group" aria-label="Quality">
        <span aria-hidden="true">Quality</span>
        {(Object.keys(qualityLevels) as QualityLevel[]).map(level => (
          <button key={level} type="button" aria-pressed={quality === level} onClick={() => setQuality(level)}>
            {level[0].toUpperCase() + level.slice(1)}
          </button>
        ))}
      </div>
      <div className="setting" role="group" aria-label="Sound">
        <span aria-hidden="true">Sound</span>
        <button type="button" aria-pressed={volume.muted} onClick={() => change({ ...volume, muted: !volume.muted })}>Mute</button>
        <input type="range" {...sliderProps} aria-label="Volume" aria-valuetext={percent} min={0} max={1} step={0.05} value={volume.level}
          onChange={event => change({ level: event.currentTarget.valueAsNumber, muted: false })} />
        <output>{percent}</output>
      </div>
    </div>
  </>
}
