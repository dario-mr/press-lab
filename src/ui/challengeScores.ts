// Keep a session best even when the browser denies storage access.
const session = new Map<string, number>()
const key = (id: string) => 'press-lab-stars-' + id

export function bestStars(id: string) {
  const best = session.get(id) ?? 0
  try {
    const saved = Number(localStorage.getItem(key(id)))
    if (Number.isInteger(saved) && saved > best && saved <= 3) session.set(id, saved)
  } catch { /* Storage is optional. */ }
  return session.get(id) ?? 0
}

export function saveStars(id: string, stars: number) {
  const best = bestStars(id)
  if (stars <= best) return best
  session.set(id, stars)
  try {
    localStorage.setItem(key(id), String(stars))
  } catch { /* Keep the session best. */ }
  return stars
}

export function clearStars(id: string) {
  session.delete(id)
  try {
    localStorage.removeItem(key(id))
  } catch { /* Storage is optional. */ }
}
