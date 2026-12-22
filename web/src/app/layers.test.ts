// The page's layer rule, as the code actually keeps it: lib takes nothing from above, ui takes lib, ui and the one
// shared feature module, a feature takes lib, ui, its own files, other features' pure modules, the page state from app
// and the few feature components shared on purpose, and app composes everything. The documents say it; this test is
// what holds it.

import { describe, expect, it } from "vitest";

const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// A feature component another feature may draw, and why it is shared rather than moved.
const SHARED: { path: string; why: string }[] = [
  { path: "/src/features/agents/SendToAgent", why: "one dialog wherever text goes to an agent" },
  { path: "/src/features/agents/DenySwitch", why: "the deny-prompts switch a start of an agent carries" },
  { path: "/src/features/usage/RetiredNotice", why: "a retired model or mode named wherever one is picked" },
  { path: "/src/features/roster/CollisionMark", why: "the collision mark on a workspace and on a review" },
  { path: "/src/features/recipes/RecipeMark", why: "the recipe's mark beside the recipe it names" },
  { path: "/src/features/recipes/RecipesDialog", why: "the recipes dialog the roster's ⋯ menu opens" },
  { path: "/src/features/review/Hunk", why: "one hunk of a diff, drawn by the Git lens too" },
  { path: "/src/features/repos/PushHeldDialog", why: "the push-held dialog the Git lens opens" },
  { path: "/src/features/updates/Updates", why: "one machine's updates screen, on top of Settings too" },
  { path: "/src/features/roster/MachineMenu", why: "a machine's own ⋯ menu, on its head in the sidebar and on its Fleet card" },
  { path: "/src/features/fleet/LoadList", why: "a machine's workspaces by memory with Sleep and Wake, in the status bar's popup and a Fleet card" },
  { path: "/src/features/ports/PortRow", why: "a listening port with Preview and Stop, in the status bar's popup and the inspector's ports" },
];

// The page state and actions a feature may read from app/: nothing else there.
const APP_MODULES = new Set([
  "/src/app/store", "/src/app/act", "/src/app/current", "/src/app/theme",
  "/src/app/lang", "/src/app/openLens", "/src/app/nextKey", "/src/app/escape", "/src/app/useRail",
]);

// The only feature module ui may take: the type saying what a file open means.
const UI_FEATURE = "/src/features/files/target";

const paths = new Set(Object.keys(sources).map((path) => path.replace(/\.(ts|tsx)$/, "")));

function resolve(file: string, imported: string): string | null {
  let base: string;
  if (imported.startsWith("@/")) base = "/src/" + imported.slice(2);
  else if (imported.startsWith("./") || imported.startsWith("../")) base = dirname(file) + "/" + imported;
  else return null; // a package
  const clean = normalize(base);
  for (const candidate of [clean, clean + "/index"]) {
    if (paths.has(candidate)) return candidate;
  }
  return null; // a stylesheet, a picture or a file the bundler refuses anyway
}

function dirname(path: string): string {
  return path.slice(0, path.lastIndexOf("/"));
}

function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return "/" + parts.join("/");
}

function layer(path: string): string {
  const rel = path.replace(/^\/src\//, "");
  const [first, second] = rel.split("/");
  if (first === "features" && second) return "features/" + second;
  if (first === "lib" || first === "ui" || first === "app") return first;
  return "root";
}

function kind(path: string): "module" | "component" {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return /^[A-Z]/.test(name) ? "component" : "module";
}

const importsOf = (source: string): string[] => [...source.matchAll(/\bfrom\s+["']([^"']+)["']/g)].map((match) => match[1]!);

type Problem = { file: string; imported: string; target: string; why: string };

describe("the page's layers", () => {
  it("points every import down the layers, or at a piece shared on purpose", () => {
    const problems: Problem[] = [];
    const used = new Set<string>();
    for (const [file, source] of Object.entries(sources)) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      const from = layer(file);
      for (const imported of importsOf(source)) {
        const target = resolve(file, imported);
        if (!target) {
          if (imported.startsWith("@/") || imported.startsWith("./") || imported.startsWith("../")) {
            problems.push({ file, imported, target: imported, why: "the import names no source file" });
          }
          continue;
        }
        const to = layer(target);
        const shared = SHARED.some((entry) => entry.path === target);
        if (shared && kind(target) === "component") used.add(target);
        const problem = (why: string) => problems.push({ file, imported, target, why });

        if (from === "lib") {
          if (to !== "lib") problem("lib takes nothing from above itself");
        } else if (from === "ui") {
          if (to !== "lib" && to !== "ui" && target !== UI_FEATURE) {
            problem("ui takes only lib, ui and features/files/target");
          }
        } else if (from.startsWith("features/")) {
          const own = from.slice("features/".length);
          if (to.startsWith("features/")) {
            const other = to.slice("features/".length);
            if (other !== own && kind(target) === "component" && own !== "settings" && !shared) {
              problem(`features take another feature's components only from the list in this test (add ${other}'s piece with its reason, or move it)`);
            }
          } else if (to === "app") {
            if (!APP_MODULES.has(target)) problem("a feature takes from app only the page state: store, act, current, theme, lang, openLens, nextKey, escape");
          } else if (to !== "lib" && to !== "ui") {
            problem("a feature takes only lib, ui, app's state, its own files and other features' modules");
          }
        }
      }
    }
    for (const entry of SHARED) {
      if (!used.has(entry.path)) {
        problems.push({ file: "this test", imported: entry.path, target: entry.path, why: `SHARED lists ${entry.path} (${entry.why}), and no feature draws it any more: drop the entry` });
      }
    }
    expect(problems, problems.map((p) => `${p.file} imports ${p.imported} (${p.target}): ${p.why}`).join("\n")).toEqual([]);
  });
});
