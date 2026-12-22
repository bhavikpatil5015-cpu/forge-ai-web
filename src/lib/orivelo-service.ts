import { events } from "./sse.ts";
import type { Job } from "../server/agent";
export type Progress = {
  stage: string;
  content: string;
  site?: string;
  image?: string;
  steps?: string[];
};
export async function generateText(
  user: string,
  input: Partial<Job>,
  signal: AbortSignal,
  report: (progress: Progress) => void,
) {
  signal = AbortSignal.any([signal, AbortSignal.timeout(165000)]);
  const response = await fetch("/api/run", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "x-forge-user": user },
    body: JSON.stringify({ ...input, request: crypto.randomUUID() }),
  });
  if (!response.ok || !response.body)
    throw Error((await response.json()).error || "Unable to start generation.");
  let content = "",
    stage = "Starting",
    last = 0;
  let site: string | undefined, image: string | undefined;
  const steps: string[] = [];
  for await (const line of events(response.body, signal)) {
    const event = JSON.parse(line);
    if (event.error) throw Error(event.error);
    if (event.stage) {
      stage = event.stage;
      steps.push(stage);
      if (event.site && event.site !== site) {
        site = event.site;
        image = undefined;
      }
      if (event.image) image = event.image;
    }
    if (event.delta) content += event.delta;
    if (event.done && content) return content;
    if (event.stage || Date.now() - last > 48) {
      report({ stage, content, site, image, steps: steps.slice(-12) });
      last = Date.now();
    }
  }
  throw Error("Stream interrupted. Retry the request.");
}
export function upload(
  user: string,
  file: File,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    if (file.size > 65536 || !file.size || !/\.(txt|csv|md)$/i.test(file.name))
      throw Error("Choose TXT, MD or CSV files up to 64 KiB.");
    const req = new XMLHttpRequest();
    req.open("POST", "/api/files");
    req.timeout = 30000;
    req.setRequestHeader("x-forge-user", user);
    req.setRequestHeader("x-filename", encodeURIComponent(file.name));
    const abort = () => req.abort();
    signal.addEventListener("abort", abort, { once: true });
    req.upload.onprogress = (e) =>
      progress(Math.round((100 * e.loaded) / file.size));
    req.onloadend = () => {
      signal.removeEventListener("abort", abort);
      try {
        const data = JSON.parse(req.responseText);
        if (req.status === 200 && data.id) resolve(data.id);
        else reject(Error(data.error || "Upload rejected."));
      } catch {
        reject(Error("Upload interrupted."));
      }
    };
    req.send(file);
  });
}
