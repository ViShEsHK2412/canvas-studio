let region: HTMLElement | null = null

/** Says a result that otherwise shows only as pixels, such as a keyboard move (WCAG 4.1.3). */
export function announce(message: string) {
  if (!region) return
  // A trailing no-break space makes a repeated message a change, so it is read again.
  region.textContent = region.textContent === message ? `${message} ` : message
}

/** The polite live region `announce` writes to. Rendered once, empty, by the editor shell. */
export function Announcer() {
  return (
    <p
      ref={(el) => {
        region = el
        return () => {
          if (region === el) region = null
        }
      }}
      className="visually-hidden"
      role="status"
    />
  )
}
