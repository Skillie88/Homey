// Minimal Deno typings so the functions can be type-checked with tsc in CI (Deno itself needs none).
declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
