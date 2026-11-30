import type {
  AltEditorLiteLanguage,
  EditorLanguageDefinition,
} from '../core/alt-editor-lite-language.js';

interface AltEditorLiteBrowserGlobal {
  readonly registerLocale?: (
    language: Readonly<EditorLanguageDefinition>,
  ) => Readonly<AltEditorLiteLanguage>;
}

interface LocaleBrowserScope {
  readonly AltEditorLite?: AltEditorLiteBrowserGlobal;
  readonly AltEditorLiteStandalone?: AltEditorLiteBrowserGlobal;
}

/**
 * Registers one locale with each loaded browser bundle.
 *
 * @param language - Complete translated language.
 * @throws Error when no editor browser bundle has been loaded.
 */
export function registerBrowserGlobalLocale(
  language: Readonly<AltEditorLiteLanguage>,
): void {
  const browserScope = globalThis as LocaleBrowserScope;
  const main = browserScope.AltEditorLite?.registerLocale;
  const standalone = browserScope.AltEditorLiteStandalone?.registerLocale;
  if (main === undefined && standalone === undefined) {
    throw new Error(
      'The AltEditorLite browser bundle must be loaded before a language bundle.',
    );
  }

  main?.(language);
  standalone?.(language);
}
