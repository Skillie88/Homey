import { type Ctx, type Db, listIcalFeeds, stableId } from '@homey/core';

/**
 * "Finish setting up": what the owner said yes to in the set-up and has not done yet, shown as one
 * card on the Today screen. Kept on this device only (a local key, not synced).
 *   calendar:<platform>  connect that platform's calendar   done once a calendar of it is linked
 *   website              make the website (older set-ups asked; it needs Cloud)   done once it has been published
 */
export interface SetupTodo {
  items: string[];
  /** Opened once, right after the set-up (the owner tapped "Connect … calendar" there). */
  open: string | null;
}

const KEY = 'setup_todo';
/** Set by the My website screen once the website is online. */
export const SITE_PUBLISHED = 'site_published';

export function saveSetupTodo(db: Db, todo: SetupTodo): void {
  db.setMeta(KEY, todo.items.length > 0 ? JSON.stringify(todo) : null);
}

function read(db: Db): SetupTodo | null {
  try {
    const v = JSON.parse(db.getMeta(KEY) ?? 'null') as SetupTodo | null;
    return v && Array.isArray(v.items) ? { items: v.items.filter((i) => typeof i === 'string'), open: typeof v.open === 'string' ? v.open : null } : null;
  } catch {
    return null;
  }
}

export function isDone(ctx: Ctx, item: string): boolean {
  if (item === 'website') return ctx.db.getMeta(SITE_PUBLISHED) === '1';
  if (item.startsWith('calendar:')) {
    const channel = stableId(ctx.propertyId, 'channel', item.slice('calendar:'.length));
    return listIcalFeeds(ctx).some((f) => f.channel_id === channel);
  }
  return true;
}

/** The items still to do, in the order they were chosen. */
export function openTodos(ctx: Ctx): string[] {
  return (read(ctx.db)?.items ?? []).filter((i) => !isDone(ctx, i));
}

/** The item to open right after the set-up, once; null afterwards. */
export function takeOpenNow(db: Db): string | null {
  const todo = read(db);
  if (!todo?.open) return null;
  db.tx(() => saveSetupTodo(db, { ...todo, open: null }));
  return todo.open;
}

/** "Hide": the card does not come back. */
export function dismissSetupTodo(db: Db): void {
  db.tx(() => db.setMeta(KEY, null));
}

export function markWebsitePublished(db: Db): void {
  if (db.getMeta(SITE_PUBLISHED) !== '1') db.tx(() => db.setMeta(SITE_PUBLISHED, '1'));
}

/** Where an item is done. */
export function todoHref(item: string): string {
  return item === 'website' ? '/website' : `/ical?channel=${encodeURIComponent(item.slice('calendar:'.length))}`;
}
