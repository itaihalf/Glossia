// Local bootstrap for Netlify CLI 27.33.0. Its Deno server normally
// listens on every network interface, even if the proxy is local.
const deno = globalThis.Deno
const start = deno.serve.bind(deno)
deno.serve = (options, handler) => start({ ...options, hostname: '127.0.0.1' }, handler)
export const { serve } = await import('https://v4-2-0--edge.netlify.com/bootstrap/server.ts')
