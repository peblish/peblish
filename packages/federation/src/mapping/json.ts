import { withoutNul } from '@peblish/core/storable';
import { type, type Type } from 'arktype';

/** A JSON value as it goes on the wire. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** A wire object the mapping cannot read: wrong shape, unsupported type or a missing reference. */
export class MappingError extends Error {
  override name = 'MappingError';
}

/** Validates `value` against `schema`, throwing MappingError with ArkType's summary (which names the field). */
export function parse<T>(schema: Type<T>, value: unknown, what: string): Type<T>['infer'] {
  const out = schema(value);
  if (out instanceof type.errors) throw new MappingError(`${what}: ${out.summary}`);
  return out;
}

/** Drops undefined members so the output is plain JSON and absent stays absent. */
export function compact(fields: Record<string, Json | undefined>): JsonObject {
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) out[key] = value;
  return out;
}

/**
 * `value` with every NUL left out of its strings and every key holding one dropped, for a peer's
 * document stored as JSON (jsonb refuses one). Such a key is dropped, not cleaned, so it never
 * becomes another key of the same object and replaces its value.
 */
export function jsonWithoutNul(value: Json): Json;
export function jsonWithoutNul(value: unknown): unknown;
export function jsonWithoutNul(value: unknown): unknown {
  if (typeof value === 'string') return withoutNul(value);
  if (Array.isArray(value)) return value.map((member: unknown) => jsonWithoutNul(member));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.includes('\u0000'))
      .map(([key, member]) => [key, jsonWithoutNul(member)]),
  );
}

/** A peer's optional text without its NULs, or null when absent: what the database stores as it came. */
export const textWithoutNul = (text: string | null | undefined): string | null => (typeof text === 'string' ? withoutNul(text) : null);
