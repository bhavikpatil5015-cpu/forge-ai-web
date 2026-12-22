/**
 * Orivelo Cortex — Deterministic Calculation & Mathematical Verification
 *
 * Pure recursive-descent arithmetic evaluator with zero eval/Function usage.
 * Used both to answer direct calculation prompts with zero model calls and
 * to verify arithmetic claims in model-generated responses.
 */

export interface MathResult {
  expression: string;
  value: number;
  formatted: string;
  markdown: string;
}

type Token =
  | { type: "num"; value: number }
  | { type: "op"; value: string }
  | { type: "ident"; value: string }
  | { type: "paren"; value: "(" | ")" }
  | { type: "comma" };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => {
    if (x < 0) throw new Error("Square root of negative number");
    return Math.sqrt(x);
  },
  abs: (x) => Math.abs(x),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  min: (...args) => {
    if (!args.length) throw new Error("min requires arguments");
    return Math.min(...args);
  },
  max: (...args) => {
    if (!args.length) throw new Error("max requires arguments");
    return Math.max(...args);
  },
  pow: (a, b) => Math.pow(a, b),
  log: (x) => {
    if (x <= 0) throw new Error("Logarithm domain error");
    return Math.log10(x);
  },
  ln: (x) => {
    if (x <= 0) throw new Error("Logarithm domain error");
    return Math.log(x);
  },
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
};

export function normalizeNumber(value: number): number {
  if (!Number.isFinite(value)) throw new Error("Non-finite result");
  if (Object.is(value, -0) || Math.abs(value) < 1e-15) return 0;
  return Number(value.toPrecision(12));
}

export function formatNumber(value: number): string {
  const clean = normalizeNumber(value);
  return String(clean);
}

function preprocessExpression(raw: string): string {
  let expr = raw
    .trim()
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/,/g, (m, offset, str) => {
      // Strip thousands separators like 1,000,000 while keeping function commas.
      const before = str[offset - 1];
      const after = str.slice(offset + 1, offset + 4);
      return /\d/.test(before ?? "") && /^\d{3}(?!\d)/.test(after) ? "" : m;
    })
    .replace(/\*\*/g, "^");

  // "15% of 2400" -> "(15/100)*(2400)"
  expr = expr.replace(
    /(\d+(?:\.\d+)?)\s*%\s+of\s+(\(?[^()+\-*/^]+(?:\([^)]*\))?\)?)/gi,
    "($1/100)*($2)",
  );

  // "200 + 15%" or "200 - 15%" -> "200*(1+(15/100))" / "200*(1-(15/100))"
  expr = expr.replace(
    /(\d+(?:\.\d+)?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*%(?!\s*\d)/g,
    "($1*(1$2($3/100)))",
  );

  // Standalone "25%" -> "(25/100)"
  expr = expr.replace(/(\d+(?:\.\d+)?)\s*%(?!\s*\d)/g, "($1/100)");

  return expr;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (tokens.length >= 256) throw new Error("Expression too complex");

    if (/\d/.test(ch) || (ch === "." && /\d/.test(input[i + 1] ?? ""))) {
      const match = input
        .slice(i)
        .match(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i);
      if (!match) throw new Error("Invalid number");
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new Error("Number overflow");
      tokens.push({ type: "num", value });
      i += match[0].length;
      continue;
    }

    if (/[a-z_]/i.test(ch)) {
      const match = input.slice(i).match(/^[a-z_][a-z0-9_]*/i)!;
      tokens.push({ type: "ident", value: match[0].toLowerCase() });
      i += match[0].length;
      continue;
    }

    if ("+-*/%^".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    if (ch === "(" || ch === ")") {
      tokens.push({ type: "paren", value: ch });
      i++;
      continue;
    }

    if (ch === ",") {
      tokens.push({ type: "comma" });
      i++;
      continue;
    }

    throw new Error(`Unsupported token: ${ch}`);
  }
  return tokens;
}

