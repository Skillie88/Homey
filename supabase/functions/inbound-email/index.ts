/**
 * Booking import (Cloud plan).
 *
 * Two ways in:
 *  1. An e-mail provider's inbound webhook posts a confirmation e-mail the owner forwarded to the
 *     property's unique address:   { to, from, subject, text, html, message_id }   + x-inbound-secret
 *  2. The app posts a screenshot or a shared WhatsApp text with the user's login:
 *                                  { property_id, source, text?, image_base64?, media_type? }
 *
 * What happens: the text is cleaned of passport and card numbers, an LLM extracts the reservation
 * fields as strict JSON, the result is validated with the same code the app uses, and ONE row is
 * written to import_drafts with status 'draft'.
 *
 * What never happens here: no booking, guest or ledger row is created. The owner reviews the draft
 * in the app and confirms it with one tap; the booking is then created on the device.
 *
 * Privacy: the message goes to the LLM provider (a sub-processor, see docs/05-pdpa.md) after
 * redaction; the raw e-mail body and the screenshot are not stored, only the extracted fields.
 */
import {
  EXTRACTION_SCHEMA,
  buildExtractionPrompt,
  detectChannel,
  htmlToText,
  normaliseExtraction,
  redactSensitive,
} from '../_shared/core/importer.ts';
import { bearer, env, json, rest, sameSecret, serviceRest } from '../_shared/http.ts';

const MAX_TEXT = 60_000; // characters; confirmation e-mails are far smaller
const MAX_IMAGE_B64 = 7_000_000; // ≈ 5 MB image
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface Inbound {
  propertyId: string;
  source: 'email' | 'screenshot' | 'whatsapp';
  from: string | null;
  subject: string | null;
  text: string;
  image: { data: string; mediaType: string } | null;
  rawRef: string | null;
}

type Parsed = { ok: true; inbound: Inbound } | { ok: false; status: number; error: string };

function localPart(to: unknown): string | null {
  const first = Array.isArray(to) ? to[0] : to;
  const address = typeof first === 'string' ? first : (first as { address?: string } | null)?.address;
  const m = /<?([a-z0-9._+-]+)@/i.exec(address ?? '');
  return m ? m[1].toLowerCase().split('+')[0] : null;
}

async function parseRequest(req: Request): Promise<Parsed> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, status: 400, error: 'invalid_json' };
  }
  const service = serviceRest();

  // 1. Provider webhook: authenticated by a shared secret, property found by the address.
  if (sameSecret(req.headers.get('x-inbound-secret'), env('INBOUND_WEBHOOK_SECRET'))) {
    const local = localPart(body.to);
    if (!local) return { ok: false, status: 400, error: 'no_recipient' };
    const rows = await service.select<{ property_id: string }>(`inbound_addresses?local_part=eq.${encodeURIComponent(local)}&select=property_id`);
    // Unknown address: answer 200 so the provider does not retry, and reveal nothing.
    if (rows.length === 0) return { ok: false, status: 200, error: 'unknown_address' };
    const text = typeof body.text === 'string' && body.text.trim() ? body.text : typeof body.html === 'string' ? htmlToText(body.html) : '';
    return {
      ok: true,
      inbound: {
        propertyId: rows[0].property_id,
        source: 'email',
        from: typeof body.from === 'string' ? body.from.slice(0, 200) : null,
        subject: typeof body.subject === 'string' ? body.subject.slice(0, 300) : null,
        text,
        image: null,
        rawRef: typeof body.message_id === 'string' ? body.message_id.slice(0, 300) : null,
      },
    };
  }

  // 2. App upload: authenticated as the user; must be owner or manager of the property.
  const token = bearer(req);
  if (!token) return { ok: false, status: 401, error: 'not_authenticated' };
  const propertyId = typeof body.property_id === 'string' ? body.property_id : '';
  if (!/^[0-9a-f-]{36}$/.test(propertyId)) return { ok: false, status: 400, error: 'invalid_property_id' };
  let role: string | undefined;
  try {
    // Queried with the user's own token: RLS returns a row only if they are a member.
    const mine = await rest(token, env('SUPABASE_ANON_KEY')).select<{ role: string }>(`property_members?property_id=eq.${propertyId}&select=role`);
    role = mine[0]?.role;
  } catch {
    return { ok: false, status: 401, error: 'not_authenticated' };
  }
  if (role !== 'owner' && role !== 'manager') return { ok: false, status: 403, error: 'not_allowed' };

  const image = typeof body.image_base64 === 'string' && body.image_base64.length > 0 ? body.image_base64 : null;
  const mediaType = typeof body.media_type === 'string' ? body.media_type : 'image/jpeg';
  if (image && (image.length > MAX_IMAGE_B64 || !IMAGE_TYPES.includes(mediaType))) return { ok: false, status: 413, error: 'image_not_accepted' };
  const text = typeof body.text === 'string' ? body.text : '';
  if (!image && !text.trim()) return { ok: false, status: 400, error: 'nothing_to_read' };
  return {
    ok: true,
    inbound: {
      propertyId,
      source: body.source === 'whatsapp' ? 'whatsapp' : image ? 'screenshot' : 'whatsapp',
      from: null,
      subject: null,
      text,
      image: image ? { data: image, mediaType } : null,
      rawRef: null,
    },
  };
}

