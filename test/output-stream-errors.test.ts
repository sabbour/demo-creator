import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { registerOutputStreamErrorHandlers } from "../src/main/output-stream-errors.js";

test("closed stdout and stderr pipes do not become uncaught errors", () => {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  registerOutputStreamErrorHandlers([stdout, stderr]);

  assert.doesNotThrow(() => stdout.emit("error", Object.assign(new Error("write EPIPE"), {
    code: "EPIPE",
    syscall: "write"
  })));
  assert.doesNotThrow(() => stderr.emit("error", Object.assign(new Error("write EPIPE"), {
    code: "EPIPE",
    syscall: "write"
  })));
});

test("stdout and stderr errors other than EPIPE remain uncaught", () => {
  for (const stream of [new EventEmitter(), new EventEmitter()]) {
    registerOutputStreamErrorHandlers([stream]);
    const error = Object.assign(new Error("invalid argument"), {
      code: "EINVAL",
      syscall: "write"
    });

    assert.throws(() => stream.emit("error", error), (thrown) => thrown === error);
  }
});
