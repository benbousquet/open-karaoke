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