export function evaluateExpression(raw: string): number {
  if (!raw || raw.length > 400) throw new Error("Invalid expression length");
  const expr = preprocessExpression(raw);
  const tokens = tokenize(expr);
  if (!tokens.length) throw new Error("Empty expression");

  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function enter() {
    if (++depth > 64) throw new Error("Expression nesting too deep");
  }
  function leave() {
    depth--;
  }

  function parseExpression(): number {
    enter();
    try {
      let left = parseTerm();
      while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
        const op = (consume() as { value: string }).value;
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    } finally {
      leave();
    }
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      const next = peek();
      if (next?.type === "op" && (next.value === "*" || next.value === "/" || next.value === "%")) {
        consume();
        const right = parsePower();
        if (next.value === "*") left *= right;
        else if (next.value === "/") {
          if (right === 0) throw new Error("Division by zero");
          left /= right;
        } else {
          if (right === 0) throw new Error("Modulo by zero");
          left %= right;
        }
      } else if (
        next?.type === "paren" &&
        next.value === "("
      ) {
        left *= parsePower();
      } else if (next?.type === "ident" && Object.hasOwn(CONSTANTS, next.value)) {
        left *= parsePower();
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    const next = peek();
    if (next?.type === "op" && next.value === "^") {
      consume();
      const exp = parsePower();
      const res = Math.pow(base, exp);
      if (!Number.isFinite(res)) throw new Error("Exponentiation overflow");
      return res;
    }
    return base;
  }

  function parseUnary(): number {
    const next = peek();
    if (next?.type === "op" && (next.value === "+" || next.value === "-")) {
      consume();
      const val = parseUnary();
      return next.value === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = consume();
    if (!tok) throw new Error("Unexpected end of expression");

    if (tok.type === "num") return tok.value;

    if (tok.type === "paren" && tok.value === "(") {
      const val = parseExpression();
      const close = consume();
      if (close?.type !== "paren" || close.value !== ")") {
        throw new Error("Missing closing parenthesis");
      }
      return val;
    }

    if (tok.type === "ident") {
      if (Object.hasOwn(CONSTANTS, tok.value)) {
        return CONSTANTS[tok.value];
      }
      if (Object.hasOwn(FUNCTIONS, tok.value)) {
        const open = consume();
        if (open?.type !== "paren" || open.value !== "(") {
          throw new Error(`Expected '(' after ${tok.value}`);
        }
        const args: number[] = [];
        if (!(peek()?.type === "paren" && (peek() as { value: string }).value === ")")) {
          args.push(parseExpression());
          while (peek()?.type === "comma") {
            consume();
            args.push(parseExpression());
          }
        }
        const close = consume();
        if (close?.type !== "paren" || close.value !== ")") {
          throw new Error(`Expected ')' after arguments to ${tok.value}`);
        }
        return FUNCTIONS[tok.value](...args);
      }
      throw new Error(`Unknown identifier: ${tok.value}`);
    }

    throw new Error("Unexpected token");
  }

  const result = parseExpression();
  if (pos !== tokens.length) throw new Error("Unexpected trailing tokens");
  return normalizeNumber(result);
}

const MATH_LEAD_IN =
  /^(?:what(?:'s| is)\s+|calculate\s+|compute\s+|evaluate\s+|solve\s+|find\s+|how much is\s+)?/i;

export function solveMathPrompt(prompt: string): MathResult | null {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length > 240 || /https?:\/\/|```|\n/.test(trimmed)) {
    return null;
  }

  const candidate = trimmed
    .replace(MATH_LEAD_IN, "")
    .replace(/[?？.=]+$/, "")
    .trim();

  // Must contain at least one digit and one arithmetic operator, percentage, or math function.
  const hasDigit = /\d/.test(candidate);
  const hasMathOp =
    /[+\-*/^×÷%]/.test(candidate) ||
    /\b(?:sqrt|abs|round|floor|ceil|min|max|pow|log|ln|sin|cos|tan)\s*\(/i.test(
      candidate,
    );
  if (!hasDigit || !hasMathOp) return null;

  // Reject prompts with arbitrary non-math words (allow only math identifiers and "of").
  const stripped = candidate
    .replace(
      /\b(?:sqrt|abs|round|floor|ceil|min|max|pow|log|ln|sin|cos|tan|pi|e|of)\b/gi,
      "",
    )
    .replace(/[0-9.,+\-*/^×÷%()\s]/g, "");
  if (stripped.length > 0) return null;

  try {
    const value = evaluateExpression(candidate);
    const formatted = formatNumber(value);
    return {
      expression: candidate,
      value,
      formatted,
      markdown: `**Result:** \`${formatted}\`\n\nComputed deterministically for \`${candidate}\`.`,
    };
  } catch {
    return null;
  }
}

export function verifyMathClaims(text: string): {
  valid: boolean;
  mismatches: string[];
} {
  if (!text || text.length > 24000) return { valid: true, mismatches: [] };

  // Ignore code blocks where `=` is typically variable assignment, not an arithmetic claim.
  const prose = text.replace(/```[\s\S]*?```/g, " ");
  const mismatches: string[] = [];

  // Match explicit "lhs = rhs" arithmetic claims where lhs has an operator/%/function.
  const eqPattern =
    /(?:^|[\s("'])((?:\d+(?:,\d{3})*(?:\.\d+)?|\b(?:sqrt|abs|round|floor|ceil|pow|log|ln|pi|e)\b|\()[0-9.,+\-*/^×÷%()\s\w]*?(?:[+\-*/^×÷%]|\bof\b)[0-9.,+\-*/^×÷%()\s\w]*?)\s*=\s*(-?\d+(?:,\d{3})*(?:\.\d+)?)(?=$|[\s.,;!?)\]"'])/gi;

  for (const match of prose.matchAll(eqPattern)) {
    const lhs = match[1].trim();
    const rhsRaw = match[2].replace(/,/g, "");
    const stated = Number(rhsRaw);
    if (!Number.isFinite(stated) || lhs.length > 120) continue;

    // Skip if lhs looks like an algebraic variable equation (unknown letters).
    const unknownWords = lhs
      .replace(
        /\b(?:sqrt|abs|round|floor|ceil|min|max|pow|log|ln|sin|cos|tan|pi|e|of)\b/gi,
        "",
      )
      .replace(/[0-9.,+\-*/^×÷%()\s]/g, "");
    if (unknownWords.length > 0) continue;

    try {
      const actual = evaluateExpression(lhs);
      const hasDecimal = rhsRaw.includes(".");
      const tolerance = hasDecimal
        ? Math.max(1e-4, Math.abs(actual) * 1e-3)
        : 1e-9;
      if (Math.abs(actual - stated) > tolerance) {
        mismatches.push(`${lhs} = ${formatNumber(actual)} (stated ${rhsRaw})`);
        if (mismatches.length >= 5) break;
      }
    } catch {
      // Ignore unparseable expressions in prose.
    }
  }

  return { valid: mismatches.length === 0, mismatches };
}
