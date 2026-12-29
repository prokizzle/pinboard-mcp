/** Deterministic randomBytes: each call returns the next counter value repeated. */
export function counterBytes(): (n: number) => Buffer {
  let counter = 0;
  return (n: number) => {
    counter += 1;
    return Buffer.alloc(n, counter % 256);
  };
}
