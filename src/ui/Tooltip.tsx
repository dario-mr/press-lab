import { useEffect, useRef } from 'react'

const delayMs = 500

/** Use instead of `title`, which draws the browser's own tooltip. */
export function tooltip(text: string | undefined) {
  return { 'data-tooltip': text, 'aria-description': text }
}

/** Draws every tooltip. It is a popover so that dialogs and scrolling panels cannot cover or clip it. */
export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const tip = ref.current!
    const listeners = new AbortController()
    let anchor: Element | null = null
    let timer: number | undefined

    function update() {
      const text = anchor?.getAttribute('data-tooltip')
      if (!anchor?.isConnected || !text) return tip.hidePopover()
      tip.textContent = text
      tip.showPopover()
      const box = anchor.getBoundingClientRect()
      const below = box.bottom + 8
      const top = below + tip.offsetHeight + 8 <= innerHeight ? below : box.top - tip.offsetHeight - 8
      const left = Math.min(box.left + (box.width - tip.offsetWidth) / 2, innerWidth - tip.offsetWidth - 8)
      tip.style.translate = `${Math.max(8, left)}px ${top}px`
    }
    const changes = new MutationObserver(update)

    function show(target: EventTarget | null) {
      const next = target instanceof Element ? target.closest('[data-tooltip]') : null
      if (next === anchor) return
      hide()
      anchor = next
      if (!next) return
      timer = window.setTimeout(() => {
        update()
        changes.observe(next, { attributeFilter: ['data-tooltip'] })
      }, delayMs)
    }
    // Keeps the anchor, so a used control stays quiet until the pointer or focus leaves it.
    function hide() {
      window.clearTimeout(timer)
      changes.disconnect()
      tip.hidePopover()
    }

    const options = { capture: true, signal: listeners.signal }
    document.addEventListener('pointerover', event => {
      if (event.pointerType !== 'touch' && !event.buttons) show(event.target)
    }, options)
    document.documentElement.addEventListener('pointerleave', () => show(null), { signal: listeners.signal })
    document.addEventListener('focusin', event => {
      if (event.target instanceof Element && event.target.matches(':focus-visible')) show(event.target)
    }, options)
    document.addEventListener('pointerdown', hide, options)
    document.addEventListener('keydown', hide, options)
    document.addEventListener('scroll', () => { if (tip.matches(':popover-open')) update() }, options)
    return () => {
      listeners.abort()
      window.clearTimeout(timer)
      changes.disconnect()
    }
  }, [])

  return <div ref={ref} className="tooltip" role="tooltip" popover="manual" />
}
