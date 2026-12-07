// The listing and the menu's commands, run for real on this system in a scratch folder:
// sh on macOS and Linux (and over hc on another machine), PowerShell on Windows, as the
// mod runs them on each. Open, Reveal and the Trash need a desktop: windows.test.mjs
// checks their form.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands } from "../mods/cria-files-extended/platform.js";
import { listCommand, parseListing, PER_FOLDER, statusArgs, gitMarks } from "../mods/cria-files-extended/listing.js";
import { REPO, parseRepo, repoCommand } from "../mods/cria-files-extended/git-repo.js";
import { terminalEditor } from "../mods/cria-files-extended/editor-command.js";

const PLATFORM = { darwin: "macos", win32: "windows" }[process.platform] ?? process.platform; // as Herdr's window().platform
const C = commands(PLATFORM, new Set());
const posix = { skip: PLATFORM === "windows" && "no sh on Herdr's Windows PATH" }, windows = { skip: PLATFORM !== "windows" };
const run = ([program, args], options) => spawnSync(program, args, { encoding: "utf8", timeout: 60000, ...options });
// Every scratch folder lives under one, removed after the tests.
const ROOT = mkdtempSync(join(tmpdir(), "cria-files-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const scratch = (prefix = "cria files ") => mkdtempSync(join(ROOT, prefix));
// The panel joins paths with "/" on every system.
const at = (...parts) => parts.join("/");

function list(path) {
  const r = run(listCommand(path, PLATFORM));
  assert.equal(r.status, 0, r.stderr);
  return parseListing(r.stdout, PLATFORM).sort((a, b) => (a.name < b.name ? -1 : 1));
}

test("listing: files, folders and dotfiles, without .git, names whole", () => {
  const dir = scratch();
  for (const name of [".git", "src", "..dots"]) mkdirSync(join(dir, name));
  for (const name of ["a b.txt", ".env", "it's $(x).md", "..x", "café.md"]) writeFileSync(join(dir, name), "");
  assert.deepEqual(list(dir), [
    { name: "..dots", dir: true }, { name: "..x", dir: false }, { name: ".env", dir: false }, { name: "a b.txt", dir: false },
    { name: "café.md", dir: false }, { name: "it's $(x).md", dir: false }, { name: "src", dir: true },
  ]);
});

test("listing: an empty folder lists nothing", () => {
  assert.deepEqual(list(scratch()), []);
});

test("listing: stops one past the panel's limit, so the panel can say the list is cut", () => {
  const dir = scratch();
  for (let i = 0; i < PER_FOLDER + 20; i++) writeFileSync(join(dir, `f${i}`), "");
  assert.equal(list(dir).length, PER_FOLDER + 1);
});

test("listing: a folder that is gone fails", () => {
  const r = run(listCommand(at(scratch(), "gone"), PLATFORM));
  assert.notEqual(r.status, 0);
});

test("listing: a link to a folder is a folder, a dangling link a file", posix, () => {
  const dir = scratch();
  mkdirSync(join(dir, "real"));
  symlinkSync(join(dir, "real"), join(dir, "linked"));
  symlinkSync(join(dir, "nowhere"), join(dir, "dangling"));
  assert.deepEqual(list(dir), [{ name: "dangling", dir: false }, { name: "linked", dir: true }, { name: "real", dir: true }]);
});

test("listing: a junction to a folder is a folder, a dangling one a file", windows, () => {
  const dir = scratch();
  mkdirSync(join(dir, "real"));
  mkdirSync(join(dir, "gone"));
  symlinkSync(join(dir, "real"), join(dir, "linked"), "junction");
  symlinkSync(join(dir, "gone"), join(dir, "dangling"), "junction");
  rmSync(join(dir, "gone"), { recursive: true });
  assert.deepEqual(list(dir), [{ name: "dangling", dir: false }, { name: "linked", dir: true }, { name: "real", dir: true }]);
});

test("new file and new folder, and neither replaces what is there", () => {
  const dir = scratch();
  assert.equal(run(C.newFile(at(dir, "a.txt"))).status, 0);
  assert.equal(run(C.newFolder(at(dir, "src"))).status, 0);
  assert.deepEqual(readdirSync(dir).sort(), ["a.txt", "src"]);
  writeFileSync(join(dir, "a.txt"), "kept");
  assert.notEqual(run(C.newFile(at(dir, "a.txt"))).status, 0);
  assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "kept");
  assert.notEqual(run(C.newFolder(at(dir, "src"))).status, 0);
  assert.notEqual(run(C.newFolder(at(dir, "a.txt"))).status, 0);
});

test("rename: refuses a name that is taken, and says so", () => {
  const dir = scratch();
  writeFileSync(join(dir, "a.txt"), "a");
  writeFileSync(join(dir, "b.txt"), "b");
  const r = run(C.rename(at(dir, "a.txt"), at(dir, "b.txt"), false));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already exists/);
  assert.equal(readFileSync(join(dir, "b.txt"), "utf8"), "b");
  assert.equal(run(C.rename(at(dir, "a.txt"), at(dir, "c.txt"), false)).status, 0);
  assert.deepEqual(readdirSync(dir).sort(), ["b.txt", "c.txt"]);
});

