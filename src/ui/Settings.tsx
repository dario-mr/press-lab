import { qualityLevels, type QualityLevel } from '../rendering/quality'

export function Settings({ quality, setQuality }: { quality: QualityLevel; setQuality: (level: QualityLevel) => void }) {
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
    </div>
  </>
}
