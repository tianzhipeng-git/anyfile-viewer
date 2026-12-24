import { Window } from "happy-dom";

export type XmlMimeType = "application/xml" | "image/svg+xml" | "text/html";

let domWindow: Window | undefined;
let parser: DOMParser | undefined;
let serializer: XMLSerializer | undefined;

function getDomWindow(): Window {
  domWindow ??= new Window({
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  return domWindow;
}

/**
 * Node XML/HTML/SVG parser. happy-dom is the same DOM every plugin test already runs against,
 * so namespaces, `parsererror` documents, `.children` and selectors match what the Web path sees.
 * Uses the global `DOMParser` when one exists (e.g. a happy-dom test environment).
 */
export function parseXmlDocument(
  source: string,
  mimeType: XmlMimeType = "application/xml",
): Document {
  // happy-dom's XML parser rejects valid single-quoted attributes inside the leading <?xml ...?> prolog.
  const input =
    mimeType === "text/html"
      ? source
      : source.replace(/^\ufeff?<\?xml\b[^?]*\?>/, (prolog) => prolog.replace(/'([^']*)'/g, '"$1"'));
  if (typeof globalThis.DOMParser === "function") {
    return new globalThis.DOMParser().parseFromString(input, mimeType);
  }
  parser ??= new (getDomWindow().DOMParser)() as unknown as DOMParser;
  return parser.parseFromString(input, mimeType);
}

/**
 * Node XML/SVG serializer matching the browser XMLSerializer API.
 */
export function serializeXmlDocument(document: Document): string {
  if (typeof globalThis.XMLSerializer === "function") {
    return new globalThis.XMLSerializer().serializeToString(document);
  }
  serializer ??= new (getDomWindow().XMLSerializer)() as unknown as XMLSerializer;
  return serializer.serializeToString(document);
}
