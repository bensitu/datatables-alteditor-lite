# Fields

Every field supports the optional `inlineEdit` eligibility flag. It defaults to
`false`. Text, email, number, date, time, datetime-local, checkbox, select,
textarea, and SearchSelect fields can participate when the editor uses
`editing.inline.enabled: true` and the field is editable, enabled, visible,
writable, and mapped to a column. Password, radio, file, and hidden fields remain
Dialog-only. See [Editing](editing.md).

Every field has a safe dot-separated `name`. Segments that can mutate object
prototypes are rejected. Paths contain at most five property segments. Numeric
and bracketed array indices are not supported. Configure sibling paths such as
`profile.name` and `profile.email` together. A field path cannot also be an
ancestor of another configured field. The default local Edit merge
recreates an edited nested branch as plain objects; applications that require a
class instance in that branch should return the reconstructed row from an Update
callback. Visible fields require a non-empty label.

The root row snapshot contains the record's own enumerable data. Class prototype
methods and object identity are not preserved by snapshots or rollback. Use a
stable record ID for external references. For DataTables columns displaying
user-entered strings, configure `DataTable.render.text()` as the column renderer.

Map incompatible service keys at the application boundary and keep editor field
paths simple:

```ts
interface ApiUser {
  readonly id: string;
  readonly 'display name': string;
}

interface UserRow {
  readonly id: string;
  readonly profile: { readonly name: string };
}

const toEditorRow = (record: ApiUser): UserRow => ({
  id: record.id,
  profile: { name: record['display name'] },
});
```

Use the same mapping after Create, Edit, or Refresh returns service data. This
keeps transport naming separate from form paths without weakening path safety.

Supported field types are:

| Type                                                                      | Collected value                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `text`, `email`, `password`, `date`, `time`, `datetime-local`, `textarea` | `string`                                                                        |
| `number`                                                                  | `number \| undefined`, or `number \| null` with `emptyValue: null`              |
| `checkbox`                                                                | `boolean`                                                                       |
| `radio`, `select`                                                         | exact configured `string \| number`, or `undefined`                             |
| `search-select`                                                           | exact configured `string \| number`, manual string when enabled, or `undefined` |
| `file`                                                                    | `File \| null`, data URL or `null`, or the configured multiple-value array      |
| `hidden`                                                                  | `string`                                                                        |
| `custom`                                                                  | The value type declared by its `defineCustomField<TValue>()` definition         |

Disabled fields are omitted from collection. Fields configured with `readOnly:
true` remain collectible.

Number reads return the configured empty value when the native control does not
contain a supported finite number. Reading a field is not validation: call its
`validate()` method to distinguish an invalid input from an accepted empty value,
and use native `required`, `min`, `max`, and `step` constraints as appropriate.
Browsers may discard unsupported numeric text before the editor reads it.
Validate input before saving values received by `onChange`.
Integer inputs outside JavaScript's safe integer range fail validation. Use a
text field for large identifiers or values that require arbitrary precision.

With `trim: true`, text, email, and password fields validate and collect normalized
text without replacing the visible value or moving its selection. Textarea reads
also trim the collected value when configured.
Trimmed inputs follow native constraint validation eligibility, including the
disabled fieldset rules and their first-legend exception.

`editable: false` omits the field from Create and Edit forms. Consumer labels,
descriptions, options, and error messages are rendered as text, never as HTML.
Readonly controls remain focusable for accessibility and prevent normal user
interaction; this is a presentation constraint, not an authorization boundary.
Validate and authorize submitted values in the persistence layer.
Configured defaults are checked when the editor is constructed so values that
cannot be represented by their field type fail before a dialog opens.

Set `validateOn: 'blur'` to request Dialog field validation when focus leaves that
field's owned focus boundary. The default is `'submit'`. Blur validation provides
early feedback only: submission cancels any in-progress blur request and reruns
the complete validation sequence before hooks, events, persistence, or Host
application. A newer value, another validation request, closing, or destruction
invalidates stale asynchronous results. Backend validation remains authoritative
for business, concurrency, and security rules.

