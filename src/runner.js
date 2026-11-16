import Docker from "dockerode";

const config = {
  image: process.env.RUNNER_IMAGE || "rustlit-runner:latest",
  runtime: process.env.RUNNER_RUNTIME || undefined,
  memoryBytes: Number(process.env.RUNNER_MEMORY_MB || 512) * 1024 * 1024,
  nanoCpus: Number(process.env.RUNNER_CPUS || 1) * 1e9,
  pidsLimit: Number(process.env.RUNNER_PIDS_LIMIT || 256),
  timeoutMs: Number(process.env.RUNNER_TIMEOUT_SECONDS || 300) * 1000,
  maxConcurrent: Number(process.env.RUNNER_MAX_CONCURRENT || 4),
  scratchMb: Number(process.env.RUNNER_SCRATCH_MB || 128),
  outputLimitBytes: Number(process.env.RUNNER_OUTPUT_LIMIT_MB || 5) * 1024 * 1024,
};

const RUN_LABEL = "rustlit.run";
const MAX_CODE_BYTES = 100_000;
const MAX_PENDING_INPUT_BYTES = 1024 * 1024;

const docker = new Docker();
const activeRuns = new Set();

export async function startRun(code, { cols, rows, onData, onExit }) {
  if (Buffer.byteLength(code) > MAX_CODE_BYTES) {
    throw new Error(`Code is too large to run (limit ${MAX_CODE_BYTES / 1000} KB).`);
  }
  if (code.includes("\0")) {
    throw new Error("Code contains a NUL character.");
  }
  if (activeRuns.size >= config.maxConcurrent) {
    throw new Error("The server is busy running other programs. Try again shortly.");
  }

  const run = { container: null, stream: null, finished: false, reason: undefined, outputBytes: 0 };
  activeRuns.add(run);

  const finish = (exitCode) => {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(run.timer);
    activeRuns.delete(run);
    onExit({ exitCode, reason: run.reason });
  };

  const stop = (reason) => {
    if (run.finished || run.reason) return;
    run.reason = reason;
    run.container.kill().catch(() => {});
  };

  try {
    run.container = await docker.createContainer({
      Image: config.image,
      Env: [`RUSTLIT_CODE=${code}`],
      Tty: true,
      OpenStdin: true,
      StdinOnce: false,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      NetworkDisabled: true,
      Labels: { [RUN_LABEL]: "1" },
      HostConfig: {
        AutoRemove: true,
        NetworkMode: "none",
        ReadonlyRootfs: true,
        Tmpfs: { "/tmp": `rw,exec,nosuid,nodev,size=${config.scratchMb}m` },
        ShmSize: 16 * 1024 * 1024,
        Memory: config.memoryBytes,
        MemorySwap: config.memoryBytes,
        NanoCpus: config.nanoCpus,
        PidsLimit: config.pidsLimit,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        Runtime: config.runtime,
      },
    });

    run.stream = await run.container.attach({
      stream: true,
      stdin: true,
      stdout: true,
      stderr: true,
      hijack: true,
    });
    run.stream.on("data", (chunk) => {
      if (run.reason) return;
      run.outputBytes += chunk.length;
      if (run.outputBytes > config.outputLimitBytes) {
        stop(`Output limit of ${config.outputLimitBytes / 1024 / 1024} MB reached`);
        return;
      }
      onData(chunk);
    });

    const exited = run.container.wait({ condition: "next-exit" });
    await run.container.start();
    resize(run, cols, rows);

    run.timer = setTimeout(() => {
      stop(`Time limit of ${config.timeoutMs / 1000}s reached`);
    }, config.timeoutMs);

    exited
      .then((result) => finish(result.StatusCode))
      .catch(() => finish(null));
  } catch (error) {
    activeRuns.delete(run);
    run.finished = true;
    if (run.container) run.container.remove({ force: true }).catch(() => {});
    console.error("Failed to start run:", error.message);
    throw new Error(describeDockerError(error));
  }

  return {
    write(data) {
      if (run.finished || !run.stream) return;
      if (run.stream.writableLength > MAX_PENDING_INPUT_BYTES) return;
      run.stream.write(data);
    },
    resize(newCols, newRows) {
      resize(run, newCols, newRows);
    },
    kill(reason = "Stopped") {
      stop(reason);
    },
  };
}

function resize(run, cols, rows) {
  const w = Math.floor(cols);
  const h = Math.floor(rows);
  if (run.finished || !(w > 0 && w <= 1000 && h > 0 && h <= 1000)) return;
  run.container.resize({ w, h }).catch(() => {});
}

function describeDockerError(error) {
  if (error.syscall === "connect") {
    return "Code execution is unavailable: the server cannot reach Docker.";
  }
  if (error.statusCode === 404) {
    return `Code execution is unavailable: runner image "${config.image}" is not built.`;
  }
  return "Could not start the program. Please try again.";
}

export function killAllRuns() {
  for (const run of activeRuns) {
    run.reason = "Server shutting down";
    run.container?.kill().catch(() => {});
  }
}

export async function checkRunnerSetup() {
  try {
    await docker.ping();
  } catch (error) {
    console.warn(`[runner] Docker is not reachable (${error.message}); Run will fail.`);
    return;
  }
  try {
    const leftovers = await docker.listContainers({
      all: true,
      filters: { label: [RUN_LABEL] },
    });
    await Promise.all(
      leftovers.map((info) =>
        docker.getContainer(info.Id).remove({ force: true }).catch(() => {}),
      ),
    );
    if (leftovers.length) console.log(`[runner] Removed ${leftovers.length} stale container(s)`);
  } catch (error) {
    console.warn(`[runner] Could not clean up old containers: ${error.message}`);
  }
  try {
    await docker.getImage(config.image).inspect();
  } catch {
    console.warn(
      `[runner] Image "${config.image}" not found. Build it with: docker build -t ${config.image} runner/`,
    );
  }
}
