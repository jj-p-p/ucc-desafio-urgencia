import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export function html(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

/** Lo que se lee, sin etiquetas y con los espacios normalizados. */
export function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&gt;', '>')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[.,;?])/g, '')
    .replaceAll('¿ ', '¿')
    .trim();
}

/** Los fragmentos de `markup` que van de cada `<tag` a su cierre. No sirve para etiquetas anidadas. */
export function elements(markup: string, tag: string): string[] {
  return markup.match(new RegExp(`<${tag}[ >].*?</${tag}>`, 'gs')) ?? [];
}
