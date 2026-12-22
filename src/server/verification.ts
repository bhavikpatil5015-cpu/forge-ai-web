import { z } from "zod";
import { Problem } from "./security.ts";
import { planSchema } from "../lib/planning.ts";
import { verifyMathClaims } from "../lib/math.ts";

const unsupported =
  /\b(?:i|we)(?:['’]ve| have)?\s+(?:successfully\s+)?(?:ran|executed|tested|deployed|edited|created|modified|updated|deleted|installed|browsed|searched|pushed|committed|changed)\b|\b(?:tests?|build|checks?)\s+(?:all\s+)?passed\b|\b(?:files?|website|site|commands?)\s+(?:(?:has|have) been |were |was )?(?:modified|deployed|executed|updated)\b|मैंने.{0,50}(?:कर दिया|चलाया|बदला)|maine.{0,50}(?:kar diya|chalaya)|<\/?(?:think|tool_call)>/iu;

export function verify(
  text: string,
  structured = false,
  plan?: z.infer<typeof planSchema>,
) {
  const reject = () =>
    new Problem(
      502,
      "Could not validate the generated response. Retry with a narrower request.",
    );
  if (!text.trim() || unsupported.test(text)) throw reject();
  try {
    if (structured) {
      const value = JSON.parse(text);
      if (unsupported.test(JSON.stringify(value))) throw reject();
      if (plan) {
        const parsed = planSchema.parse(value);
        if (
          JSON.stringify(parsed.requirements) !==
            JSON.stringify(plan.requirements) ||
          parsed.files.length
        )
          throw reject();
      } else z.record(z.string(), z.unknown()).parse(value);
    }
    for (const m of text.matchAll(/```json\s*([\s\S]*?)```/gi))
      JSON.parse(m[1]);
  } catch {
    throw reject();
  }
  const mathCheck = verifyMathClaims(text);
  if (!mathCheck.valid && structured) throw reject();
  const gaps =
    plan?.requirements.filter((r) => {
      const terms = r.toLowerCase().match(/[\p{L}\p{M}\d]{3,}/gu) ?? [];
      return terms.length && !terms.some((t) => text.toLowerCase().includes(t));
    }) ?? [];
  let output = text;
  if (!mathCheck.valid && !structured) {
    output +=
      "\n\nMath verification note: " + mathCheck.mismatches.join("; ") + ".";
  }
  return gaps.length && !structured
    ? output +
        "\n\nCoverage uncertain for " +
        gaps.length +
        " requirement(s). Review the original request."
    : output;
}
