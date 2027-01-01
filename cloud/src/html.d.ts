/** The remote's page, bundled into the relay as text (see `rules` in wrangler.jsonc). */
declare module '*.html' {
  const text: string
  export default text
}
