// Parse fenced examples without running their contents. Fragments can be incomplete.
export async function syntaxWarning(text: string) {
  const blocks = [
    ...text.matchAll(
      /^```(js|javascript|tsx?|jsx|typescript)\s*\n([\s\S]*?)^```/gim,
    ),
  ];
  if (!blocks.length) return "";
  const { javascript } = await import("@codemirror/lang-javascript");
  for (const [, language, code] of blocks) {
    const parser = javascript({
      typescript: /^t/i.test(language),
      jsx: /x$/i.test(language),
    }).language.parser;
    let error = false;
    parser.parse(code).iterate({
      enter(node) {
        if (node.type.isError) error = true;
      },
    });
    if (error)
      return (
        "\n\nSyntax check found a possibly incomplete " +
        language +
        " example. Review it before running."
      );
  }
  return "";
}
