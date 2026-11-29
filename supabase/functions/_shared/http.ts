/** Small helpers shared by the edge functions. No dependencies: plain fetch against Supabase REST. */

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function env(name: string, fallback?: string): string {
  const v = Deno.env.get(name) ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing environment variable ${name}`);
  return v;
}

/** Constant-time comparison for shared secrets. */
export function sameSecret(a: string | null, b: string): boolean {
  if (!a) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export interface Rest {
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>;
  /** The RPC's JSON answer as an unparsed stream, for large results that are passed on as they are. */
  rpcBody(fn: string, args?: Record<string, unknown>): Promise<ReadableStream<Uint8Array>>;
  select<T>(pathAndQuery: string): Promise<T[]>;
  insert<T>(table: string, row: Record<string, unknown>): Promise<T[]>;
}

export class RestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** PostgREST client. `token` is the service key, or a user's JWT to act with that user's rights (RLS applies). */
export function rest(token: string, apikey = token): Rest {
  const base = env('SUPABASE_URL').replace(/\/+$/, '');
  const parse = (text: string): unknown => {
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return text;
    }
  };
  const send = async (path: string, init: RequestInit): Promise<Response> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { apikey, authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new RestError(res.status, (parse(await res.text()) as { message?: string } | null)?.message ?? `HTTP ${res.status}`);
    return res;
  };
  const call = async (path: string, init: RequestInit): Promise<unknown> => parse(await (await send(path, init)).text());
  return {
    rpc: <T>(fn: string, args: Record<string, unknown> = {}) => call(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }) as Promise<T>,
    rpcBody: async (fn: string, args: Record<string, unknown> = {}) => {
      const res = await send(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
      if (!res.body) throw new RestError(res.status, 'empty_response');
      return res.body;
    },
    select: <T>(pathAndQuery: string) => call(`/rest/v1/${pathAndQuery}`, { method: 'GET' }) as Promise<T[]>,
    insert: <T>(table: string, row: Record<string, unknown>) =>
      call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row), headers: { prefer: 'return=representation' } }) as Promise<T[]>,
  };
}

export const serviceRest = (): Rest => rest(env('SUPABASE_SERVICE_ROLE_KEY'));

/** Bearer token of the calling user, or null. */
export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : null;
}