test("rename: on a disk that keeps case apart, A.txt is another item and stays", posix, (t) => {
  const dir = scratch();
  writeFileSync(join(dir, "a.txt"), "a");
  if (existsSync(join(dir, "A.txt"))) return t.skip("this disk ignores case");
  writeFileSync(join(dir, "A.txt"), "A");
  const r = run(C.rename(at(dir, "a.txt"), at(dir, "A.txt"), true));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already exists/);
  assert.equal(readFileSync(join(dir, "A.txt"), "utf8"), "A");
});

test("rename: a change of case alone, for a file and a folder", () => {
  const dir = scratch();
  writeFileSync(join(dir, "a.txt"), "");
  mkdirSync(join(dir, "src"));
  assert.equal(run(C.rename(at(dir, "a.txt"), at(dir, "A.txt"), true)).status, 0);
  assert.equal(run(C.rename(at(dir, "src"), at(dir, "Src"), true)).status, 0);
  assert.deepEqual(readdirSync(dir).sort(), ["A.txt", "Src"]);
});

test("copy a folder whole, move it, then delete it", () => {
  const dir = scratch();
  mkdirSync(join(dir, "src", "deep"), { recursive: true });
  writeFileSync(join(dir, "src", "deep", "a.txt"), "a");
  mkdirSync(join(dir, "into"));
  assert.equal(run(C.copy(at(dir, "src"), at(dir, "src copy"))).status, 0);
  assert.equal(readFileSync(join(dir, "src copy", "deep", "a.txt"), "utf8"), "a");
  assert.equal(run(C.move(at(dir, "src copy"), at(dir, "into", "src"))).status, 0);
  assert.ok(existsSync(join(dir, "into", "src", "deep", "a.txt")));
  assert.equal(run(C.remove(at(dir, "into"))).status, 0);
  assert.deepEqual(readdirSync(dir), ["src"]);
});

test("paste and duplicate never replace what is there, whatever its case", () => {
  const dir = scratch();
  mkdirSync(join(dir, "into", "src"), { recursive: true });
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.txt"), "moved");
  writeFileSync(join(dir, "README.md"), "kept");
  writeFileSync(join(dir, "readme.md.new"), "new");
  for (const command of [C.copy, C.move]) {
    const r = run(command(at(dir, "readme.md.new"), at(dir, "README.md")));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /already exists/);
    assert.equal(readFileSync(join(dir, "README.md"), "utf8"), "kept");
    // A folder onto a folder: not put inside it.
    assert.notEqual(run(command(at(dir, "src"), at(dir, "into", "src"))).status, 0);
    assert.deepEqual(readdirSync(join(dir, "into", "src")), []);
  }
  if (PLATFORM !== "linux") {
    // macOS and Windows disks ignore case: readme.md is README.md.
    writeFileSync(join(dir, "other.md"), "other");
    assert.notEqual(run(C.copy(at(dir, "other.md"), at(dir, "readme.md"))).status, 0);
    assert.equal(readFileSync(join(dir, "README.md"), "utf8"), "kept");
  }
});

test("delete: a junction goes, the folder it points to stays whole", windows, () => {
  const dir = scratch();
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "keep.txt"), "kept");
  mkdirSync(join(dir, "proj", "deep"), { recursive: true });
  symlinkSync(join(dir, "data"), join(dir, "proj", "shared"), "junction");
  symlinkSync(join(dir, "data"), join(dir, "proj", "deep", "shared"), "junction");
  symlinkSync(join(dir, "data"), join(dir, "link"), "junction");
  const r = run(C.remove(at(dir, "link")));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(dir, "link")));
  assert.equal(readFileSync(join(dir, "data", "keep.txt"), "utf8"), "kept");
  const s = run(C.remove(at(dir, "proj")));
  assert.equal(s.status, 0, s.stderr);
  assert.ok(!existsSync(join(dir, "proj")));
  assert.equal(readFileSync(join(dir, "data", "keep.txt"), "utf8"), "kept");
});

