export function copyReportFonts(source: Document, target: Document): void {
  source.fonts.forEach((face): FontFaceSet => target.fonts.add(face));
}

export function prepareReportFonts(source: Document, target: HTMLElement): Promise<FontFaceSet> {
  const targetDocument = target.ownerDocument;
  copyReportFonts(source, targetDocument);
  // Resolve layout with the transferred faces before waiting on this document's font requests.
  target.getBoundingClientRect();
  return targetDocument.fonts.ready;
}
