import type { ScenePreset } from '../presets/catalogue'
import { campaignProgress } from './CampaignPicker'
import type { GameMode } from './MainMenu'

/** Without a game, this is the main menu. Only the campaign has levels. */
export type Route = { game?: GameMode; level?: ScenePreset }

const base = import.meta.env.BASE_URL
export const pathOf = ({ game, level }: Route) => base + (game?.toLowerCase() ?? '') + (level ? '/' + level.id : '')

/** Adds a history entry, unless the address already shows this route. */
export function showRoute(route: Route) {
  if (location.pathname !== pathOf(route)) window.history.pushState(null, '', pathOf(route))
}

export function replaceRoute(route: Route) {
  window.history.replaceState(null, '', pathOf(route))
}

/** Reads the address bar. A locked or unknown level becomes the campaign page, and any other unknown address the main menu. */
export function readRoute(): Route {
  const [page, id] = location.pathname.slice(base.length).split('/')
  if (page === 'sandbox') return { game: 'Sandbox' }
  if (page !== 'campaign') return {}
  const level = campaignProgress().levels.find(({ preset, unlocked }) => unlocked && preset.id === id)?.preset
  const route: Route = { game: 'Campaign', level }
  if (id && !level) replaceRoute(route)
  return route
}
