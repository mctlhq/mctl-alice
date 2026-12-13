/** JSON helpers shared by the Dialogs config and status readers. */

/**
 * Whether a JSON text repeats a key inside one object. JSON.parse keeps the
 * last copy silently, so {"argocd":null,"argocd":{...}} would read as the
 * second one; the mctl API never writes such a text.
 */
export function hasDuplicateKeys(text: string): boolean {
  const stack: Array<Set<string> | null> = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") { stack.push(new Set()); expectKey = true; }
    else if (c === "[") { stack.push(null); expectKey = false; }
    else if (c === "}" || c === "]") { stack.pop(); expectKey = false; }
    else if (c === ",") { expectKey = stack[stack.length - 1] instanceof Set; }
    else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      if (expectKey) {
        const keys = stack[stack.length - 1];
        let key: string;
        try { key = JSON.parse(text.slice(i, j + 1)); } catch { return true; }
        if (keys && keys.has(key)) return true;
        keys?.add(key);
        expectKey = false;
      }
      i = j;
    }
  }
  return false;
}
