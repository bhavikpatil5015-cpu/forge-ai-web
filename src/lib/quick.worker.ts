import { evaluateScript } from "./quick";
self.onmessage = async ({ data }) => {
  try {
    if (/\.ts$/i.test(data.path)) {
      const { transform } = await import("sucrase");
      try {
        data.content = transform(data.content, {
          transforms: ["typescript"],
        }).code;
      } catch {
        self.postMessage({ failure: "TypeScript transpilation failed" });
        return;
      }
    }
    const result = await evaluateScript(
      data.content,
      data.path,
      data.stdin,
      (channel, line) => self.postMessage({ channel, line }),
    );
    self.postMessage({ result });
  } catch {
    self.postMessage({ failure: "Sandbox initialization or resource failure" });
  }
};