test("a name ending in a dot or space is refused on Windows, which would act on its sibling", windows, () => {
  const dir = scratch();
  mkdirSync(join(dir, "config"));
  writeFileSync(join(dir, "config", "keep.txt"), "kept");
  for (const name of ["config.", "config "]) {
    for (const [action, command] of [["remove", C.remove(at(dir, name))], ["trash", C.trash(at(dir, name))],
      ["move", C.move(at(dir, name), at(dir, "elsewhere"))], ["rename", C.rename(at(dir, name), at(dir, "renamed"), false)]]) {
      const r = run(command);
      assert.notEqual(r.status, 0, `${action} ${JSON.stringify(name)}`);
      assert.match(r.stderr, /ends in a dot or a space/, action);
    }
  }
  assert.equal(readFileSync(join(dir, "config", "keep.txt"), "utf8"), "kept");
});

test("PowerShell gets a value whole, however hostile", windows, () => {
  const dir = scratch(), name = "it's '; Remove-Item x; ' $(y) `n.txt";
  assert.equal(run(C.newFile(at(dir, name))).status, 0);
  assert.deepEqual(readdirSync(dir), [name]);
});

test("a failed PowerShell command reports one line", windows, () => {
  const r = run(C.remove(at(scratch(), "gone")));
  assert.notEqual(r.status, 0);
  assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr);
});

// A stand-in editor that records the file it was given, in a folder with a space.
function fakeEditor() {
  const dir = scratch("cria editor "), bin = join(dir, "Program Files");
  mkdirSync(bin);
  const program = join(bin, "ed.cmd"), out = join(dir, "opened.txt");
  writeFileSync(program, `@echo %~1>"${out}"\r\n`);
  return { program, out };
}

// Windows creates the file before echo writes into it, and may hold it while writing: wait for the text.
async function opened(out) {
  const text = () => { try { return readFileSync(out, "utf8").trim(); } catch { return ""; } };
  for (let i = 0; i < 100 && !text(); i++) await new Promise((done) => setTimeout(done, 100));
  return text();
}

for (const [form, value] of [["quoted", (p) => `"${p}" --wait`], ["unquoted", (p) => `${p} --wait`], ["with no flag", (p) => p]]) {
  test(`editor: a program path with spaces, ${form}`, windows, async () => {
    const { program, out } = fakeEditor();
    const r = run(C.editor("C:/some dir/a.md"), { env: { ...process.env, VISUAL: value(program), EDITOR: "" } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(await opened(out), "C:\\some dir\\a.md");
  });
}

test("editor: a path holding a double quote is refused, never split into the editor's arguments", windows, () => {
  const { program, out } = fakeEditor();
  const r = run(C.editor('C:/a" & calc & "b.md'), { env: { ...process.env, VISUAL: program, EDITOR: "" } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /double quote/);
  assert.ok(!existsSync(out));
});

// A stand-in program that records its arguments. No space in its path: $EDITOR is split into words.
function fakePosix(name) {
  const dir = scratch("cria-editor-"), program = join(dir, name), out = join(dir, "opened.txt");
  writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$@" > "${out}"\n`);
  chmodSync(program, 0o755);
  return { dir, program, out };
}

// HOME is an empty folder: the login shell reads no profile of the person running the tests.
const editorRun = (file, env) => run(C.editor(file), { env: { ...process.env, HOME: scratch("home-"), SHELL: "/bin/sh", VISUAL: "", EDITOR: "", ...env } });

test("editor: $VISUAL without its wait flags, the file whole", posix, () => {
  const { program, out } = fakePosix("ed"), file = "/some dir/$(touch pwned) it's.md";
  const r = editorRun(file, { VISUAL: `${program} --wait -x * -w` });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readFileSync(out, "utf8").trim().split("\n"), ["-x", "*", file]);
});

test("editor: $EDITOR when $VISUAL is empty", posix, () => {
  const { program, out } = fakePosix("ed");
  assert.equal(editorRun("/a.md", { EDITOR: program }).status, 0);
  assert.equal(readFileSync(out, "utf8").trim(), "/a.md");
});

test("editor: a text editor when neither is set, never the default app, which runs scripts", posix, () => {
  const open = fakePosix("open"), xdg = fakePosix("xdg-open");
  const r = editorRun("/a.command", { PATH: `${open.dir}:${xdg.dir}:${process.env.PATH}` });
  assert.ok(!existsSync(xdg.out), "xdg-open ran");
  if (PLATFORM === "macos") {
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readFileSync(open.out, "utf8").trim().split("\n"), ["-t", "/a.command"]);
  } else {
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Set \$VISUAL or \$EDITOR/);
    assert.ok(!existsSync(open.out), "open ran");
  }
});

