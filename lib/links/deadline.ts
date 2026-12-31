export class DeadlineError extends Error {
  override name = "DeadlineError";
}

/** Stops waiting after `ms`. The work itself isn't cancelled: it may still finish later. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
