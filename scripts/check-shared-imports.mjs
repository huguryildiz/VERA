// Check shared imports after resolving Vite's @ alias and relative paths.
import { parse } from "@babel/parser";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

function violations(file, code) {
  const errors = [];
  const globalShared = file.startsWith("src/shared/");
  const ast = parse(code, {
    sourceType: "unambiguous",
    plugins: /\.[cm]?ts$/.test(file) ? ["typescript"] : ["jsx", "typescript"],
    createImportExpressions: true,
  });

  function check(source, line) {
    // Unknown runtime paths need an explicit map of literal imports.
    const spec = source?.type === "StringLiteral" ? source.value
      : source?.type === "TemplateLiteral" && !source.expressions.length
        ? source.quasis[0].value.cooked : null;
    if (spec == null) {
      errors.push(`${file}:${line} computed import`);
      return;
    }

    const id = spec.split(/[?#]/)[0];
    const target = id.startsWith("@/") ? path.posix.join("src", id.slice(2))
      : id.startsWith(".") ? path.posix.join(path.posix.dirname(file), id)
      : path.posix.normalize(id.replace(/^\//, ""));
    // The demo entry screen already reads the public auth context.
    if (file === "src/shared/ui/DemoAdminLoader.jsx" && spec === "@/auth") return;

    // Area shared code can use its own utilities, but never a feature page.
    if (/^src\/[^/]+\/features(?:\/|$)/.test(target) ||
        (globalShared && /^src\/(admin|auth|jury|landing)(?:\/|$)/.test(target))) {
      errors.push(`${file}:${line} imports ${spec}`);
    }
  }

  // Inspect syntax nodes so comments and example strings cannot trigger the rule.
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (["ImportDeclaration", "ImportExpression", "ExportAllDeclaration",
         "ExportNamedDeclaration", "TSImportType"].includes(node.type)) {
      const source = node.source ?? node.argument;
      if (source) check(source, node.loc.start.line);
    }
    if (node.type === "TSExternalModuleReference") check(node.expression, node.loc.start.line);
    if (node.type === "CallExpression") {
      const callee = node.callee;
      if (callee.name === "require") check(node.arguments[0], node.loc.start.line);
      // Globs can cross feature boundaries even when their prefix is shared.
      if (callee.object?.type === "MetaProperty" && callee.property?.name === "glob") {
        errors.push(`${file}:${node.loc.start.line} import.meta.glob`);
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(ast.program);
  return errors;
}

const example = "src/shared/ui/example.jsx";
assert.deepEqual(violations("src/admin/shared/a.js", 'import "@/admin/utils/persist"'), []);
for (const code of [
  'import x from "@/jury/shared/x"',
  'export * from "../../admin/features/x"',
  'import(`@/landing/x`)',
  'import(name)',
  'import.meta.glob("../../*/features/*.jsx")',
  'require("/src/auth/login")',
]) assert.equal(violations(example, code).length, 1, code);
assert.equal(violations("src/admin/shared/a.js", 'import("../features/x")').length, 1);
assert.deepEqual(violations(example, `
  import "@/shared/api/admin/projects";
  export { x } from "../api/admin/x";
  import("@/shared/api");
  // import "@/admin/features/example"
`), []);

const errors = [];
for (const name of readdirSync("src", { recursive: true })) {
  const file = "src/" + name.replaceAll("\\", "/");
  if (!/^src\/(?:[^/]+\/)?shared\/.*\.[cm]?[jt]sx?$/.test(file)) continue;
  if (/\/__tests__\/|\.(test|spec)\./.test(file)) continue;
  errors.push(...violations(file, readFileSync(file, "utf8")));
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
