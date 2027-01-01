/** A picture written into the page as a data: address, so the remote stays one file. */
declare module '*.webp?inline' {
  const address: string
  export default address
}
