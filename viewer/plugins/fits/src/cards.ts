/**
 * One FITS header card is 80 characters: an 8-character keyword, an optional `= value` part and an optional `/ comment`.
 * This module turns a raw card into typed values without interpreting any value semantics.
 */
export type CardValue =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "logical"; readonly value: boolean }
  | { readonly kind: "complex"; readonly value: string }
  | { readonly kind: "undefined"; readonly value: null };

export interface FitsCard {
  /** Keyword without trailing spaces; COMMENT/HISTORY/blank cards have no value. */
  readonly keyword: string;
  /** `undefined` for commentary cards that carry free text after the keyword. */
  readonly value?: CardValue;
  /** The raw text of a commentary card (what follows the keyword), when present. */
  readonly text?: string;
  /** Comment text after the `/` separator, trimmed. */
  readonly comment?: string;
}

/** Parses one 80-character card. Returns `undefined` when the card is not valid FITS text. */
export function parseCard(raw: string): FitsCard | undefined {
  if (raw.length < 8) return undefined;
  const keyword = raw.slice(0, 8).trim();
  if (keyword.length === 0) {
    const text = raw.trim();
    return text.length > 0 ? { keyword: "", text } : { keyword: "" };
  }
  // Commentary cards (COMMENT, HISTORY and friends) leave column 9 blank and carry free text.
  if (raw[8] !== "=") return { keyword, text: raw.slice(8).trim() };

  const body = raw.slice(9);
  const parsed = parseValue(body);
  if (!parsed) return { keyword };
  return {
    keyword,
    value: parsed.value,
    ...(parsed.comment ? { comment: parsed.comment } : {}),
  };
}

function parseValue(body: string): { value: CardValue; comment?: string } | undefined {
  const trimmed = body.trimStart();
  if (trimmed.length === 0) return undefined;
  // String literal: single quoted, `''` escapes a quote, may continue to column 80.
  if (trimmed.startsWith("'")) {
    let value = "";
    let index = 1;
    while (index < trimmed.length) {
      const char = trimmed[index];
      if (char === "'") {
        if (trimmed[index + 1] === "'") {
          value += "'";
          index += 2;
          continue;
        }
        index += 1;
        break;
      }
      value += char;
      index += 1;
    }
    return { value: { kind: "string", value: value.trim() }, ...commentOf(trimmed.slice(index)) };
  }

  // Split off an unquoted comment.
  const slash = trimmed.indexOf("/");
  const literal = (slash === -1 ? trimmed : trimmed.slice(0, slash)).trim();
  const comment = slash === -1 ? undefined : trimmed.slice(slash + 1).trim();
  const withComment = comment ? { comment } : {};

  if (literal === "T" || literal === "F") return { value: { kind: "logical", value: literal === "T" }, ...withComment };
  if (literal.length === 0) return undefined;
  if (isNumberLiteral(literal)) return { value: { kind: "number", value: Number(literal) }, ...withComment };
  if (/^\(\s*[^,()]+,\s*[^,()]+\)$/.test(literal)) return { value: { kind: "complex", value: literal }, ...withComment };
  return { value: { kind: "string", value: literal }, ...withComment };
}

function commentOf(rest: string): { comment?: string } {
  const trimmed = rest.trimStart();
  if (!trimmed.startsWith("/")) return {};
  const comment = trimmed.slice(1).trim();
  return comment ? { comment } : {};
}

const NUMBER_LITERAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/;

function isNumberLiteral(text: string): boolean {
  return NUMBER_LITERAL.test(text);
}

export function numberValue(card: FitsCard | undefined): number | undefined {
  if (!card?.value) return undefined;
  if (card.value.kind === "number") return card.value.value;
  if (card.value.kind === "logical") return card.value.value ? 1 : 0;
  if (card.value.kind === "string") {
    const parsed = Number(card.value.value);
    return card.value.value.trim() !== "" && Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function stringValue(card: FitsCard | undefined): string | undefined {
  if (!card?.value) return undefined;
  if (card.value.kind === "string") return card.value.value;
  if (card.value.kind === "number") return String(card.value.value);
  if (card.value.kind === "logical") return card.value.value ? "T" : "F";
  if (card.value.kind === "complex") return card.value.value;
  return undefined;
}

export function booleanValue(card: FitsCard | undefined): boolean | undefined {
  if (!card?.value) return undefined;
  if (card.value.kind === "logical") return card.value.value;
  if (card.value.kind === "number") return card.value.value !== 0;
  return undefined;
}

/** Rendering of any parsed value for tables and header views. */
export function cardValueText(card: FitsCard): string {
  if (card.text !== undefined) return card.text;
  if (!card.value) return "";
  switch (card.value.kind) {
    case "string": return card.value.value;
    case "number": return String(card.value.value);
    case "logical": return card.value.value ? "T" : "F";
    case "complex": return card.value.value;
    case "undefined": return "";
  }
}
