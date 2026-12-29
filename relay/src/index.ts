/**
 * The relay on Cloudflare: one address, one kind of request, and an object per place that keeps its data in the EU.
 * The place is in the body, not in the address, so no log of addresses can hold it.
 */
import { DurableObject } from 'cloudflare:workers';
import { Answer, answer, Ask, expires, Full, LIMITS, readAsk, Sql } from './place';

type Env = {
  PLACES: DurableObjectNamespace<Place>;
  VISITS: RateLimit;
  NEW: RateLimit;
  /** "none" only on the computer of a developer: there a jurisdiction may not exist. */
  REGION?: string;
};

export class Place extends DurableObject<Env> {
  private sql: Sql = (query, ...args) => this.ctx.storage.sql.exec(query, ...args).toArray();

  async ask(ask: Ask): Promise<Answer['reply']> {
    let done: Answer;
    try { done = this.ctx.storage.transactionSync(() => answer(this.sql, Date.now(), ask)); } catch (e) {
      if (e instanceof Full) return { error: 'full' };
      throw e;
    }
    if (done.empty) await this.clear();
    else if (ask.do === 'create' && !done.reply.error) await this.ctx.storage.setAlarm(Date.now() + LIMITS.unused);
    return done.reply;
  }

  /** Comes a year after the place was made, and again until it was not used for a whole year. An account that moved away keeps its last word. */
  async alarm() {
    const until = expires(this.sql);
    if (until === Infinity) return;
    if (until !== null && until > Date.now()) await this.ctx.storage.setAlarm(until);
    else await this.clear();
  }

  private async clear() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

/** The text of a request, or null when it is too long. The length that the sender claims is not trusted. */
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const text = new TextDecoder();
  let all = '';
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return all + text.decode();
    size += value.length;
    if (size > LIMITS.body) { await reader.cancel(); return null; }
    all += text.decode(value, { stream: true });
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1') return reply({ error: 'unknown' }, 404);
    // Only counted for a minute, never saved.
    const from = request.headers.get('CF-Connecting-IP') ?? '';
    if (!(await env.VISITS.limit({ key: from })).success) return reply({ error: 'busy' }, 429);
    const text = await readBody(request);
    if (text === null) return reply({ error: 'toobig' }, 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { return reply({ error: 'bad' }, 400); }
    const read = await readAsk(body);
    if (!read) return reply({ error: 'bad' }, 400);
    if (read.ask.do === 'create' && !(await env.NEW.limit({ key: from })).success) return reply({ error: 'busy' }, 429);
    try {
      const places = env.REGION === 'none' ? env.PLACES : env.PLACES.jurisdiction('eu');
      return reply(await places.get(places.idFromName(read.place)).ask(read.ask));
    } catch {
      return reply({ error: 'busy' }, 503); // nothing about the request is written down
    }
  },
} satisfies ExportedHandler<Env>;
