import { describe, expect, it } from 'vitest';

import { defineCustomField } from '../../src/contracts/custom-field.js';
import { ENGLISH_LANGUAGE } from '../../src/core/alt-editor-lite-language.js';
import { LocalUniquenessValidator } from '../../src/core/local-uniqueness-validator.js';

import type { FieldConfig } from '../../src/contracts/field-config.js';
import type { HostRecordEntry } from '../../src/host/editor-host.js';

interface Row {
  readonly id: string;
  readonly name: string;
  readonly rank: number;
  readonly tags: readonly string[];
}

interface Values {
  readonly name: string;
  readonly rank: number;
  readonly tags: readonly string[];
}

function collection(rows: readonly Row[]) {
  return {
    entries: (): Iterable<Readonly<HostRecordEntry<Row, string>>> =>
      rows.map((row) => ({ row, target: row.id })),
  };
}

describe('LocalUniquenessValidator', () => {
  it('stops reading records once every candidate has a duplicate', () => {
    const validator = new LocalUniquenessValidator(
      {
        *entries() {
          yield { row: { name: 'Alpha', rank: 1 }, target: 'first' };
          throw new Error('No further records need to be read.');
        },
      },
      [
        { name: 'name', label: 'Name', type: 'text', unique: true },
        { name: 'rank', label: 'Rank', type: 'number', unique: true },
      ],
      ENGLISH_LANGUAGE,
    );
    expect(validator.validate({ name: 'Alpha', rank: 2 }, undefined, 'name')).toEqual({
      name: ENGLISH_LANGUAGE.validation.unique,
    });
    expect(validator.validate({ name: 'Alpha', rank: 1 })).toEqual({
      name: ENGLISH_LANGUAGE.validation.unique,
      rank: ENGLISH_LANGUAGE.validation.unique,
    });
  });

  it('excludes stable targets when each read returns fresh row data', () => {
    const validator = new LocalUniquenessValidator(
      {
        entries: () => [
          { target: 'row-a', row: { name: 'Alpha' } },
          { target: 'row-b', row: { name: 'Beta' } },
        ],
      },
      [{ name: 'name', label: 'Name', type: 'text', unique: true }],
      ENGLISH_LANGUAGE,
    );
    expect(validator.validate({ name: 'Alpha' }, { target: 'row-a' })).toEqual({});
    expect(validator.validate({ name: 'Beta' }, { target: 'row-a' })).toHaveProperty(
      'name',
    );
  });
  it('uses custom field equality for structured values', () => {
    const tags = defineCustomField<readonly string[]>({
      createController: () => {
        throw new Error('A controller is not needed for value comparison.');
      },
      isEqual: (left, right) =>
        left.length === right.length &&
        left.every((value, index) => value === right[index]),
    });
    const validator = new LocalUniquenessValidator(
      collection([{ id: 'row-a', name: 'Alpha', rank: 1, tags: ['one', 'two'] }]),
      [
        tags.field<Values>({
          label: 'Tags',
          name: 'tags',
          unique: true,
        }),
      ],
      ENGLISH_LANGUAGE,
    );

    expect(validator.validate({ tags: ['one', 'two'] })).toEqual({
      tags: ENGLISH_LANGUAGE.validation.unique,
    });
    expect(validator.validate({ tags: ['two', 'one'] })).toEqual({});
  });

  it('retains identity equality for built-in field values', () => {
    const fields = [
      { label: 'Name', name: 'name', type: 'text', unique: true },
      { label: 'Rank', name: 'rank', type: 'number', unique: true },
    ] satisfies readonly FieldConfig<Values>[];
    const validator = new LocalUniquenessValidator(
      collection([{ id: 'row-a', name: 'Alpha', rank: 1, tags: [] }]),
      fields,
      ENGLISH_LANGUAGE,
    );

    expect(validator.validate({ name: 'Alpha', rank: 2 })).toEqual({
      name: ENGLISH_LANGUAGE.validation.unique,
    });
    expect(validator.validate({ name: 'Beta', rank: 1 })).toEqual({
      rank: ENGLISH_LANGUAGE.validation.unique,
    });
  });
});
