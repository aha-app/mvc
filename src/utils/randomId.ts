const RANDOM_BITS = BigInt(22);
const RANDOM_MASK = (1 << 22) - 1;

/**
 * A new Aha! record id. Ids can be allocated by any system, so a client
 * allocates the id of a record it creates and shows (and links) the record
 * before APIv3 responds.
 *
 * The format is the server's (RandomId): the time in 1/1024ths of a second
 * since the Unix epoch, shifted left 22 bits, OR'd with 22 random bits. Ids
 * sort by creation time. APIv3 accepts ids allocated within the last day.
 */
export function randomId(now: number = Date.now()): string {
  const ticks = BigInt(Math.floor((now / 1000) * 1024));
  const [random] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return ((ticks << RANDOM_BITS) | BigInt(random & RANDOM_MASK)).toString();
}
