// Non-inherited layout/paint properties always emitted to override UA stylesheet defaults.
const ALWAYS_EMIT_NON_INHERITED = [
  'display',
  'box-sizing',
  'width',
  'height',
  'background-color',
  'vertical-align',
  'table-layout',
] as const;

// Inherited properties that can be omitted when identical to the parent's computed value on neutral tags.
const INHERITED_PROPERTIES = [
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'line-height',
  'text-align',
  'white-space',
  'word-break',
  'overflow-wrap',
  'line-break',
  'direction',
  'visibility',
  'list-style-type',
  'list-style-position',
  'list-style-image',
  'border-collapse',
  'border-spacing',
  'caption-side',
  'empty-cells',
] as const;

// Tags whose UA stylesheet does not override the inherited properties above.
const INHERIT_SAFE_TAGS = new Set([
  'DIV',
  'SPAN',
  'TR',
  'TD',
  'TBODY',
  'THEAD',
  'TFOOT',
  'SECTION',
  'ARTICLE',
  'P',
  'LI',
  'LABEL',
]);

// Non-UA-default properties emitted only when they differ from their universal CSS initial value.
const OPTIONAL_PROPERTY_DEFAULTS: ReadonlyArray<readonly [string, string]> = [
  ['position', 'static'],
  ['top', 'auto'],
  ['right', 'auto'],
  ['bottom', 'auto'],
  ['left', 'auto'],
  ['z-index', 'auto'],
  ['float', 'none'],
  ['clear', 'none'],
  ['min-width', '0px'],
  ['min-height', '0px'],
  ['max-width', 'none'],
  ['max-height', 'none'],
  ['aspect-ratio', 'auto'],
  ['overflow-x', 'visible'],
  ['overflow-y', 'visible'],
  ['text-overflow', 'clip'],
  ['opacity', '1'],
  ['isolation', 'auto'],
  ['mix-blend-mode', 'normal'],
  ['box-shadow', 'none'],
  ['text-shadow', 'none'],
  ['transform', 'none'],
  ['transform-origin', ''],
  ['transform-style', 'flat'],
  ['filter', 'none'],
  ['backdrop-filter', 'none'],
  ['clip-path', 'none'],
  ['clip', 'auto'],
  ['outline-style', 'none'],
  ['outline-width', '0px'],
  ['outline-offset', '0px'],
  ['border-top-left-radius', '0px'],
  ['border-top-right-radius', '0px'],
  ['border-bottom-right-radius', '0px'],
  ['border-bottom-left-radius', '0px'],
  ['flex-direction', 'row'],
  ['flex-wrap', 'nowrap'],
  ['flex-grow', '0'],
  ['flex-shrink', '1'],
  ['flex-basis', 'auto'],
  ['order', '0'],
  ['grid-template-columns', 'none'],
  ['grid-template-rows', 'none'],
  ['grid-template-areas', 'none'],
  ['grid-auto-columns', 'auto'],
  ['grid-auto-rows', 'auto'],
  ['grid-auto-flow', 'row'],
  ['grid-column-start', 'auto'],
  ['grid-column-end', 'auto'],
  ['grid-row-start', 'auto'],
  ['grid-row-end', 'auto'],
  ['row-gap', 'normal'],
  ['column-gap', 'normal'],
  ['align-content', 'normal'],
  ['align-items', 'normal'],
  ['align-self', 'auto'],
  ['justify-content', 'normal'],
  ['justify-items', 'normal'],
  ['justify-self', 'auto'],
  ['letter-spacing', 'normal'],
  ['word-spacing', 'normal'],
  ['text-indent', '0px'],
  ['text-transform', 'none'],
  ['text-decoration-line', 'none'],
  ['text-decoration-style', 'solid'],
  ['text-decoration-thickness', 'auto'],
  ['text-underline-offset', 'auto'],
  ['font-feature-settings', 'normal'],
  ['font-variant-numeric', 'normal'],
  ['writing-mode', 'horizontal-tb'],
  ['object-fit', 'fill'],
  ['object-position', '50% 50%'],
  ['paint-order', 'normal'],
  ['-webkit-text-stroke-width', '0px'],
  ['-webkit-line-clamp', 'none'],
  ['-webkit-box-orient', 'horizontal'],
];

