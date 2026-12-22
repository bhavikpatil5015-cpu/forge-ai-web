import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import type { ExecutionResult } from "../server/execution-runtime.ts";

// Worker only. No imports, filesystem, host object references or network bindings.
export async function evaluateScript(
  code: string,
  path: string,
  stdin: string,
  emit: (channel: string, line: string) => void,
): Promise<ExecutionResult> {
  const start = performance.now();
  const mod = await newQuickJSWASMModuleFromVariant(variant);
  const vm = mod.newContext();
  const result: ExecutionResult = {
    stdout: "",
    stderr: "",
    exitCode: 0,
    durationMs: 0,
    truncated: false,
  };
  let remaining = 65536,
    lines = 0;
  const deadline = performance.now() + 1500;
  vm.runtime.setMemoryLimit(16 * 1024 * 1024);
  vm.runtime.setMaxStackSize(256 * 1024);
  vm.runtime.setInterruptHandler(() => performance.now() > deadline);
  function print(channel: "stdout" | "stderr", text: string) {
    if (remaining <= 0 || ++lines > 500) {
      result.truncated = true;
      return;
    }
    const bytes = new TextEncoder().encode(text + "\n");
    const line = new TextDecoder().decode(bytes.subarray(0, remaining));
    remaining -= bytes.length;
    if (remaining < 0) result.truncated = true;
    result[channel] += line;
    emit(channel, line);
  }
  try {
    for (const channel of ["stdout", "stderr"] as const) {
      const fn = vm.newFunction(channel, (value) => {
        if (
          value &&
          remaining > 0 &&
          lines <= 500 &&
          vm.typeof(value) === "string"
        )
          print(channel, vm.getString(value));
      });
      vm.setProp(vm.global, channel, fn);
      fn.dispose();
    }
    const init = vm.evalCode(
      "globalThis.stdin=" +
        JSON.stringify(stdin) +
        ';globalThis.console={log:(...args)=>stdout(args.join(" ")),warn:(...args)=>stderr(args.join(" ")),error:(...args)=>stderr(args.join(" "))}',
    );
    vm.unwrapResult(init).dispose();
    const r = vm.evalCode(code, path, { type: "global" });
    if (r.error) {
      result.exitCode = 1;
      try {
        print("stderr", vm.getString(r.error));
        const stack = vm.getProp(r.error, "stack");
        try {
          if (vm.typeof(stack) === "string")
            print("stderr", vm.getString(stack));
        } finally {
          stack.dispose();
        }
      } finally {
        r.error.dispose();
      }
    } else {
      r.value.dispose();
    }
    return result;
  } finally {
    result.durationMs = Math.round(performance.now() - start);
    vm.dispose();
  }
}
