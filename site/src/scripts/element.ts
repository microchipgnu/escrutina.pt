/** Elements made by the scripts. */
export type Attributes = Record<string, string | number | false | undefined>;

/** False and undefined leave an attribute out. */
export function build<E extends Element>(made: E, attributes: Attributes, children: (Node | string)[]): E {
  for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== false) made.setAttribute(name, String(value));
  made.append(...children);
  return made;
}
export const element = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (Node | string)[]) =>
  build(document.createElement(tag), attributes, children);