test("editor: a program that isn't there fails, for the toast", posix, () => {
  const r = editorRun("/a.md", { VISUAL: "/no/such/editor" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no\/such\/editor/);
});

test("editor: a terminal editor comes back for a Herdr tab, without its wait flags", posix, () => {
  const r = editorRun("/a.md", { VISUAL: "/usr/bin/nvim --wait -p" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(terminalEditor(r.stdout), ["/usr/bin/nvim", "-p"]);
  assert.deepEqual(terminalEditor(editorRun("/a.md", { EDITOR: "emacs -nw" }).stdout), ["emacs", "-nw"]);
  assert.equal(terminalEditor(editorRun("/a.md", { EDITOR: "/no/such/emacs" }).stdout), null, "a graphical Emacs");
});

test("editor: a profile's greeting on stdout doesn't become part of $EDITOR", posix, () => {
  const { program, out } = fakePosix("ed"), home = scratch("home-");
  writeFileSync(join(home, ".profile"), `echo Welcome back\nexport VISUAL='${program} --wait'\n`);
  const r = editorRun("/a.md", { HOME: home });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(out, "utf8").trim(), "/a.md");
});

// git with none of the person's settings, and a name for commits.
const hasGit = spawnSync("git", ["--version"]).status === 0;
const gitOnly = { skip: (PLATFORM === "windows" || !hasGit) && "needs git, and sh for the filter" };
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd, ...args) => run(["git", args], { cwd, env: GIT_ENV });
const gitOk = (cwd, ...args) => { const r = git(cwd, ...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };

// A repository whose own settings run a program on a tracked file whose timestamp moved,
// as a downloaded folder with its own .git can: `marker` appears when the program runs.
function armed(dir, marker) {
  mkdirSync(dir);
  gitOk(dir, "init", "-q");
  writeFileSync(join(dir, "a.txt"), "a\n");
  gitOk(dir, "add", "a.txt");
  gitOk(dir, "commit", "-qm", "a");
  gitOk(dir, "config", "filter.x.clean", `touch '${marker}'; cat`);
  writeFileSync(join(dir, ".git", "info", "attributes"), "* filter=x\n");
  utimesSync(join(dir, "a.txt"), new Date(2000, 0, 1), new Date(2000, 0, 1));
}

test("git marks: finding the repository runs none of the programs its settings name", gitOnly, () => {
  const top = join(scratch(), "repo"), marker = join(scratch(), "ran");
  armed(top, marker);
  const found = git(join(top), ...REPO);
  assert.equal(found.status, 0, found.stderr);
  assert.deepEqual(parseRepo(found.stdout), { gitDir: `${realpathSync(top)}/.git`, top: realpathSync(top) });
  assert.ok(!existsSync(marker), "rev-parse ran the filter");
  git(top, "status", "--porcelain");
  assert.ok(existsSync(marker), "plain git status should run it: the repository isn't armed");
});

test("git marks: status in a trusted repository leaves a submodule's own settings alone", gitOnly, () => {
  const top = join(scratch(), "outer"), marker = join(scratch(), "ran");
  mkdirSync(top);
  gitOk(top, "init", "-q");
  armed(join(top, "sub"), marker);
  gitOk(top, "update-index", "--add", "--cacheinfo", `160000,${gitOk(join(top, "sub"), "rev-parse", "HEAD").trim()},sub`);
  gitOk(top, "commit", "-qm", "sub");
  writeFileSync(join(top, "new.txt"), "n\n");
  const repo = parseRepo(gitOk(top, ...REPO)), status = git(top, ...statusArgs(repo));
  assert.equal(status.status, 0, status.stderr);
  assert.deepEqual(gitMarks(status.stdout, repo.top, 100), { [`${repo.top}/new.txt`]: "A" });
  assert.ok(!existsSync(marker), "status ran the submodule's filter");
  git(top, "status", "--porcelain");
  assert.ok(existsSync(marker), "plain git status should run it: the submodule isn't armed");
});

test("git repository on Windows: a .git file or settings naming a share stop git before it runs", windows, () => {
  const dir = scratch(), deep = join(dir, "x", "deep"), settings = join(dir, "y");
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(dir, "x", ".git"), "gitdir: //evil/s/x\n");
  mkdirSync(join(settings, ".git"), { recursive: true });
  writeFileSync(join(settings, ".git", "config"), "[include]\n\tpath = //evil/s/c\n");
  for (const folder of [deep, settings]) {
    const r = run(repoCommand("windows", folder));
    assert.notEqual(r.status, 0, folder);
    assert.match(r.stderr, /another computer/, folder);
  }
});
