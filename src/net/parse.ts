// 届いた値の検査。形が違えば例外
export type Parser<T> = (value: unknown) => T;
type Fields<T> = { [K in keyof T]: Parser<T[K]> };

function check(valid: boolean): asserts valid {
  if (!valid) throw new TypeError('unexpected data');
}

export const number: Parser<number> = (value) => {
  check(typeof value === 'number' && Number.isFinite(value));
  return value;
};

export const integer: Parser<number> = (value) => {
  check(Number.isSafeInteger(value));
  return value as number;
};

export const between =
  (min: number, max: number): Parser<number> =>
  (value) => {
    check(integer(value) >= min && integer(value) <= max);
    return value as number;
  };

// 範囲外の数値は範囲内に補正
export const within =
  (limit: number): Parser<number> =>
  (value) =>
    Math.min(limit, Math.max(-limit, number(value)));

export const boolean: Parser<boolean> = (value) => {
  check(typeof value === 'boolean');
  return value;
};

export const matching =
  (pattern: RegExp): Parser<string> =>
  (value) => {
    check(typeof value === 'string' && pattern.test(value));
    return value;
  };

export const oneOf =
  <T>(...choices: readonly T[]): Parser<T> =>
  (value) => {
    check(choices.includes(value as T));
    return value as T;
  };

export const nullable =
  <T>(parse: Parser<T>): Parser<T | null> =>
  (value) =>
    value === null ? null : parse(value);

export const list =
  <T>(parse: Parser<T>): Parser<T[]> =>
  (value) => {
    check(Array.isArray(value));
    return value.map(parse);
  };

export const pair =
  <T>(parse: Parser<T>): Parser<[T, T]> =>
  (value) => {
    check(Array.isArray(value) && value.length === 2);
    return [parse(value[0]), parse(value[1])];
  };

// 決めた項目だけの取り出し
export const object =
  <T extends object>(fields: Fields<T>): Parser<T> =>
  (value) => {
    check(typeof value === 'object' && value !== null);
    const source = value as Record<string, unknown>;
    const entries = Object.entries<Parser<unknown>>(fields as Record<string, Parser<unknown>>);
    return Object.fromEntries(entries.map(([key, parse]) => [key, parse(source[key])])) as T;
  };

// 項目keyの値で形が決まるもの
export const tagged =
  <T extends Record<K, string>, K extends string>(
    key: K,
    kinds: { [N in T[K]]: Parser<Omit<Extract<T, Record<K, N>>, K>> },
  ): Parser<T> =>
  (value) => {
    check(typeof value === 'object' && value !== null);
    const name = (value as Record<string, unknown>)[key];
    check(typeof name === 'string' && Object.hasOwn(kinds, name));
    return { [key]: name, ...kinds[name as T[K]](value) } as unknown as T;
  };
