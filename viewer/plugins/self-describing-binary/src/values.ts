/** A format-neutral decoded value shared by the BSON, CBOR, and MessagePack decoders. */
export type DataValue =
  | { readonly kind: "null" }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "integer"; readonly value: bigint }
  | { readonly kind: "float"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "bytes"; readonly value: Uint8Array }
  | { readonly kind: "timestamp"; readonly value: Date }
  | { readonly kind: "array"; readonly items: readonly DataValue[] }
  | { readonly kind: "map"; readonly entries: readonly { readonly key: DataValue; readonly value: DataValue }[] }
  | { readonly kind: "undefined" };

export type DataFormat = "bson" | "cbor" | "msgpack";

export type DecodeErrorCode = "invalid-file" | "resource-limit";

export class DecodeError extends Error {
  constructor(readonly code: DecodeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DecodeError";
  }
}

/** Bounds shared by every decoder so a malformed file cannot exhaust memory or time. */
export const DECODE_LIMITS = {
  maxNodes: 500_000,
  maxDepth: 2048,
  maxBytes: 64 * 1024 * 1024,
} as const;

/** Tracks decoded node count and nesting depth against the shared budget. */
export class Budget {
  private nodes = 0;
  private depth = 0;

  enter(): void {
    this.nodes += 1;
    this.depth += 1;
    if (this.depth > DECODE_LIMITS.maxDepth) {
      throw new DecodeError("resource-limit", `Nesting exceeds ${DECODE_LIMITS.maxDepth} levels.`);
    }
    if (this.nodes > DECODE_LIMITS.maxNodes) {
      throw new DecodeError("resource-limit", `Document exceeds ${DECODE_LIMITS.maxNodes} values.`);
    }
  }

  leave(): void {
    this.depth -= 1;
  }
}
