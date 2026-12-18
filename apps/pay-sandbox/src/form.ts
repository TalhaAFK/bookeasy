/**
 * Decodes Stripe-style form bodies and query strings, where nesting is written with brackets:
 * `line_items[0][price]=price_1&metadata[businessId]=b1` becomes
 * `{ line_items: [{ price: 'price_1' }], metadata: { businessId: 'b1' } }`.
 */
export type FormValue = string | FormObject | FormValue[];
export interface FormObject {
  [key: string]: FormValue;
}

export function decodeForm(body: string): FormObject {
  const root: FormObject = {};
  for (const [rawKey, value] of new URLSearchParams(body)) {
    const match = /^([^[\]]+)((?:\[[^[\]]*\])*)$/.exec(rawKey);
    if (!match) continue;
    const path = [match[1]!, ...[...match[2]!.matchAll(/\[([^[\]]*)\]/g)].map((m) => m[1]!)];
    set(root, path, value);
  }
  return toArrays(root) as FormObject;
}

function set(target: FormObject, path: string[], value: string): void {
  let node = target;
  path.forEach((key, i) => {
    // "expand[]=a&expand[]=b": an empty index appends.
    const name = key === '' ? String(Object.keys(node).length) : key;
    if (i === path.length - 1) {
      node[name] = value;
      return;
    }
    const next = node[name];
    if (typeof next !== 'object' || Array.isArray(next)) node[name] = {};
    node = node[name] as FormObject;
  });
}

/** Objects whose keys are 0..n-1 become arrays. */
function toArrays(value: FormValue): FormValue {
  if (typeof value === 'string' || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  const converted = Object.fromEntries(keys.map((k) => [k, toArrays(value[k]!)]));
  const isList = keys.length > 0 && keys.every((k, i) => k === String(i));
  return isList ? keys.map((k) => converted[k]!) : converted;
}

export function str(value: FormValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function obj(value: FormValue | undefined): FormObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function list(value: FormValue | undefined): FormValue[] {
  return Array.isArray(value) ? value : [];
}

/** Stripe metadata: a flat map of strings. */
export function metadata(value: FormValue | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(obj(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}
