import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createRequire } from "node:module";

function findLockedPackage(packages, parentPath, name) {
  let base = parentPath;
  for (;;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (Object.hasOwn(packages, candidate)) return candidate;
    const marker = base.lastIndexOf("/node_modules/");
    if (marker < 0) {
      if (base) {
        base = "";
        continue;
      }
      return null;
    }
    base = base.slice(0, marker);
  }
}

export async function verifyPackRuntimeDependencyGraph(root, roots = [
  "react", "react-dom", "@fluentui/react-components", "esbuild",
]) {
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
  const packages = lock.packages;
  if (!packages || typeof packages !== "object") throw new Error("The Pack runtime lockfile is invalid.");
  const queue = roots.map((name) => ({ parent: "", name }));
  const verified = new Set();
  while (queue.length) {
    const { parent, name } = queue.pop();
    const packagePath = findLockedPackage(packages, parent, name);
    if (!packagePath) throw new Error(`The Pack runtime lockfile is missing ${name}.`);
    if (verified.has(packagePath)) continue;
    const expected = packages[packagePath];
    if (typeof expected.version !== "string") throw new Error(`The Pack runtime lockfile has no version for ${name}.`);
    const installed = JSON.parse(await readFile(join(root, ...packagePath.split("/"), "package.json"), "utf8"));
    if (installed.name !== name || installed.version !== expected.version) {
      throw new Error(`The Pack runtime dependency does not match the lockfile: ${name}`);
    }
    verified.add(packagePath);
    for (const [dependency, optional] of [
      ...Object.keys(expected.dependencies ?? {}).map((key) => [key, false]),
      ...Object.keys(expected.peerDependencies ?? {}).map((key) => [
        key, expected.peerDependenciesMeta?.[key]?.optional === true,
      ]),
    ]) {
      if (!optional) queue.push({ parent: packagePath, name: dependency });
    }
  }
}

export async function buildPackRuntime(root, output) {
  await verifyPackRuntimeDependencyGraph(root);
  for (const [name, version] of [
    ["react", "19.3.1"],
    ["react-dom", "19.3.1"],
    ["@fluentui/react-components", "9.75.1"],
    ["esbuild", "0.28.2"],
  ]) {
    const metadata = JSON.parse(await readFile(join(root, "node_modules", name, "package.json"), "utf8"));
    if (metadata.version !== version) throw new Error(`The Pack runtime version does not match: ${name}`);
  }
  const directory = join(output, "main", "pack-runtime");
  const require = createRequire(join(root, "package.json"));
  const wrappers = {
    react: ["react", "react/cjs/react.production.js"],
    client: ["react-dom/client", "react-dom/cjs/react-dom-client.production.js"],
    jsx: ["react/jsx-runtime", "react/cjs/react-jsx-runtime.production.js"],
    jsxdev: ["react/jsx-dev-runtime", "react/cjs/react-jsx-dev-runtime.production.js"],
  };
  const result = await build({
    absWorkingDir: root,
    entryPoints: {
      react: "pack-entry:react",
      client: "pack-entry:client",
      jsx: "pack-entry:jsx",
      jsxdev: "pack-entry:jsxdev",
      fluent: "@fluentui/react-components",
    },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "chrome132",
    mainFields: ["browser", "module", "main"],
    conditions: ["browser", "production"],
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "pack-runtime-entries",
      setup(builder) {
        builder.onResolve({ filter: /^pack-entry:/ }, (args) => ({ path: args.path.slice(11), namespace: "pack-entry" }));
        builder.onLoad({ filter: /.*/, namespace: "pack-entry" }, (args) => {
          const [specifier, productionFile] = wrappers[args.path];
          const names = Object.keys(require(join(root, "node_modules", productionFile))).sort();
          return {
            contents: `import value from ${JSON.stringify(specifier)}; export default value; export const { ${names.join(", ")} } = value;`,
            loader: "js",
            resolveDir: root,
          };
        });
      },
    }],
    minify: true,
    outdir: directory,
    write: false,
  });
  await mkdir(directory, { recursive: true });
  for (const file of result.outputFiles) await writeFile(join(directory, basename(file.path)), file.contents);
  return result.outputFiles.map((file) => `dist/main/pack-runtime/${basename(file.path)}`).sort();
}