interface MessagesResponse {
  stop_reason: string;
  content: Array<{ type: string; text?: string }>;
}

/** One Messages API call with structured output. Retries twice on overload / rate limit / 5xx. */
async function extract(system: string, user: string, image: Inbound['image']): Promise<unknown> {
  const content: unknown[] = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } });
  content.push({ type: 'text', text: user });
  const request = {
    model: Deno.env.get('IMPORT_MODEL') ?? 'claude-haiku-5-5',
    // Room for the model's reasoning plus a small JSON object; the answer itself is a few hundred tokens.
    max_tokens: 8000,
    system,
    messages: [{ role: 'user', content }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: EXTRACTION_SCHEMA } },
  };
  let lastError = 'llm_unavailable';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (res.status === 429 || res.status >= 500) {
      lastError = `llm_http_${res.status}`;
      continue;
    }
    if (!res.ok) throw new Error(`llm_http_${res.status}`);
    const message = (await res.json()) as MessagesResponse;
    // A refusal or a cut-off answer is not a booking; never try to salvage partial JSON.
    if (message.stop_reason !== 'end_turn') throw new Error(`llm_stop_${message.stop_reason}`);
    const text = message.content.find((b) => b.type === 'text')?.text;
    if (!text) throw new Error('llm_empty');
    return JSON.parse(text);
  }
  throw new Error(lastError);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const parsed = await parseRequest(req);
    if (!parsed.ok) return json({ stored: false, reason: parsed.error }, parsed.status);
    const inbound = parsed.inbound;
    const service = serviceRest();

    // Import is part of Cloud: on when the row grants it (computed by Postgres, 0017_cloud_payments.sql).
    const sub = await service.select<{ grants_cloud: boolean | null }>(`subscriptions?property_id=eq.${inbound.propertyId}&select=grants_cloud`);
    if (sub[0]?.grants_cloud !== true) return json({ stored: false, reason: 'subscription_lapsed' }, inbound.source === 'email' ? 200 : 402);

    // The same e-mail forwarded twice gives one draft.
    if (inbound.rawRef) {
      const seen = await service.select<{ id: string }>(`import_drafts?property_id=eq.${inbound.propertyId}&raw_ref=eq.${encodeURIComponent(inbound.rawRef)}&select=id`);
      if (seen.length > 0) return json({ stored: false, reason: 'duplicate', draft_id: seen[0].id });
    }

    // Passport and payment card numbers are removed BEFORE anything is sent to the LLM.
    // (A screenshot cannot be redacted; the prompt forbids returning such numbers and the
    // extraction schema has no field that could hold one.)
    const redacted = redactSensitive(inbound.text.slice(0, MAX_TEXT));
    const rooms = await service.select<{ name: string }>(`rooms?property_id=eq.${inbound.propertyId}&archived=eq.0&select=name`);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // Sri Lanka business date
    const prompt = buildExtractionPrompt({ subject: inbound.subject, from: inbound.from, text: redacted.text, today, roomNames: rooms.map((r) => r.name) });

    const raw = await extract(prompt.system, prompt.user, inbound.image);
    const result = normaliseExtraction(raw, { today, detectedChannel: detectChannel({ from: inbound.from, subject: inbound.subject, text: redacted.text }) });
    if (!result.ok) return json({ stored: false, reason: result.reason, errors: result.errors });

    const [draft] = await service.insert<{ id: string }>('import_drafts', {
      property_id: inbound.propertyId,
      source: inbound.source,
      raw_ref: inbound.rawRef,
      status: 'draft',
      extracted_json: { draft: result.draft, warnings: result.warnings, subject: inbound.subject, redacted: { cards: redacted.cards, passports: redacted.passports } },
    });
    return json({ stored: true, draft_id: draft.id, warnings: result.warnings });
  } catch (e) {
    // Log the kind of failure only; never the message content.
    console.error('inbound-email failed:', e instanceof Error ? e.message : 'unknown');
    return json({ stored: false, reason: 'failed' }, 502);
  }
});
