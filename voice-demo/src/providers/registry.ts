import type { Provider } from "./types.ts";

/**
 * The skill names one or two recipients in a reply of at most 1,024
 * characters. With these limits they always fit, so a recipient cannot be cut
 * off and still count as named.
 */
export const NAME_LIMIT = 40;
export const RECIPIENT_LIMIT = 200;

/** An ordered list of providers. Adding a model means adding an entry here. */
export class ProviderRegistry {
  readonly list: readonly Provider[];

  constructor(providers: Provider[]) {
    if (!providers.length) throw new Error("at least one provider is required");
    for (const p of providers) {
      const fits = (value: string, limit: number) => value.trim() !== "" && value.length <= limit;
      if (!fits(p.name, NAME_LIMIT) || !fits(p.nameTo, NAME_LIMIT)) throw new Error(`provider ${p.id}: names must have 1 to ${NAME_LIMIT} characters`);
      if (!fits(p.recipient, RECIPIENT_LIMIT)) throw new Error(`provider ${p.id}: recipient must have 1 to ${RECIPIENT_LIMIT} characters`);
    }
    const seen = new Set<string>();
    for (const key of providers.flatMap((p) => [`id:${p.id}`, ...p.aliases.map((a) => `alias:${a}`)])) {
      if (seen.has(key)) throw new Error(`provider ${key} is registered twice`);
      seen.add(key);
    }
    this.list = [...providers];
  }

  get(id: string): Provider {
    const found = this.list.find((p) => p.id === id);
    if (!found) throw new Error("unknown provider");
    return found;
  }

  byAlias(alias: string): Provider | undefined {
    return this.list.find((p) => p.aliases.includes(alias));
  }

  /** The next provider after `id`, in order and wrapping round, that is not in `exclude`. */
  next(id: string, exclude: ReadonlySet<string>): Provider | undefined {
    const at = this.list.findIndex((p) => p.id === id);
    return [...this.list.slice(at + 1), ...this.list.slice(0, at)].find((p) => !exclude.has(p.id));
  }
}
