const MAX_STATEMENT_CAPTURE_CHARS = 64 * 1024;

export interface ParsedStepEntity {
  readonly id: number;
  readonly type: string;
  readonly rawArgs: string;
}

export function decodeStepString(raw: string): string {
  if (!raw.includes("'") && !raw.includes("\\X")) return raw;
  let out = raw.replace(/''/g, "'");
  out = out.replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  out = out.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex: string) => {
    let decoded = "";
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
    }
    return decoded;
  });
  out = out.replace(/\\X4\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex: string) => {
    let decoded = "";
    for (let i = 0; i + 8 <= hex.length; i += 8) {
      decoded += String.fromCodePoint(Number.parseInt(hex.slice(i, i + 8), 16));
    }
    return decoded;
  });
  return out;
}

export function splitStepArgs(argsText: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < argsText.length; i += 1) {
    const ch = argsText.charCodeAt(i);
    if (inString) {
      if (ch === 39) {
        if (argsText.charCodeAt(i + 1) === 39) i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === 39) inString = true;
    else if (ch === 40) depth += 1;
    else if (ch === 41) depth -= 1;
    else if (ch === 44 && depth === 0) {
      args.push(argsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argsText.slice(start).trim();
  if (tail.length > 0 || args.length > 0) args.push(tail);
  return args;
}

/** Fast path for IfcRoot entities: extracts only the first 3 args (GlobalId, OwnerHistory, Name). */
export function extractFirstThreeStepArgs(argsText: string): [string, string, string] | null {
  let i = 0;
  const len = argsText.length;
  while (i < len && argsText.charCodeAt(i) <= 32) i += 1;
  if (i >= len || argsText.charCodeAt(i) !== 39) return null;

  let depth = 0;
  let inString = false;
  let start = i;
  let arg0 = "";
  let arg1 = "";
  let argIndex = 0;

  for (; i < len; i += 1) {
    const ch = argsText.charCodeAt(i);
    if (inString) {
      if (ch === 39) {
        if (argsText.charCodeAt(i + 1) === 39) i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === 39) inString = true;
    else if (ch === 40) depth += 1;
    else if (ch === 41) depth -= 1;
    else if (ch === 44 && depth === 0) {
      const value = argsText.slice(start, i).trim();
      if (argIndex === 0) arg0 = value;
      else if (argIndex === 1) arg1 = value;
      else return [arg0, arg1, value];
      argIndex += 1;
      start = i + 1;
    }
  }
  return argIndex === 2 ? [arg0, arg1, argsText.slice(start).trim()] : null;
}

export function parseStepScalarString(token: string | undefined): string {
  if (!token) return "";
  const trimmed = token.trim();
  if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 39 && trimmed.charCodeAt(trimmed.length - 1) === 39) {
    return decodeStepString(trimmed.slice(1, -1));
  }
  return "";
}

export function parseStepStringList(token: string | undefined): string[] {
  if (!token) return [];
  const trimmed = token.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    const single = parseStepScalarString(trimmed);
    return single ? [single] : [];
  }
  const inner = trimmed.slice(1, -1).trim();
  return inner ? splitStepArgs(inner).map(parseStepScalarString).filter(Boolean) : [];
}

export function parseStepRef(token: string | undefined): number | null {
  if (!token) return null;
  const trimmed = token.trim();
  if (trimmed.length < 2 || trimmed.charCodeAt(0) !== 35 /* '#' */) return null;
  for (let i = 1; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 48 || code > 57) return null;
  }
  const id = Number(trimmed.slice(1));
  return Number.isSafeInteger(id) ? id : null;
}

export function parseStepRefList(token: string | undefined): number[] {
  if (!token) return [];
  const trimmed = token.trim();
  if (trimmed.startsWith("#")) {
    const single = parseStepRef(trimmed);
    return single === null ? [] : [single];
  }
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) return [];
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const refs: number[] = [];
  for (const part of splitStepArgs(inner)) {
    const ref = parseStepRef(part);
    if (ref !== null) refs.push(ref);
  }
  return refs;
}

export function parseStepNumber(token: string | undefined): number | null {
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed === "$" || trimmed === "*") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function formatStepPrimitive(raw: string): { value: string; valueType?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "$" || trimmed === "*") return null;
  if (trimmed.charCodeAt(0) === 39 && trimmed.charCodeAt(trimmed.length - 1) === 39 && trimmed.length >= 2) {
    return { value: decodeStepString(trimmed.slice(1, -1)) };
  }
  if (trimmed === ".T.") return { value: "true", valueType: "BOOLEAN" };
  if (trimmed === ".F.") return { value: "false", valueType: "BOOLEAN" };
  if (trimmed === ".U.") return { value: "unknown", valueType: "LOGICAL" };
  if (trimmed.length >= 3 && trimmed.startsWith(".") && trimmed.endsWith(".")) {
    return { value: trimmed.slice(1, -1), valueType: "ENUM" };
  }
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    return { value: String(num) };
  }
  return { value: trimmed };
}

export function parseStepTypedValue(token: string | undefined): { value: string; valueType?: string } | null {
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed === "$" || trimmed === "*") return null;
  const paren = trimmed.indexOf("(");
  if (paren > 0 && trimmed.endsWith(")")) {
    const typeName = trimmed.slice(0, paren).trim().toUpperCase();
    const inner = trimmed.slice(paren + 1, -1).trim();
    const formatted = formatStepPrimitive(inner);
    if (!formatted) return null;
    return { value: formatted.value, valueType: typeName };
  }
  return formatStepPrimitive(trimmed);
}

