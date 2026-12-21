import { Problem } from "./security.ts";
import { validateText as parseText } from "../../supabase/functions/_shared/text.ts";
export function validateText(name: string, data: Uint8Array) {
  try {
    return parseText(name, data);
  } catch (error) {
    throw new Problem(
      400,
      error instanceof Error ? error.message : "Invalid text file.",
    );
  }
}