For data URL file fields, a new read cancels the preceding read. A cancelled field
validation returns an unsuccessful result without displaying an invalid-value
message. Callers reading values directly should handle `AbortError` when another
read supersedes their request.

Batch dialogs validate only fields with an explicit common override on blur.
Unchanged or mixed fields are not submitted and do not trigger this validation.
Single-cell Inline editing continues to use its existing submission actions.

Edit source values are also checked against the configured field type. A mismatch
such as `null` for a text field rejects that open request, publishes
`alteditor-lite:error`, and returns the editor to `ready`; values are not silently
coerced. Normalize nullable domain values before supplying them to DataTables when
the corresponding form field uses a non-nullable value type.

The `attributes` option accepts only attributes applicable to the configured
control. For example, `min`, `max`, and `step` are accepted for number and temporal
inputs, while a radio field rejects unrelated attributes such as `placeholder`.
Event handlers, styles, and arbitrary data attributes are not applied.

Text and email fields accept `attributes.list` to reference a native datalist:

```html
<datalist id="cities">
  <option value="Tokyo"></option>
  <option value="Osaka"></option>
</datalist>
```

```ts
{ label: 'City', name: 'city', type: 'text', attributes: { list: 'cities' } }
```

The application owns the datalist and its options; the editor only sets the
reference. Password, textarea, and SearchSelect fields do not accept `list`.
Use SearchSelect for managed searchable local or remote choices.

## Change callbacks

Text-like and number controls notify `onChange` for each native input event.
Before a dialog callback runs, the editor collects all enabled field values so
the callback context contains the current complete value shape. Inline callbacks
receive the complete declared values from the canonical row with the current
candidate overlaid. Keep per-input work small, use the supplied `AbortSignal`,
and debounce or cache application-owned network work when appropriate. A newer
change aborts the preceding callback for the same field and prevents stale
results from replacing current state.

Callback context values are detached, recursively frozen snapshots of plain
objects and arrays. Creating a snapshot does not freeze the application's default
values or values returned by a custom control. Native objects and class instances
retain their identity and must be treated as read-only.

Submission waits for current change callbacks. Do not start or await a submission
or full-form validation from inside `onChange`, because it would wait for that
same callback. Use `editor.getField(path)?.validate()` for individual field checks,
and trigger submission from a separate user action after the callback finishes.
Unexpected callback failures use `language.errors.generic`; structured
`AltEditorLiteError` messages and field errors retain their explicit text.

In multi-record Dialog Edit, one logical user change invokes `onChange` once,
regardless of the number of selected records. Its context contains known common
values and explicit overrides; preserved differing values are omitted. Merely
opening the input for a differing field does not invoke the callback.

## Field controllers and runtime state

`editor.getField(path)` returns a `FieldController<TValue>` while a Dialog form is
open. `getValue()` always returns `Promise<TValue>`. The controller also provides
`setValue`, `setVisible`, `setDisabled`, `setReadOnly`, `setRequired`, `focus`,
`validate`, `clearError`, `showError`, and `destroy`.

