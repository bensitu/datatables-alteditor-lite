import { lookupPathValue } from '../object-path/get-path-value.js';

import type { DependencyFieldBinding } from './dependency-field-patches.js';

/**
 * Populates configured fields from own-property-only nested values.
 *
 * @param fields - Ordered field configurations and controllers.
 * @param values - Partial form values.
 * @param source - Distinguishes stored records from explicit form assignments.
 */
export function populateFormValues<TFormValues extends object>(
  fields: Iterable<Pick<DependencyFieldBinding<TFormValues>, 'config' | 'controller'>>,
  values: Readonly<object>,
  source: 'form' | 'row',
): void {
  for (const { config, controller } of fields) {
    if (source === 'row' && config.type === 'file') {
      controller.setValue(config.multiple === true ? [] : null);
      continue;
    }
    const pathLookup = lookupPathValue(values, controller.name);
    if (pathLookup.found) {
      controller.setValue(pathLookup.value);
    }
  }
}