const BACKGROUND_DETAIL_PROPERTIES = [
  'background-image',
  'background-position',
  'background-size',
  'background-repeat',
  'background-origin',
  'background-clip',
  'background-attachment',
  'background-blend-mode',
  '-webkit-background-clip',
  '-webkit-text-fill-color',
] as const;

const SVG_PROPERTIES = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'vector-effect',
  'stop-color',
  'stop-opacity',
  'dominant-baseline',
  'text-anchor',
  'clip-rule',
] as const;

const BOX_SIDES = ['top', 'right', 'bottom', 'left'] as const;

function appendBoxEdges(
  style: CSSStyleDeclaration,
  prefix: 'margin' | 'padding',
  out: string[],
): void {
  const top = style.getPropertyValue(`${prefix}-top`);
  const right = style.getPropertyValue(`${prefix}-right`);
  const bottom = style.getPropertyValue(`${prefix}-bottom`);
  const left = style.getPropertyValue(`${prefix}-left`);
  if (top === right && right === bottom && bottom === left) {
    out.push(`${prefix}:${top}`);
    return;
  }
  out.push(`${prefix}:${top} ${right} ${bottom} ${left}`);
}

function appendBorders(style: CSSStyleDeclaration, out: string[]): void {
  let anyBorder = false;
  for (const side of BOX_SIDES) {
    const borderStyle = style.getPropertyValue(`border-${side}-style`);
    const borderWidth = style.getPropertyValue(`border-${side}-width`);
    if (borderStyle === 'none' || borderWidth === '0px') {
      continue;
    }
    anyBorder = true;
    out.push(
      `border-${side}:${borderWidth} ${borderStyle} ${style.getPropertyValue(`border-${side}-color`)}`,
    );
  }
  if (!anyBorder) {
    out.push('border:0');
  } else {
    for (const side of BOX_SIDES) {
      const borderStyle = style.getPropertyValue(`border-${side}-style`);
      if (borderStyle === 'none') {
        out.push(`border-${side}:0`);
      }
    }
  }
}

function appendBackgroundDetails(style: CSSStyleDeclaration, out: string[]): void {
  const bgImage = style.getPropertyValue('background-image');
  const bgClip = style.getPropertyValue('background-clip');
  const webkitClip = style.getPropertyValue('-webkit-background-clip');
  if (bgImage === 'none' && bgClip === 'border-box' && webkitClip === 'border-box') {
    return;
  }
  for (const name of BACKGROUND_DETAIL_PROPERTIES) {
    const value = style.getPropertyValue(name);
    if (value) {
      out.push(`${name}:${value}`);
    }
  }
}

function appendOptionalDeclarations(style: CSSStyleDeclaration, out: string[]): void {
  for (const [name, initial] of OPTIONAL_PROPERTY_DEFAULTS) {
    const value = style.getPropertyValue(name);
    if (!value || value === initial) {
      continue;
    }
    if (name === 'transform-origin' && style.getPropertyValue('transform') === 'none') {
      continue;
    }
    out.push(`${name}:${value}`);
  }
  if (style.getPropertyValue('text-decoration-line') !== 'none') {
    out.push(`text-decoration-color:${style.getPropertyValue('text-decoration-color')}`);
  }
  if (style.getPropertyValue('-webkit-text-stroke-width') !== '0px') {
    out.push(`-webkit-text-stroke-color:${style.getPropertyValue('-webkit-text-stroke-color')}`);
  }
}

function appendSvgDeclarations(style: CSSStyleDeclaration, out: string[]): void {
  for (const name of SVG_PROPERTIES) {
    const value = style.getPropertyValue(name);
    if (value) {
      out.push(`${name}:${value}`);
    }
  }
}

