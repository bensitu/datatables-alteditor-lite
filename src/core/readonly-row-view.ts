import { EditorTargetUnavailableError } from './alt-editor-lite-error.js';
import { hasOwn } from './has-own.js';

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function matchesSnapshot(
  original: unknown,
  current: unknown,
  seen?: WeakMap<object, object>,
): boolean {
  if (Object.is(original, current)) return true;
  if (typeof current !== 'object' || current === null) return false;
  // The root row is copied even when the Host supplies a class instance.
  const isArray = Array.isArray(original);
  if (isArray) {
    if (!Array.isArray(current) || current.length !== original.length) return false;
  } else if (
    !isPlainRecord(original) ||
    (seen === undefined ? Array.isArray(current) : !isPlainRecord(current))
  ) {
    return false;
  }

  seen ??= new WeakMap();
  if (seen.has(original)) return seen.get(original) === current;
  seen.set(original, current);
  // Array length is the only non-enumerable key on a snapshot container.
  let remaining = Reflect.ownKeys(original).length - (isArray ? 1 : 0);
  for (const key of Reflect.ownKeys(current)) {
    if (!Object.prototype.propertyIsEnumerable.call(current, key)) continue;
    if (
      !hasOwn(original, key) ||
      !matchesSnapshot(Reflect.get(original, key), Reflect.get(current, key), seen)
    ) {
      return false;
    }
    remaining -= 1;
  }
  return remaining === 0;
}

/** Prevents local writes from replacing newer records with the same identities. */
export function assertCurrentSnapshots(
  originals: readonly object[],
  current: readonly object[],
  message: string,
): void {
  if (
    originals.length !== current.length ||
    originals.some((original, index) => !matchesSnapshot(original, current[index]))
  ) {
    throw new EditorTargetUnavailableError(message);
  }
}

function cloneRowContainer(
  value: unknown,
  clones: WeakMap<object, unknown>,
  freeze: boolean,
  cloneRecord = false,
): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const existingClone = clones.get(value);
  if (existingClone !== undefined) {
    return existingClone;
  }
  const isArray = Array.isArray(value);
  if (!isArray && !cloneRecord && !isPlainRecord(value)) {
    return value;
  }

  const clonePrototype = (
    cloneRecord ? Object.prototype : Object.getPrototypeOf(value)
  ) as object | null;
  const clone = isArray
    ? new Array<unknown>(value.length)
    : (Object.create(clonePrototype) as Record<PropertyKey, unknown>);
  clones.set(value, clone);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor?.enumerable !== true) {
      continue;
    }
    Object.defineProperty(clone, key, {
      configurable: true,
      enumerable: true,
      value: cloneRowContainer(Reflect.get(value, key), clones, freeze),
      writable: true,
    });
  }
  return freeze ? Object.freeze(clone) : clone;
}

/** Creates a recursively detached plain-data view for public operation contexts. */
export function createReadonlyRowView<TRow extends object>(
  row: Readonly<TRow>,
): Readonly<TRow> {
  return cloneRowContainer(row, new WeakMap(), true, true) as Readonly<TRow>;
}

/** Copies plain row data for restoration without freezing application records. */
export function createMutableRowCopy<TRow extends object>(row: Readonly<TRow>): TRow {
  return cloneRowContainer(row, new WeakMap(), false, true) as TRow;
}
