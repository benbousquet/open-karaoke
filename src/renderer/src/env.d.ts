/// <reference path="../../preload/api.ts" />

declare module '*.css'

/** Pictures, imported as the address the built app serves them from. */
declare module '*.png' {
  const url: string
  export default url
}
declare module '*.webp' {
  const url: string
  export default url
}

/** A file's own address in the built app, never folded into the page as a data: address (which the page's security policy refuses for code). */
declare module '*?url&no-inline' {
  const address: string
  export default address
}