function computedDeclarations(
  style: CSSStyleDeclaration,
  isSvg = false,
  isPseudo = false,
  parentStyle?: CSSStyleDeclaration,
): string {
  const out: string[] = [];
  if (isPseudo) {
    out.push(`content:${style.getPropertyValue('content')}`);
  }
  for (const name of ALWAYS_EMIT_NON_INHERITED) {
    out.push(`${name}:${style.getPropertyValue(name)}`);
  }
  for (const name of INHERITED_PROPERTIES) {
    const value = style.getPropertyValue(name);
    if (parentStyle != null && value === parentStyle.getPropertyValue(name)) {
      continue;
    }
    out.push(`${name}:${value}`);
  }
  appendBoxEdges(style, 'margin', out);
  appendBoxEdges(style, 'padding', out);
  appendBorders(style, out);
  appendBackgroundDetails(style, out);
  appendOptionalDeclarations(style, out);
  if (isSvg) {
    appendSvgDeclarations(style, out);
  }
  return out.join(';');
}

function recordPseudoRules(
  element: HTMLElement,
  clone: HTMLElement,
  index: number,
  pseudoRules: string[],
): void {
  for (const pseudo of ['::before', '::after']) {
    const decoration = getComputedStyle(element, pseudo);
    if (
      decoration.content === 'none' ||
      decoration.content === 'normal' ||
      decoration.display === 'none'
    ) {
      continue;
    }
    clone.dataset.pdfElement = String(index);
    pseudoRules.push(
      `[data-pdf-element="${index}"]${pseudo}{${computedDeclarations(decoration, false, true)}}`,
    );
  }
}

function freezeElementAppearance(
  element: HTMLElement,
  clone: HTMLElement,
  computed: CSSStyleDeclaration,
): void {
  // html2canvas does not model CSS isolation; make existing positioned isolated layers explicit.
  if (
    computed.isolation === 'isolate' &&
    computed.position !== 'static' &&
    computed.zIndex === 'auto'
  ) {
    clone.style.zIndex = '0';
  }
  if (element.classList.contains('report-header') || element.classList.contains('report-cover')) {
    clone.style.minHeight = computed.minHeight;
  }
  // Frozen ECharts images remain absolutely positioned; their containing block must keep its height.
  if (element.hasAttribute('data-export-chart')) {
    const rect = element.getBoundingClientRect();
    const height = Math.max(
      rect.height,
      ...Array.from(element.querySelectorAll('img')).map(
        (image): number => image.getBoundingClientRect().bottom - rect.top,
      ),
    );
    clone.style.height = `${height}px`;
    clone.style.minHeight = `${height}px`;
    clone.style.flex = 'none';
  }
  // Static charts need their measured dimensions; other blocks must fragment naturally.
  if (element.tagName === 'IMG') {
    const image = element as HTMLImageElement;
    clone.setAttribute('src', image.currentSrc || image.src);
    clone.removeAttribute('srcset');
    clone.removeAttribute('sizes');
    clone.style.width = `${element.getBoundingClientRect().width}px`;
    clone.style.height = `${element.getBoundingClientRect().height}px`;
  }
  for (const attribute of Array.from(clone.attributes)) {
    if (attribute.name.startsWith('on')) {
      clone.removeAttribute(attribute.name);
    }
  }
}

