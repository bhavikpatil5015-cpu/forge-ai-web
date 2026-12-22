import { evaluateScript } from "./quick";
self.onmessage = async ({ data }) => {
  try {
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