Programmatic `setValue()` uses the same representation rules as defaults.
Invalid types, unavailable choice values, and unsupported file values throw
`EditorConfigurationError`. Edit follows these rules except for
[stored attachments](#files). Runtime setters change only the active rendered
form and leave the original field configuration intact.
Number assignments must be finite; `NaN` and either infinity are rejected without
clearing the current valid input.

Runtime changes that alter whether a field participates in submission can affect
Dialog dirty state even when its stored value is unchanged. Restoring the
original participation and values restores the clean state.

Select, Radio, and SearchSelect expose `ChoiceFieldController<TValue>`. Narrow a
field controller before updating options:

```ts
const office = editor.getField('officeId');
if (office !== null && isChoiceFieldController(office)) {
  office.setOptions([
    { label: 'Tokyo', value: 10 },
    { label: 'New York', value: 30 },
  ]);
  const options = office.getOptions();
}
```

Dynamic Select and Radio options retain an available current value and otherwise
clear it. SearchSelect updates its local options or remote seed/cache with the
same exact value identity. Changing options does not replace a remote source.
See [Dynamic forms](forms.md) for declarative option and state changes.

## Custom fields

`defineCustomField<TValue, TOptions>()` creates a typed, consumer-owned control
definition. The returned `field<TFormValues>()` builder checks the field path,
default value, options, change callback, and validation callback against the
declared value type.

```ts
import { defineCustomField } from 'datatables-alteditor-lite';

interface UserValues {
  readonly tags: readonly string[];
}

const tags = defineCustomField<readonly string[], { readonly maximum: number }>({
  capabilities: { batch: true, inline: true },
  createController(options, context) {
    const control = document.createElement('input');
    let isRequired = false;
    const readTags = () =>
      control.value
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    const handleInput = () => context.onUserChange();
    control.addEventListener('input', handleInput);

    return {
      control,
      destroy: () => control.removeEventListener('input', handleInput),
      focus: () => control.focus(),
      getValue: readTags,
      setDisabled: (disabled) => {
        control.disabled = disabled;
      },
      setReadOnly: (readOnly) => {
        control.readOnly = readOnly;
      },
      setRequired: (required) => {
        isRequired = required;
        control.required = required;
      },
      setValue: (value) => {
        control.value = value.join(', ');
      },
      validate: (signal) => {
        signal.throwIfAborted();
        const value = readTags();
        if (isRequired && value.length === 0) {
          return { message: context.language.validation.required, valid: false };
        }
        return value.length <= options.maximum
          ? { valid: true }
          : { message: `Choose at most ${options.maximum} tags.`, valid: false };
      },
    };
  },
  isEqual: (left, right) =>
    left.length === right.length && left.every((value, index) => value === right[index]),
});

const fields = [
  tags.field<UserValues>({
    batchEditable: true,
    inlineEdit: true,
    label: 'Tags',
    name: 'tags',
    options: { maximum: 5 },
    required: true,
  }),
];
```

The editor owns the surrounding label, description, error region, layout,
visibility, and the `aria-labelledby`, `aria-describedby`, and `aria-invalid`
relations. The definition owns the control subtree and must implement value
access, state setters, focus, and idempotent cleanup. For a composite widget,
return its focusable control as `ariaTarget`; it must be the widget root or a
descendant. The widget root remains the mounted `control`.
Configure widget-specific attributes when creating the control; the general
field `attributes` property is intentionally unavailable for custom fields.
If adapter cleanup throws, the editor still releases its remaining dialog
resources and ownership before returning the failure.

A composite widget that renders a popup or another focusable surface outside its
`control` subtree can implement `containsFocusTarget(target)`. Return `true` for
every node that remains logically inside the widget. This prevents
`validateOn: 'blur'` from running while focus moves between the mounted control
and a consumer-owned portal. The callback is used only for focus-boundary
detection and does not transfer DOM ownership to the editor.

`CustomFieldControllerContext` supplies the resolved language, the owning
`presentation` (`dialog`, `batch`, or `inline`), a lifecycle `AbortSignal`, and
`onUserChange()`. The frozen, readonly context also supplies `operation`: Create
Dialog uses `create`, Edit Dialog uses `edit`, multi-record Edit uses `batchEdit`,
and Inline Edit uses `edit`. This value stays constant for the controller lifetime.
The context does not expose current or original rows. Use field options,
dependencies, hooks, or application composition for initialization that needs
broader application state.

Call `onUserChange()` for logical user changes so dependencies
and configured change callbacks receive current values.

The adapter state setters own the widget's actual disabled, read-only, and
required properties or ARIA states. `setRequired(true)` communicates state; it
does not define what an empty custom value means. When a custom field is
required, its adapter must implement `validate(signal)` and reject the
widget-specific empty representation. The operation signal is supplied to cancel
asynchronous widget validation. Adapter validation runs before the field's
configured `validate` callback, followed by local uniqueness and form-level
validation. A failed earlier check prevents later checks from running.

Custom fields participate in Dialog forms by default. Multi-record and Inline
Edit support is disabled unless the definition explicitly declares
`capabilities.batch` or `capabilities.inline`. `batchEditable: false` disables
multi-record participation for any field and takes precedence over a custom
capability. File and unique fields retain their existing multi-record
restrictions.

Built-in fields compare values with `Object.is`. A custom definition can supply
`isEqual` for structured values; that comparator determines common
multi-record values, Dialog dirty state, whether an Inline candidate is unchanged,
and local uniqueness. Keep its semantics stable and aligned with the values returned by
the adapter. See the [consumer tags example](../examples/custom-fields/README.md)
for a complete configuration.

## Multi-record field behavior

Multi-record Dialog Edit distinguishes a common baseline, a differing baseline,
and an explicit common override. Differing values are never represented by a
synthetic field value. A field is included in `BatchChanges` only after a real
value is supplied, and Restore removes that override.

`unique: true` fields remain visible and read-only because assigning one value to
several records would violate the field contract. File fields remain visible
with an explanation and cannot be overridden. Programmatic field updates and
dependency value patches cannot bypass either restriction. Hidden fields do not
show common or differing state and retain each record's original value.
Fields configured with `batchEditable: false` are omitted from the multi-record
form and retain each record's original value.

## Local uniqueness

Set `unique: true` on a field to reject a value already present in the records
currently exposed by the Host:

```ts
{
  label: 'Email',
  name: 'email',
  type: 'email',
  unique: true,
}
```

Dialog and Inline Edit exclude the record being edited, so changing another
field can preserve the current unique value.
Blank or whitespace-only values in optional text and date/time fields are
ignored by local uniqueness checks. Choice fields keep their configured value
identities.
Built-in fields preserve JavaScript value identity semantics: numeric `1` and
string `'1'` are different. Custom fields use their definition's `isEqual`
comparator when present, allowing separately allocated structured values to be
treated as duplicates. `DataTablesHost` enumerates currently loaded rows;
`AgGridHost` includes all loaded ordinary records across client-side filtering and pagination.
`StandaloneHost` uses its configured `records` provider. This is a fast local
usability check, not a persistence guarantee. Server-side, paged, filtered,
unloaded, or concurrently changing data can contain values the browser cannot
see, so the persistence layer must enforce the final uniqueness constraint.
In a dialog, validating one field checks uniqueness only for that field. Form
validation checks all participating unique fields in one pass over the loaded
records. For large collections where validation latency is
significant, rely on persistence validation and omit the local check.

## SearchSelect

SearchSelect is a typed single-value combobox with local and remote data sources.
It does not provide multiple selection, pagination, infinite scrolling, or
virtualization.

```ts
const officeField = {
  allowClear: true,
  label: 'Office',
  name: 'officeId',
  options: [
    { label: 'Tokyo', value: 10 },
    { label: 'Madrid', value: 20 },
    { disabled: true, label: 'Closed', value: 30 },
  ],
  search: { debounceMs: 100, threshold: 1 },
  sortOptions: true,
  type: 'search-select',
} as const;
```

Option values use stable DOM tokens such as `option-0`; values are never coerced
to HTML strings. Numeric `1` and string `'1'` remain distinct. Duplicate values of
the same type are rejected.

`search.threshold` is the minimum normalized query length before filtering or
remote loading starts. `search.debounceMs` delays input work; remote fields
default to 250 ms. `sortOptions` uses an `Intl.Collator` for the active locale.
`allowClear` returns `undefined`. `allowManualValue` is available only for
string-valued configurations; manual numeric parsing is not supported. Current
non-empty manual text is available to form collection and programmatic submission
before Tab or a focus change commits its presentation state. Canceling IME
composition retains the previously selected value.
Escape while searching restores the last committed selection. Leaving a
choice-only field with unmatched text clears the uncommitted query instead of
presenting text that has no selected value.

Set `search: { enabled: false }` for a choice-only combobox. Its focusable control
remains keyboard accessible, opens on focus or with Enter or an arrow key, and exposes
the active option through combobox/listbox ARIA without accepting filter text.
Remote SearchSelect requires search and rejects this setting.

An open listbox uses the visible intersection of the viewport and its nearest
clipping scroll container. When the available height is limited, the listbox
scrolls its own options and keeps keyboard navigation visible without moving the
surrounding page or table scroll area.

Remote fields group both callbacks under `remote`. `remote.loadOptions` owns query
results; `remote.resolveOption` independently hydrates the label for an existing
value. Each callback receives an `AbortSignal`:

```ts
const remoteOfficeField = {
  allowClear: true,
  label: 'Office',
  name: 'officeId',
  options: [{ label: 'Tokyo', value: 10 }], // optional seed/cache
  remote: {
    loadOptions: (query, { signal }) => searchOffices(query, signal),
    resolveOption: (value, { signal }) => getOffice(value, signal),
  },
  search: { debounceMs: 250, threshold: 2 },
  type: 'search-select',
} as const;
```

`setValue()` remains synchronous and `getValue()` returns a Promise. A remote
value is available while its label resolves. Search and resolution use separate
cancellation and request ownership, so a consumer that ignores the signal still
cannot let an older result overwrite current state. Loading, threshold, and query
errors stay inside the combobox through `aria-busy`, its listbox, and a polite live
status.

An unresolved selected label displays the localized load-error message below the
control even when the listbox is closed. The selected value remains available.
A matching seed, successful resolution, or clearing removes the feedback without
emitting a user change. A resolver returning `undefined` is treated as an
unavailable label.

Search and label lookup failures stay local to the field. They do not trigger
`hooks.onError` or `alteditor-lite:error`. To monitor requests, capture the
failure in `loadOptions` or `resolveOption` and rethrow it so the field can
show its localized message. Skip cancelled requests and keep search terms and
response bodies out of logs.

```ts
async function loadOptions(query: string, { signal }: { signal: AbortSignal }) {
  try {
    return await searchOffices(query, signal);
  } catch (error) {
    if (!signal.aborted) {
      recordSearchFailure(error instanceof Error ? error.name : 'UnknownError');
    }
    throw error;
  }
}
```

Use at most 1,000 options for the best experience. The enforced and documented
hard limit is 5,000 options in any configured or returned result. Remote loaders
must narrow results to that bound.

For local fields, `setOptions()` retains the exact current value when it still
exists; if it disappears, the field clears. For remote fields, it updates only
the seed/cache. A matching seed immediately hydrates the selected label,
invalidates an older resolver, and does not emit a user change.

## Files

Edit opens with empty file inputs even when the record contains an attachment.
Display existing attachments separately. A required file field needs a new
selection. Defaults, Create presets, and `setValue()` cannot preselect files.

With no new selection, an enabled file field returns `null` for a single file
or `[]` for multiple files. The default Edit merge keeps the stored attachment
in this case. In `operations.update` or `clientSide.updateRow`, preserve the
original attachment for an empty selection and handle deletion explicitly.
If the dialog stays open after a successful save, file inputs reset.

File fields return `File` objects by default, so the library does not read their
content and does not impose a default budget. Explicit `maxFileBytes` and, for
multiple files, `maxFileCount` limits still apply.

With `encoding: 'data-url'`, AltEditorLite reads the selected content into browser
memory. It therefore defaults to 5 MiB per file and at most five files for a
multiple field. Set a positive `maxFileBytes` or `maxFileCount` to replace the
corresponding default, or set it to `null` to disable that default explicitly.
The defaults allow up to 25 MiB of original content per multiple field, or about 33 MiB of Base64 text. Both limits are checked before encoding.

Browser validation and file filters are usability features; a server must
independently validate content, size, and media type. Disabling or substantially
raising a data URL budget can exhaust browser memory and should be deliberate.
Files are read one at a time. Their data URLs are retained as the field value.
Treat returned data URLs as untrusted file content. Do not insert them into active
HTML or executable frames; preview only application-approved media types under an
appropriate Content Security Policy.