export function parseStepTypedValueList(token: string | undefined): string[] {
  if (!token) return [];
  const trimmed = token.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    const single = parseStepTypedValue(trimmed);
    return single ? [single.value] : [];
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const values: string[] = [];
  for (const part of splitStepArgs(inner)) {
    const parsed = parseStepTypedValue(part);
    if (parsed) values.push(parsed.value);
  }
  return values;
}

function isIdentChar(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95;
}

export function parseDataEntity(stmt: string, wasTruncated: boolean): ParsedStepEntity | null {
  const len = stmt.length;
  let i = 0;
  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 35 /* '#' */) return null;
  i += 1;

  const idStart = i;
  while (i < len && stmt.charCodeAt(i) >= 48 && stmt.charCodeAt(i) <= 57) i += 1;
  if (i === idStart) return null;
  const id = Number(stmt.slice(idStart, i));

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 61 /* '=' */) return null;
  i += 1;

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  const typeStart = i;
  while (i < len && isIdentChar(stmt.charCodeAt(i))) i += 1;
  if (i === typeStart) return null;
  const type = stmt.slice(typeStart, i).toUpperCase();

  while (i < len && stmt.charCodeAt(i) <= 32) i += 1;
  if (i >= len || stmt.charCodeAt(i) !== 40 /* '(' */) return null;
  const argsStart = i + 1;

  if (wasTruncated) return { id, type, rawArgs: stmt.slice(argsStart) };

  let end = len - 1;
  while (end >= argsStart && stmt.charCodeAt(end) <= 32) end -= 1;
  if (end < argsStart || stmt.charCodeAt(end) !== 41 /* ')' */) return null;
  return { id, type, rawArgs: stmt.slice(argsStart, end) };
}

export function classifySectionKeyword(stmt: string): "header" | "data" | "endsec" | null {
  const trimmed = stmt.trim();
  if (trimmed.length === 0 || trimmed.charCodeAt(0) === 35 /* '#' */) return null;
  const upper = trimmed.toUpperCase();
  if (upper === "HEADER") return "header";
  if (upper === "ENDSEC") return "endsec";
  if (upper === "DATA" || /^DATA\s*\([\s\S]*\)$/.test(upper)) return "data";
  return null;
}

/**
 * Stateful streaming STEP statement lexer (handles block comments, escaped quotes,
 * semicolons inside strings, and arbitrary chunk boundaries).
 */
export function createStepStatementStream(
  onStatement: (stmt: string, wasTruncated: boolean) => boolean,
): (chunk: string) => void {
  let inString = false;
  let pendingQuoteInString = false;
  let inComment = false;
  let commentSawStar = false;
  let pendingSlash = false;
  const stmtParts: string[] = [];
  let stmtLen = 0;
  let stmtTruncated = false;

  const appendSlice = (chunk: string, start: number, end: number): void => {
    if (end <= start || stmtTruncated) return;
    const remaining = MAX_STATEMENT_CAPTURE_CHARS - stmtLen;
    if (remaining <= 0) {
      stmtTruncated = true;
      return;
    }
    const count = end - start;
    if (count <= remaining) {
      stmtParts.push(chunk.slice(start, end));
      stmtLen += count;
    } else {
      stmtParts.push(chunk.slice(start, start + remaining));
      stmtLen += remaining;
      stmtTruncated = true;
    }
  };

  const appendLiteral = (str: string): void => {
    if (stmtTruncated || str.length === 0) return;
    const remaining = MAX_STATEMENT_CAPTURE_CHARS - stmtLen;
    if (remaining <= 0) {
      stmtTruncated = true;
      return;
    }
    if (str.length <= remaining) {
      stmtParts.push(str);
      stmtLen += str.length;
    } else {
      stmtParts.push(str.slice(0, remaining));
      stmtLen += remaining;
      stmtTruncated = true;
    }
  };

  return (chunk: string): void => {
    const len = chunk.length;
    let segStart = 0;

    for (let i = 0; i < len; i += 1) {
      const code = chunk.charCodeAt(i);

      if (inComment) {
        if (commentSawStar && code === 47) {
          inComment = false;
          commentSawStar = false;
          if (stmtLen > 0) appendLiteral(" ");
          segStart = i + 1;
        } else {
          commentSawStar = code === 42;
        }
        continue;
      }

      if (pendingQuoteInString) {
        pendingQuoteInString = false;
        if (code === 39) continue;
        inString = false;
      }

      if (inString) {
        if (code === 39) pendingQuoteInString = true;
        continue;
      }

      if (pendingSlash) {
        pendingSlash = false;
        if (code === 42) {
          inComment = true;
          commentSawStar = false;
          segStart = i + 1;
          continue;
        }
        appendLiteral("/");
        segStart = i;
      }

      if (code === 39) {
        inString = true;
        continue;
      }

      if (code === 47) {
        if (i + 1 < len) {
          if (chunk.charCodeAt(i + 1) === 42) {
            appendSlice(chunk, segStart, i);
            inComment = true;
            commentSawStar = false;
            i += 1;
            segStart = i + 1;
            continue;
          }
        } else {
          appendSlice(chunk, segStart, i);
          pendingSlash = true;
          segStart = len;
          continue;
        }
      }

      if (code === 59 /* ';' */) {
        let stmt: string;
        if (stmtParts.length === 0 && !stmtTruncated) {
          stmt = chunk.slice(segStart, i);
        } else {
          appendSlice(chunk, segStart, i);
          stmt = stmtParts.length === 1 ? stmtParts[0]! : stmtParts.join("");
        }
        const wasTruncated = stmtTruncated;
        stmtParts.length = 0;
        stmtLen = 0;
        stmtTruncated = false;
        segStart = i + 1;

        if (!onStatement(stmt, wasTruncated)) return;
      }
    }

    if (!inComment && segStart < len) {
      appendSlice(chunk, segStart, len);
    }
  };
}
