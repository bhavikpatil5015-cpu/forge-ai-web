export function validateText(name: string, data: Uint8Array) {
  if (
    !/^[\p{L}\p{N}_ -]{1,100}\.(txt|md|csv)$/iu.test(name) ||
    !data.length ||
    data.length > 65536
  )
    throw new Error(
      "Use plain TXT, MD or CSV up to 64 KiB with a simple filename.",
    );
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new Error("Only UTF-8 text is supported.");
  }
  if (
    !text.trim() ||
    /^(#!|MZ|%PDF|PK\x03)|[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g, ""))
  )
    throw new Error("Binary or executable files are not allowed.");
  return text;
}