/** Preserve the prepared view's appearance when moving out of engine/shadow-root styles. */
export async function copyPdfView(
  target: HTMLElement,
  pause: () => Promise<void> | undefined,
): Promise<HTMLElement> {
  const copy = target.cloneNode(true) as HTMLElement;
  const originals = [target, ...target.querySelectorAll<HTMLElement>('*')];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  const pseudoRules: string[] = [];
  const styles = new Map<string, number>();
  const computedByElement = new WeakMap<Element, CSSStyleDeclaration>();
  for (let index = 0; index < originals.length; index++) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    const element = originals[index];
    const computed = getComputedStyle(element);
    computedByElement.set(element, computed);
    const parentStyle =
      index > 0 && INHERIT_SAFE_TAGS.has(element.tagName) && element.parentElement != null
        ? computedByElement.get(element.parentElement)
        : undefined;
    const clone = copies[index];
    clone.removeAttribute('style');
    // Freeze the complete laid-out style, including heights, alignment tracks and nested grids.
    const declarations = computedDeclarations(
      computed,
      element instanceof SVGElement,
      false,
      parentStyle,
    );
    let styleId = styles.get(declarations);
    if (styleId === undefined) {
      styleId = styles.size;
      styles.set(declarations, styleId);
    }
    clone.classList.add(`mc-pdf-s${styleId}`);
    // Scoped widget styles do not exist in the encoder document. Preserve decorative backgrounds
    // and text generated by pseudo-elements as computed rules scoped to this copied element.
    recordPseudoRules(element, clone, index, pseudoRules);
    freezeElementAppearance(element, clone, computed);
  }
  const frozenStyles = target.ownerDocument.createElement('style');
  frozenStyles.dataset.pdfComputed = '';
  frozenStyles.textContent = [...styles]
    .map(([declarations, id]): string => `.mc-pdf-s${id}{${declarations}}`)
    .join('\n');
  copy.append(frozenStyles);
  if (pseudoRules.length > 0) {
    const style = target.ownerDocument.createElement('style');
    style.textContent = pseudoRules.join('\n');
    copy.append(style);
  }
  return copy;
}

export const pdfStyles = `
  html,body { margin:0; padding:0; background:white; print-color-adjust:exact; -webkit-print-color-adjust:exact; }
  * { animation:none!important; transition:none!important; }
`;

function gradientTextImage(
  document: Document,
  element: HTMLElement,
  rect: DOMRect,
  pseudoStyles: string,
  scale: number,
): HTMLImageElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(rect.width * scale));
  svg.setAttribute('height', String(rect.height * scale));
  svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
  const foreign = document.createElementNS(svg.namespaceURI, 'foreignObject');
  foreign.setAttribute('width', String(rect.width));
  foreign.setAttribute('height', String(rect.height));
  const wrapper = document.createElement('div');
  const rules = document.createElement('style');
  rules.textContent = pseudoStyles;
  const copy = element.cloneNode(true) as HTMLElement;
  const originals = [element, ...element.querySelectorAll<HTMLElement>('*')];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  for (let index = 0; index < originals.length; index++) {
    copies[index].style.cssText = computedDeclarations(getComputedStyle(originals[index]));
  }
  copy.style.margin = '0';
  copy.style.position = 'static';
  copy.style.transform = 'none';
  copy.style.width = `${rect.width}px`;
  copy.style.height = `${rect.height}px`;
  wrapper.append(rules, copy);
  foreign.append(wrapper);
  svg.append(foreign);
  const image = document.createElement('img');
  const encodedSvg = encodeURIComponent(new XMLSerializer().serializeToString(svg));
  image.src = `data:image/svg+xml;charset=utf-8,${encodedSvg}`;
  return image;
}

async function rasterizeGradientOverlay(
  element: HTMLElement,
  view: HTMLElement,
  pseudoStyles: string,
  signal: AbortSignal,
  scale: number,
): Promise<void> {
  const document = view.ownerDocument;
  signal.throwIfAborted();
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return;
  }
  if (
    rect.width * scale > 8192 ||
    rect.height * scale > 8192 ||
    Math.ceil(rect.width * scale) * Math.ceil(rect.height * scale) > 16_777_216
  ) {
    throw Error('渐变文字尺寸超出图片导出支持范围');
  }
  const image = gradientTextImage(document, element, rect, pseudoStyles, scale);
  await abortable(image.decode(), signal);
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(rect.width * scale);
  canvas.height = Math.ceil(rect.height * scale);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('无法绘制渐变文字');
  }
  let url: string;
  try {
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject): void =>
      canvas.toBlob(
        (value): void => (value ? resolve(value) : reject(Error('渐变文字编码失败'))),
        'image/png',
      ),
    );
    url = URL.createObjectURL(blob);
    signal.throwIfAborted();
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
  element.style.position = 'relative';
  element.style.backgroundImage = 'none';
  element.style.color = 'transparent';
  element.style.setProperty('-webkit-text-fill-color', 'transparent');
  for (const child of element.querySelectorAll<HTMLElement>('*')) {
    child.style.visibility = 'hidden';
  }
  if (element.dataset.pdfElement !== undefined) {
    const hide = document.createElement('style');
    hide.textContent = `[data-pdf-element="${element.dataset.pdfElement}"]::before,[data-pdf-element="${element.dataset.pdfElement}"]::after{content:none!important}`;
    view.append(hide);
  }
  const frozen = document.createElement('img');
  frozen.src = url;
  frozen.alt = element.textContent ?? '';
  frozen.dataset.pdfGradientText = '';
  frozen.style.cssText = `position:absolute;left:0;top:0;width:${rect.width}px;height:${rect.height}px;max-width:none;visibility:visible;`;
  element.append(frozen);
  await abortable(frozen.decode(), signal);
}

