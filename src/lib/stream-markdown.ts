/**
 * Orivelo AI — Incremental Markdown Block Splitter & Incomplete-Chunk Guard
 *
 * Keeps streaming Markdown smooth and flicker-free by:
 * 1. Splitting completed top-level blocks from the single active trailing block
 *    so React.memo skips re-parsing/re-rendering finished paragraphs, tables,
 *    lists, math blocks, and code blocks.
 * 2. Safely closing incomplete trailing delimiters (fenced code blocks, inline
 *    code, display math) during active streaming so formatting never breaks or
 *    jumps around as partial chunks arrive.
 */

export interface MarkdownSplit {
  stableBlocks: string[];
  activeBlock: string;
}

/**
 * Splits a Markdown string into stable completed blocks and one active trailing
 * block while respecting fenced code blocks, display math ($$), and tables.
 */
export function splitMarkdownBlocks(source: string): MarkdownSplit {
  if (!source) return { stableBlocks: [], activeBlock: "" };

  const lines = source.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fenceMarker: string | null = null;
  let inMath = false;

  const flush = () => {
    if (current.length) {
      blocks.push(current.join("\n"));
      current = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();

    if (fenceMarker) {
      current.push(line);
      if (trimmed.startsWith(fenceMarker) && /^(`{3,}|~{3,})\s*$/.test(trimmed)) {
        fenceMarker = null;
      }
      continue;
    }

    // Track display math blocks delimited by $$ on standalone lines.
    if (/^\$\$\s*$/.test(trimmed)) {
      current.push(line);
      inMath = !inMath;
      continue;
    }
    if (inMath) {
      current.push(line);
      continue;
    }

    // Opening a fenced code block.
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (current.length && current[current.length - 1].trim() === "") {
        flush();
      }
      fenceMarker = fenceMatch[1].slice(0, 3);
      current.push(line);
      continue;
    }

    // Blank line splits top-level blocks outside fences/math.
    if (line.trim() === "") {
      current.push(line);
      flush();
      continue;
    }

    current.push(line);
  }

  flush();

  if (blocks.length === 0) {
    return { stableBlocks: [], activeBlock: "" };
  }
  if (blocks.length === 1) {
    return { stableBlocks: [], activeBlock: blocks[0] };
  }
  return {
    stableBlocks: blocks.slice(0, -1),
    activeBlock: blocks[blocks.length - 1],
  };
}

/**
 * Safely closes incomplete trailing Markdown syntax for visual stability while
 * a block is actively streaming. Does NOT mutate persisted message content.
 */
export function closeIncompleteMarkdown(chunk: string): string {
  if (!chunk) return "";

  const lines = chunk.split("\n");
  let fenceChar: "`" | "~" | null = null;
  let mathOpen = false;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      const closeRe = fenceChar === "`" ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
      if (closeRe.test(trimmed)) fenceChar = null;
      continue;
    }
    if (/^\$\$\s*$/.test(trimmed)) {
      mathOpen = !mathOpen;
      continue;
    }
    if (trimmed.startsWith("```")) {
      fenceChar = "`";
    } else if (trimmed.startsWith("~~~")) {
      fenceChar = "~";
    }
  }

  if (fenceChar) {
    return `${chunk}\n${fenceChar.repeat(3)}`;
  }

  if (mathOpen) {
    return `${chunk}\n$$`;
  }

  // Only inspect inline delimiters on the last line when outside fences/math.
  const lastNl = chunk.lastIndexOf("\n");
  const tail = lastNl >= 0 ? chunk.slice(lastNl + 1) : chunk;
  const ticks = (tail.match(/`/g) ?? []).length;
  if (ticks % 2 === 1) {
    return `${chunk}\``;
  }

  // Avoid flashing raw trailing bold delimiter like "**hello" before closing "**".
  const boldCount = (tail.match(/\*\*/g) ?? []).length;
  if (boldCount % 2 === 1 && !tail.endsWith("**")) {
    return `${chunk}**`;
  }

  return chunk;
}
