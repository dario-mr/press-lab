import { useEffect, useState } from 'react'
import { soundEngine } from '../audio/SoundEngine'
import { savedVolume, saveVolume, type Volume } from '../audio/volume'
import { qualityLevels, type QualityLevel } from '../rendering/quality'
import { tooltip } from './Tooltip'

const levels = (Object.keys(qualityLevels) as QualityLevel[]).reverse()

export function Settings({ quality, setQuality, showShortcuts }: {
  quality: QualityLevel
  setQuality: (level: QualityLevel) => void
  showShortcuts: () => void
}) {
  const [volume, setVolume] = useState(savedVolume)
  useEffect(() => soundEngine.setVolume(volume), [volume])
  function change(next: Volume) {
    setVolume(next)
    saveVolume(next)
  }
  const qualityName = quality[0].toUpperCase() + quality.slice(1)
  const percent = `${Math.round(volume.level * 100)}%`

  return <>
    <button type="button" className="bar-tool compact" aria-label="Settings" {...tooltip('Settings')} popoverTarget="settings">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10.3 5.0L10.5 2.1L13.5 2.1L13.7 5.0L15.7 5.8L17.9 4.0L20.0 6.1L18.2 8.3L19.0 10.3L21.9 10.5L21.9 13.5L19.0 13.7L18.2 15.7L20.0 17.9L17.9 20.0L15.7 18.2L13.7 19.0L13.5 21.9L10.5 21.9L10.3 19.0L8.3 18.2L6.1 20.0L4.0 17.9L5.8 15.7L5.0 13.7L2.1 13.5L2.1 10.5L5.0 10.3L5.8 8.3L4.0 6.1L6.1 4.0L8.3 5.8Z" /><circle cx="12" cy="12" r="3" />
      </svg>
      <span>Settings</span>
    </button>
    <div id="settings" popover="auto" aria-label="Settings">
      <div className="setting">
        <span aria-hidden="true">Quality</span>
        <input type="range" aria-label="Quality" aria-valuetext={qualityName} min={0} max={levels.length - 1} value={levels.indexOf(quality)}
          onChange={event => setQuality(levels[event.currentTarget.valueAsNumber])} />
        <output>{qualityName}</output>
      </div>
      <div className="setting" role="group" aria-label="Sound">
        <span aria-hidden="true">Sound</span>
        <button type="button" aria-pressed={volume.muted} onClick={() => change({ ...volume, muted: !volume.muted })}>Mute</button>
        <input type="range" aria-label="Volume" aria-valuetext={percent} min={0} max={1} step={0.05} value={volume.level} disabled={volume.muted}
          onChange={event => change({ ...volume, level: event.currentTarget.valueAsNumber })} />
        <output>{percent}</output>
      </div>
      <button type="button" className="shortcut-button" aria-keyshortcuts="?" aria-haspopup="dialog" onClick={event => {
        // Closing first sends focus back to the settings button, where the guide returns it.
        event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
        showShortcuts()
      }}>Keyboard shortcuts <kbd aria-hidden="true">?</kbd></button>
    </div>
  </>
}