function collectGradientClipSelectors(rules: CSSRuleList, selectors: Set<string>): void {
  for (const rule of Array.from(rules)) {
    if ('style' in rule && 'selectorText' in rule) {
      const styleRule = rule as CSSStyleRule;
      if (
        styleRule.style.backgroundClip === 'text' ||
        styleRule.style.getPropertyValue('-webkit-background-clip') === 'text'
      ) {
        selectors.add(styleRule.selectorText);
      }
      continue;
    }
    if ('cssRules' in rule) {
      collectGradientClipSelectors((rule as CSSGroupingRule).cssRules, selectors);
    }
  }
}

function candidateGradientElements(view: HTMLElement): HTMLElement[] | null {
  const selectors = new Set<string>();
  try {
    for (const sheet of Array.from(view.ownerDocument.styleSheets)) {
      collectGradientClipSelectors(sheet.cssRules, selectors);
    }
  } catch {
    return null;
  }
  const matched = new Set<HTMLElement>();
  for (const selector of selectors) {
    try {
      if (view.matches(selector)) {
        matched.add(view);
      }
      for (const element of view.querySelectorAll<HTMLElement>(selector)) {
        matched.add(element);
      }
    } catch {
      return null;
    }
  }
  if (view.getAttribute('style')?.includes('background-clip')) {
    matched.add(view);
  }
  for (const element of view.querySelectorAll<HTMLElement>('[style*="background-clip"]')) {
    matched.add(element);
  }
  return [...matched];
}

/** html2canvas cannot clip a gradient to glyphs. Freeze those small elements with native SVG/HTML paint. */
export async function freezeGradientText(
  view: HTMLElement,
  signal: AbortSignal,
  pause: () => Promise<void> | undefined,
  scale = 2,
): Promise<void> {
  const candidates = candidateGradientElements(view) ?? [
    view,
    ...view.querySelectorAll<HTMLElement>('*'),
  ];
  if (!candidates.length) {
    return;
  }
  const gradients: HTMLElement[] = [];
  for (const element of candidates) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    const style = getComputedStyle(element);
    if (
      style.backgroundImage.includes('gradient(') &&
      (style.backgroundClip === 'text' ||
        style.getPropertyValue('-webkit-background-clip') === 'text')
    ) {
      gradients.push(element);
    }
  }
  if (!gradients.length) {
    return;
  }
  const pseudoStyles = Array.from(view.querySelectorAll('style:not([data-pdf-computed])'))
    .map((style): string => style.textContent)
    .join('\n');
  // Rasterise parents first; descendants they already contain need no second overlay.
  for (const element of gradients.filter(
    (candidate): boolean =>
      !gradients.some((parent): boolean => parent !== candidate && parent.contains(candidate)),
  )) {
    await rasterizeGradientOverlay(element, view, pseudoStyles, signal, scale);
  }
}

export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject): void => {
    const abort = (): void => reject(signal.reason ?? new DOMException('PDF 导出已取消', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
    }
    work.then(resolve, reject).finally((): void => signal.removeEventListener('abort', abort));
  });
}
