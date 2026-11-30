import { isKeyParam, scrubDeep, scrubText, scrubUrl } from "@/lib/analytics/scrub-url";

/**
 * Sentry gets the page's or the request's address with an error, and a
 * shared-trip, invite, join or day link's address works as a key
 * (lib/analytics/scrub-url.ts). Wherever an event or a transaction carries
 * one, the key is replaced: the request's address, query and referrer, the
 * message and each exception's text, breadcrumbs, tags, extra, contexts and a
 * transaction's spans. Stack frames are left as they are: their file names are
 * the build's own ("/shared/[token]/page.js"), and Sentry finds the source
 * maps by them.
 */

type Query = string | Array<[string, string]> | Record<string, string>;

interface SentryEventLike {
  message?: string;
  transaction?: string;
  request?: { url?: string; query_string?: Query; headers?: Record<string, string> };
  exception?: { values?: Array<{ value?: string }> };
  logentry?: unknown;
  breadcrumbs?: unknown;
  tags?: unknown;
  extra?: unknown;
  contexts?: unknown;
  spans?: unknown;
}

/** A request's query, in any of the forms Sentry keeps it: a key's parameter goes, and a key inside another address. */
function scrubQuery(query: Query): Query {
  if (typeof query === "string") return query ? scrubUrl(`?${query}`).replace(/^\?/, "") : query;
  if (Array.isArray(query)) {
    return query
      .filter((pair) => !isKeyParam(String(pair?.[0])))
      .map(([name, value]): [string, string] => [name, typeof value === "string" ? scrubText(value) : value]);
  }
  return Object.fromEntries(
    Object.entries(query)
      .filter(([name]) => !isKeyParam(name))
      .map(([name, value]) => [name, typeof value === "string" ? scrubText(value) : value]),
  );
}

/** The event with every link key replaced, for beforeSend and beforeSendTransaction. Mutates and returns it. */
export function scrubSentryEvent<T extends SentryEventLike>(event: T): T {
  const request = event.request;
  if (request) {
    if (typeof request.url === "string") request.url = scrubUrl(request.url);
    if (request.query_string) request.query_string = scrubQuery(request.query_string);
    scrubDeep(request.headers);
  }
  if (typeof event.message === "string") event.message = scrubText(event.message);
  if (typeof event.transaction === "string") event.transaction = scrubText(event.transaction);
  for (const exception of event.exception?.values ?? []) {
    if (typeof exception.value === "string") exception.value = scrubText(exception.value);
  }
  scrubDeep(event.logentry);
  scrubDeep(event.breadcrumbs);
  scrubDeep(event.tags);
  scrubDeep(event.extra);
  scrubDeep(event.contexts);
  scrubDeep(event.spans);
  return event;
}
