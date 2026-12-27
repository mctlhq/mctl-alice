import type { Provider } from "./types.ts";

/**
 * The skill names one or two recipients in a reply of at most 1,024
 * characters. With these limits they always fit, so a recipient cannot be cut
 * off and still count as named.
 */
export const NAME_LIMIT = 40;
export const RECIPIENT_LIMIT = 200;

const LOOK_ALIKES = new Map(Object.entries({ a: "а", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у" }));

const inRussian = (words: string) =>
  words.replace(/(?<![^ ])[а-яёacehkmoptxy]+(?![^ ])/g, (word) => word.replace(/[a-z]/g, (letter) => LOOK_ALIKES.get(letter)!));

/**
 * As Dialogs sends a command: lower case, words only, one space between them.
 * Typed text may look the same and be written otherwise, so stress marks and
 * invisible characters go, and in a Russian phrase a word of nothing but
 * look-alikes, «He» with Latin letters, is taken for the Russian one. Not «b»:
 * it looks like «в» as a capital only, and «модель b» means «б».
 */
export function normalise(text: string): string {
  const words = text.normalize("NFC").replace(/[\u0300\u0301\u00ad\u200b-\u200d\u2060\ufeff]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return /[а-яё]/.test(words) ? inRussian(words) : words;
}

/**
 * What is said to choose a model, without the word «модель» itself. A name of
 * look-alikes, «Echo», is the same on its own as in «модель Echo».
 */
const spoken = (text: string) => inRussian(normalise(text)).replace(/^модель | модель$/g, "");

/** An ordered list of providers. Adding a model means adding an entry here. */
export class ProviderRegistry {
  readonly list: readonly Provider[];
  /** By alias and by full name, which is what the buttons say. */
  private readonly bySpoken = new Map<string, Provider>();

  constructor(providers: Provider[]) {
    if (!providers.length) throw new Error("at least one provider is required");
    for (const p of providers) {
      const fits = (value: string, limit: number) => value.trim() !== "" && value.length <= limit;
      if (!fits(p.name, NAME_LIMIT) || !fits(p.nameTo, NAME_LIMIT)) throw new Error(`provider ${p.id}: names must have 1 to ${NAME_LIMIT} characters`);
      if (!fits(p.recipient, RECIPIENT_LIMIT)) throw new Error(`provider ${p.id}: recipient must have 1 to ${RECIPIENT_LIMIT} characters`);
    }
    if (new Set(providers.map((p) => p.id)).size !== providers.length) throw new Error("a provider id is registered twice");
    for (const p of providers) {
      for (const name of [p.name, ...p.aliases].map(spoken)) {
        // One model said like another would be chosen instead of it.
        if (!name || (this.bySpoken.get(name) ?? p) !== p) throw new Error(`provider ${p.id}: a name or alias is empty or belongs to another provider`);
        this.bySpoken.set(name, p);
      }
    }
    this.list = [...providers];
  }

  get(id: string): Provider {
    const found = this.list.find((p) => p.id === id);
    if (!found) throw new Error("unknown provider");
    return found;
  }

  /** The model a phrase names, whether by its name or an alias. */
  named(phrase: string): Provider | undefined {
    return this.bySpoken.get(spoken(phrase));
  }

  /** The next provider after `id`, in order and wrapping round, that is not in `exclude`. */
  next(id: string, exclude: ReadonlySet<string>): Provider | undefined {
    const at = this.list.findIndex((p) => p.id === id);
    return [...this.list.slice(at + 1), ...this.list.slice(0, at)].find((p) => !exclude.has(p.id));
  }
}
