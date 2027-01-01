/// <reference path="../../preload/api.ts" />

declare module '*.css'

/** A file's own address in the built app, never folded into the page as a data: address (which the page's security policy refuses for code). */
declare module '*?url&no-inline' {
  const address: string
  export default address
}
