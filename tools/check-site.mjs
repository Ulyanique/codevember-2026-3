#!/usr/bin/env node
// Fast, dependency-free checks for the static gallery. Run before deploying so a missing day,
// stale gallery manifest, or broken local HTML/CSS asset is caught before it reaches Pages.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const report = (file, message) => errors.push(`${file}: ${message}`);

function arrayFrom(source, name, parse) {
  const match = source.match(new RegExp(`const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;`));
  if (!match) throw new Error(`could not read ${name} from modules/days.js`);
  return parse(match[1]);
}

function checkDays() {
  let prompts, published, explained;
  try {
    const source = read("modules/days.js");
    prompts = arrayFrom(source, "prompts", (body) => [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]));
    published = arrayFrom(source, "published", (body) => [...body.matchAll(/\d+/g)].map((m) => Number(m[0])));
    explained = arrayFrom(source, "explained", (body) => [...body.matchAll(/\d+/g)].map((m) => Number(m[0])));
  } catch (error) {
    report("modules/days.js", error.message);
    return;
  }

  if (!prompts.length) report("modules/days.js", "the prompt list is empty");
  for (const [label, numbers] of [["published", published], ["explained", explained]]) {
    if (new Set(numbers).size !== numbers.length) report("modules/days.js", `${label} contains duplicate day numbers`);
    for (const day of numbers) {
      if (!Number.isInteger(day) || day < 1 || day > prompts.length) report("modules/days.js", `${label} day ${day} is outside 1–${prompts.length}`);
    }
  }

  const dayDirs = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => Number(entry.name));
  for (let day = 1; day <= prompts.length; day++) {
    const dir = String(day);
    if (!dayDirs.includes(day)) report(dir, "missing day directory");
    if (!prompts[day - 1]?.trim()) report("modules/days.js", `day ${day} has no prompt`);
    if (published.includes(day)) {
      for (const file of ["index.html", "main.js", "README.md"]) {
        if (!fs.existsSync(path.join(root, dir, file))) report(`${dir}/${file}`, "required published-day file is missing");
      }
    }
    if (explained.includes(day) && !fs.existsSync(path.join(root, dir, "explainer.html"))) {
      report(`${dir}/explainer.html`, "listed as explained but file is missing");
    }
  }
  for (const day of dayDirs) {
    if (day < 1 || day > prompts.length) report(String(day), `day directory is outside 1–${prompts.length}`);
  }
}

function localTarget(fromFile, rawUrl) {
  const value = rawUrl.trim().replaceAll("&amp;", "&");
  if (!value || value.startsWith("#") || value.includes("${") || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) return null;
  let pathname;
  try {
    pathname = decodeURIComponent(value.split(/[?#]/, 1)[0]);
  } catch {
    return { error: `invalid URL encoding in ${JSON.stringify(rawUrl)}` };
  }
  if (!pathname) return null;
  const target = path.resolve(root, pathname.startsWith("/") ? `.${pathname}` : path.join(path.dirname(fromFile), pathname));
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return { error: `path escapes repository: ${rawUrl}` };
  return { target, display: path.relative(root, target) || "." };
}

function checkReference(file, rawUrl) {
  const resolved = localTarget(file, rawUrl);
  if (!resolved) return;
  if (resolved.error) return report(file, resolved.error);
  const { target, display } = resolved;
  const exists = fs.existsSync(target) || fs.existsSync(`${target}.html`) || fs.existsSync(path.join(target, "index.html"));
  if (!exists) report(file, `local reference does not exist: ${rawUrl} (resolved to ${display})`);
}

function walk(dir, predicate) {
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(rel, predicate));
    else if (predicate(rel)) found.push(rel);
  }
  return found;
}

function checkHtmlAndCss() {
  const htmlFiles = walk(".", (file) => file.endsWith(".html") && !file.startsWith("third_party/"));
  for (const file of htmlFiles) {
    const html = read(file);
    for (const tag of html.matchAll(/<(?:a|area|audio|embed|iframe|img|input|link|script|source|track|video)\b[^>]*>/gi)) {
      for (const attr of tag[0].matchAll(/\b(?:href|src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        checkReference(file, attr[1] ?? attr[2] ?? attr[3] ?? "");
      }
    }
  }

  for (const file of walk(".", (name) => name.endsWith(".css") && !name.startsWith("third_party/"))) {
    const css = read(file);
    for (const url of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]*))\s*\)/gi)) {
      checkReference(file, url[1] ?? url[2] ?? url[3] ?? "");
    }
  }
}

checkDays();
checkHtmlAndCss();
if (errors.length) {
  console.error(`Site checks failed (${errors.length}):\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  process.exitCode = 1;
} else {
  console.log("Site checks passed: day manifest, published content, explainers, and local HTML/CSS references are consistent.");
}
