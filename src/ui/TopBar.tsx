import type { ReactNode } from 'react'
import { tooltip } from './Tooltip'

/** Shows where the player is on the left and the screen's tools on the right. Without `leave`, the player is already at the menu. */
export function TopBar({ leave, disabled, trail, children }: {
  leave?: () => void
  disabled?: boolean
  trail: ReactNode
  children: ReactNode
}) {
  const mark = <span className="press-mark" aria-hidden="true" />
  return (
    <header className="intro">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        {leave ? (
          <button className="bar-tool menu-button" aria-label="Main menu" {...tooltip('Main menu')} onClick={leave} disabled={disabled}>
            {mark}
            <span>Menu</span>
          </button>
        ) : mark}
        {trail}
      </nav>
      {children}
    </header>
  )
}
