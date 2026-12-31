/** Stands still on purpose: compiling the first shaders would freeze any animation. */
export function LoadingMessage() {
  return (
    <div className="viewport-message loading-message" role="status">
      <span className="press-mark" aria-hidden="true" />
      <strong>Building up pressure…</strong>
      <span>Keep hands clear of the plate.</span>
    </div>
  )
}
