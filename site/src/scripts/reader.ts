/** A static file read when it is first asked for, and once for everyone who asks. */
export interface Reader<T> {
  read(snapshotDate: string): Promise<T>;
  /** Whether someone has already asked: the next reading is that one. */
  held(): boolean;
  /** What was read is not usable: the next reading asks for the file again. */
  forget(): void;
  /** Called when a reading is forgotten: nothing that came from it may stay in use. */
  onForget(listener: () => void): void;
}

/** `check` throws on anything but a whole file of the day of the page. What is derived from the file belongs in what it returns. */
export function reader<T>(path: string, check: (raw: unknown, snapshotDate: string) => T): Reader<T> {
  let current: Promise<T> | null = null;
  const listeners: (() => void)[] = [];
  return {
    held: () => current !== null,
    onForget: (listener) => void listeners.push(listener),
    forget() {
      current = null;
      for (const listener of listeners) listener();
    },
    read(snapshotDate) {
      if (current) return current;
      // Revalidated, or a retry could be answered with the same outdated copy.
      const own: Promise<T> = fetch(path, { cache: "no-cache" })
        .then((response) => {
          if (!response.ok) throw new Error(`${path}: ${response.status}`);
          return response.json();
        })
        .then((raw) => check(raw, snapshotDate))
        .then(
          (file) => {
            if (own === current) return file;
            // Forgotten on the way: the newer reading answers, if there is one.
            return current ?? Promise.reject(new Error(`${path}: leitura abandonada`));
          },
          (error) => {
            if (own !== current && current) return current;
            current = null;
            throw error;
          },
        );
      return (current = own);
    },
  };
}
