export interface OrganizerOptions {
  /** Merge prose paragraphs. Code blocks and structured expressions keep their layout. */
  mergeParagraphs?: boolean;
}

interface ProtectedPart {
  text: string;
  block: boolean;
}

const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Read a balanced expression without rewriting any of its bytes. */
function balancedEnd(text: string, start: number): number {
  const stack = [pairs[text[start]]];
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === '"' || char === "'") {
      let close = i + 1;
      while (close < text.length) {
        if (text[close] === "\\") {
          close += 2;
          continue;
        }
        if (text[close] === char) break;
        close++;
      }
      if (close < text.length) {
        i = close;
        continue;
      }
    }
    if (pairs[char]) stack.push(pairs[char]);
    else if (char === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return i + 1;
    }
  }
  return -1;
}

function fenceEnd(text: string, start: number): number {
  const opening = /^[ \t]*(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)/.exec(
    text.slice(start),
  );
  if (!opening) return -1;
  const fence = opening[1];
  let offset = start + opening[0].length;
  while (offset < text.length) {
    const nextBreak = text.indexOf("\n", offset);
    const lineEnd = nextBreak < 0 ? text.length : nextBreak;
    const line = text.slice(offset, lineEnd).replace(/\r$/, "");
    const closing = /^[ \t]*(`+|~+)[ \t]*$/.exec(line);
    if (
      closing &&
      closing[1][0] === fence[0] &&
      closing[1].length >= fence.length
    ) {
      return lineEnd;
    }
    offset = lineEnd + 1;
  }
  // An unfinished code block is still code; do not reinterpret its contents as prose.
  return text.length;
}

function maskSyntax(input: string) {
  let prefix = "\uE000PROMPTBOX";
  while (input.includes(prefix)) prefix += "_";
  const parts: ProtectedPart[] = [];
  const put = (text: string, block = false) =>
    `${prefix}${parts.push({ text, block }) - 1}\uE001`;
  let masked = "";
  for (let i = 0; i < input.length;) {
    const rest = input.slice(i);
    const lineStart = i === 0 || input[i - 1] === "\n";
    if (lineStart) {
      const end = fenceEnd(input, i);
      if (end > i) {
        masked += put(input.slice(i, end), true);
        i = end;
        continue;
      }
      const line = rest.split("\n", 1)[0];
      // Bare code is accepted too. Ambiguous lines are preserved rather than reformatted.
      if (
        /^[ \t]*(?:(?:const|let|var|function|class|def|async|import|from|return|if|else|elif|for|while|try|catch|except|switch|case|throw|export)\b|[A-Za-z_$][\w.$]*[ \t]*(?:={1,3}(?!=)|!=|<=|>=|\+=|-=|=>))/.test(
          line,
        )
      ) {
        masked += put(line, true);
        i += line.length;
        continue;
      }
    }
    if (input[i] === "`") {
      const ticks = /^`+/.exec(rest)![0];
      const close = input.indexOf(ticks, i + ticks.length);
      if (close >= 0) {
        const end = close + ticks.length;
        masked += put(input.slice(i, end));
        i = end;
        continue;
      }
    }
    if (input[i] === "\\" && (input[i + 1] === "(" || input[i + 1] === "[")) {
      const close = input.indexOf(input[i + 1] === "(" ? "\\)" : "\\]", i + 2);
      if (close >= 0) {
        masked += put(input.slice(i, close + 2));
        i = close + 2;
        continue;
      }
    }
    if (input[i] === "$" && input[i + 1] !== "{") {
      const delimiter = input[i + 1] === "$" ? "$$" : "$";
      const close = input.indexOf(delimiter, i + delimiter.length);
      if (
        close >= 0 &&
        (delimiter === "$$" || !input.slice(i, close).includes("\n"))
      ) {
        const end = close + delimiter.length;
        masked += put(
          input.slice(i, end),
          delimiter === "$$" && input.slice(i, end).includes("\n"),
        );
        i = end;
        continue;
      }
    }
    if (pairs[input[i]]) {
      const end = balancedEnd(input, i);
      if (end > i) {
        const expression = input.slice(i, end);
        masked += put(expression, expression.includes("\n"));
        i = end;
        continue;
      }
      // Incomplete syntax may be intentional while drafting. Keeping the remaining
      // fragment also avoids repeatedly rescanning a long run of unmatched opens.
      masked += put(rest, rest.includes("\n"));
      break;
    }
    const token =
      /^(?:(?:https?:\/\/|ftp:\/\/|file:\/\/|www\.)[^\s<>"'`]+|<\/?[A-Za-z!][^<>\r\n]*>|--[A-Za-z][\w-]*(?:[ \t]+[^\s]+)?)/.exec(
        rest,
      );
    if (token) {
      masked += put(token[0]);
      i += token[0].length;
      continue;
    }
    masked += input[i++];
  }
  const tokenPattern = new RegExp(`${prefix}(\\d+)\uE001`, "g");
  const restore = (value: string) =>
    value.replace(
      tokenPattern,
      (_, index: string) => parts[Number(index)].text,
    );
  const containsBlock = (value: string) =>
    [...value.matchAll(tokenPattern)].some(
      (match) => parts[Number(match[1])].block,
    );
  return { masked, restore, containsBlock };
}

function cleanLine(line: string): string {
  const isHeading = /^[ \t]{0,3}#{1,6}[ \t]+/.test(line);
  const prose = isHeading
    ? line.replace(/^[ \t]{0,3}#{1,6}[ \t]+/, "").replace(/[ \t]+#+[ \t]*$/, "")
    : line;
  return prose
    .replace(/[ \t\u00a0]+/g, " ")
    .trim()
    .replace(/ +([，。！？；：、,.!?;:])/g, "$1")
    .replace(/([，。！？；：、]) +(?=[\u3400-\u9fff])/g, "$1")
    .replace(/([，。！？；：、,;!?])\1+/g, "$1")
    .replace(/[，、]+([。！？；])/g, "$1");
}

/**
 * Conservative, local text cleanup, not an LLM rewrite. Original words are retained.
 * Syntax spans are opaque; only surrounding prose is cleaned. Ellipses, ASCII ::,
 * decimal points and mixed !? emphasis are deliberately not normalized.
 */
export function organizePrompt(
  input: string,
  options: OrganizerOptions = {},
): string {
  if (!input.trim()) return "";
  const { masked, restore, containsBlock } = maskSyntax(input);
  const lines = masked.replace(/\r\n?/g, "\n").split("\n").map(cleanLine);
  if (options.mergeParagraphs === false) {
    return restore(
      lines
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    );
  }
  let result = "";
  let previous = "";
  for (const line of lines) {
    if (!line) continue;
    if (!result) {
      result = line;
      previous = line;
      continue;
    }
    let separator = " ";
    if (containsBlock(previous) || containsBlock(line)) separator = "\n";
    else {
      const before = restore(previous).trimEnd();
      const after = restore(line).trimStart();
      const last = before.at(-1) ?? "";
      const first = after[0] ?? "";
      if (/^[，。！？；：、,.!?;:]/.test(first)) separator = "";
      else if (/[，。！？；：、…]$/.test(last) && /[\u3400-\u9fff]/.test(first))
        separator = "";
      else if (/[\u3400-\u9fff]/.test(last) && /[\u3400-\u9fff]/.test(first))
        separator = "。";
    }
    result += separator + line;
    previous = line;
  }
  return restore(result);
}
