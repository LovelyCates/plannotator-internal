import * as fs from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { createScanner, parseTree, type ParseError, type Node } from "jsonc-parser";

declare const __PLANNOTATOR_LOCAL_RELEASE__: boolean;
export const localWindows = process.platform === "win32" &&
  typeof __PLANNOTATOR_LOCAL_RELEASE__ !== "undefined" && __PLANNOTATOR_LOCAL_RELEASE__;
const root = join(dirname(process.execPath), "opencode-local");
const receipt = join(root, "installed.json");
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const read = (f: string) => fs.readFileSync(f, "utf8");
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw Error(why);
}
function atomic(f: string, data: string | Buffer) {
  fs.mkdirSync(dirname(f), { recursive: true });
  const tmp = f + "." + randomUUID();
  try {
    fs.writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, f);
  } finally { fs.rmSync(tmp, { force: true }); }
}
function safe(f: string) {
  for (let d = f; dirname(d) !== d; d = dirname(d)) {
    if (fs.existsSync(d)) check(!fs.lstatSync(d).isSymbolicLink(), "Linked path; check manually");
  }
}
type Hosts = "1" | "2" | "12";
const legacy = pathToFileURL(join(root,"dist","index.js")).href;
const directoryURI = pathToFileURL(root).href;
function config(hosts: Hosts, prior?: RecordOC, removing=false) {
  const e = process.env;
  check(!e.OPENCODE_CONFIG_CONTENT, "Inline OpenCode config active; check manually");
  const home = join(e.XDG_CONFIG_HOME || join(e.USERPROFILE!, ".config"), "opencode");
  const dir = e.OPENCODE_CONFIG_DIR || home;
  const explicit = e.OPENCODE_CONFIG;
  check([home,dir,explicit].every(x => !x || /^[A-Za-z]:[\\/]/.test(x)), "Use absolute local OpenCode paths");
  const shared = ["opencode.json","opencode.jsonc"].map(n => resolve(dir,n));
  const v1 = [resolve(home,"config.json"),resolve(home,"opencode.json"),resolve(home,"opencode.jsonc")];
  if (explicit) shared.push(resolve(explicit));
  const dirs = new Set(hosts.includes("1") ? [home,dir] : [dir]);
  const all = new Set([...shared,...(hosts.includes("1") ? v1 : [])]);
  const active = [...all].filter(f => fs.existsSync(f));
  const file = prior?.file || (explicit ? resolve(explicit) :
    shared.find(f=>active.includes(f)) || (hosts==="1" && active[0]) || shared[0]!);
  check(all.has(file) && (!hosts.includes("2") || shared.includes(file)), "Original config not shared; uninstall previous integration in its original environment first");
  safe(file); safe(dir); safe(receipt);
  if (!removing) {
    for (const other of active) {
      safe(other);
      const info = inspect(other===file ? sharedConfig(read(other),hosts) : read(other));
      if (hosts.includes("1")) check(!info.plural ||
        (other===file && prior?.createdKey && info.refs.length===1 && info.refs[0]?.value===prior.uri && info.refs[0]?.n.type==="string"), "V1 rejects the V2 plugins key; separate profiles before installing");
      if (other !== file) check(!info.refs.some(x=>ours(x.value,other)), "Plannotator in another OpenCode layer; resolve first");
    }
    for (const d of dirs) {
      for (const name of ["plugin","plugins"]) {
        const folder = join(d,name);
        safe(folder);
        if (!fs.existsSync(folder)) continue;
        for (const item of fs.readdirSync(folder)) {
          const f = join(folder,item);
          safe(f);
          check(!/plannotator/i.test(item) && !ours(f,file) &&
            !(/\.[cm]?[jt]s$/i.test(item) && /@plannotator\/opencode|opencode-local|plannotator.*opencode/i.test(read(f))),
            "Scanned Plannotator plugin or alias; resolve manually");
        }
      }
      for (const sub of ["command","commands"]) {
        const path = join(d,sub);
        safe(path);
        if (fs.existsSync(path)) for (const item of fs.readdirSync(path)) {
          if (commandNames.includes(item.toLowerCase())) check(d===dir && sub==="commands","Duplicate command folder");
        }
      }
    }
  }
  return {file,dir};
}
// V2 normalizes plugin entries first, then plugins. V1 only accepts plugin.
// Never translate control rules, unknown object fields, or conflicting sources.
function documentOf(raw:string) {
  const errors: ParseError[] = [];
  const obj = parseTree(raw.replace(/^\uFEFF/, " "),errors,{allowTrailingComma:true});
  check(obj?.type === "object" && !errors.length, "Invalid OpenCode JSON/JSONC");
  const props = obj.children || [];
  const fields = props.filter(n=>["plugin","plugins"].includes(n.children?.[0]?.value));
  check(new Set(fields.map(n=>n.children![0]!.value)).size===fields.length,"Duplicate plugin key");
  return { obj,props,fields };
}
function commentsOnly(text:string) {
  const scan=createScanner(text);
  let result="";
  while (scan.getPosition()<text.length) {
    scan.scan();
    const token=text.slice(scan.getTokenOffset(),scan.getPosition());
    if (token.startsWith("//") || token.startsWith("/*")) result+=token+"\n";
  }
  return result;
}
function sharedConfig(raw:string, hosts:Hosts):string {
  if (hosts!=="12") return raw;
  const {fields,props}=documentOf(raw);
  const plural=fields.find(f=>f.children![0]!.value==="plugins");
  if (!plural) return raw;
  const singular=fields.find(f=>f!==plural);
  const ordered=singular?[singular,plural]:[plural];
  const values:string[]=[];
  const ids=new Set<string>();
  let comments="";
  const slice=(n:Node)=>raw.slice(n.offset,end(n));
  for (const field of ordered) {
    const array=field.children![1]!;
    check(array.type==="array","Expected an OpenCode plugin array");
    let cursor=field.offset;
    for (const n of array.children||[]) {
      comments+=commentsOnly(raw.slice(cursor,n.offset));
      cursor=end(n);
      let spec=n, value=slice(n);
      if (field===plural && n.type==="object") {
        const keys=n.children||[];
        const pkg=keys.find(k=>k.children![0]!.value==="package")?.children?.[1];
        const options=keys.find(k=>k.children![0]!.value==="options")?.children?.[1];
        check(pkg && keys.length===(options?2:1) && (!options||options.type==="object"),"Unsupported V2 plugin options");
        spec=pkg;
        comments+=commentsOnly(options ? raw.slice(n.offset,options.offset)+raw.slice(end(options),end(n)) : value);
        value=options ? "["+slice(pkg)+","+slice(options)+"]" : slice(pkg);
      } else if (field===singular && n.type==="array") {
        check(n.children?.length===2 && n.children[1]?.type==="object","Invalid V1 plugin tuple");
        spec=n.children[0]!;
      }
      check(spec.type==="string" && spec.value.trim() && !/^[*-]|^opencode\.|\*$/.test(spec.value),
        "Cannot merge plugin controls or unsupported entries");
      check(!ids.has(spec.value),"Duplicate plugin across V1/V2 arrays");
      ids.add(spec.value);
      values.push(value);
    }
    comments+=commentsOnly(raw.slice(cursor,end(field)));
  }
  const first=fields[0]!;
  let tail=raw.slice(end(first));
  const second=fields[1];
  if (second) {
    const prev=props[props.indexOf(second)-1]!;
    const separator=raw.slice(end(prev),second.offset);
    tail=raw.slice(end(first),end(prev))+commentsOnly(separator)+raw.slice(end(second));
  }
  return raw.slice(0,first.offset)+'"plugin":['+comments+values.join(",")+"]"+tail;
}
function inspect(raw:string, preferred="plugin") {
  const {obj,props,fields:keys}=documentOf(raw);
  check(keys.length <= 1, "Multiple plugin fields; consolidate before installing");
  const key:string = keys[0]?.children?.[0]?.value ?? preferred;
  const plural = key==="plugins";
  const arr = keys[0]?.children?.[1];
  check(!arr || arr.type === "array", "Expected plugin array");
  const entries = arr?.children || [];
  const refs = entries.map(n => {
    const fields = n.children?.filter(c=>c.children?.[0]?.value==="package") || [];
    const spec = plural && n.type==="object" && fields.length===1 ? fields[0]?.children?.[1] :
      !plural && n.type==="array" ? n.children?.[0] : n;
    check(spec?.type === "string", "Unknown plugin entry");
    check(!/^-(?:\*|plannotator(?:$|\.)|@plannotator\/opencode)/i.test(spec.value), "Explicit plugin suppression; check manually");
    return { n, spec, value: String(spec.value) };
  });
  for (const prop of props) if (["command","commands"].includes(prop.children?.[0]?.value)) {
    check(!prop.children?.[1]?.children?.some(c=>/^plannotator-(annotate|last|inbox|review)$/.test(c.children?.[0]?.value)), "Existing named command");
  }
  return { obj, props, arr, entries, refs, key, plural };
}
function ours(v:string,file:string) {
  if (/^@plannotator\/opencode(?:@|$)/i.test(v)) return true;
  check(!/npm:@plannotator\/opencode|^plannotator$/i.test(v),"Plugin alias or ID; resolve manually");
  if (!/^(file:|[a-z]:[\\/]|[./])/i.test(v)) return false;
  check(!/^([\\/]{2}|file:\/\/[^/])/i.test(v),"Network plugin path; check manually");
  const path = /^file:/i.test(v) ? fileURLToPath(v) : resolve(dirname(file),v);
  for (const base of [path,dirname(path),dirname(dirname(path))]) {
    const pkg = join(base,"package.json");
    if (fs.existsSync(pkg) && JSON.parse(read(pkg)).name === "@plannotator/opencode") return true;
  }
  return /[\\/]opencode-local(?:[\\/]|$)|opencode-plugin[\\/]dist[\\/](index|server)|plannotator\.[cm]?[jt]s$/i.test(path);
}
const end = (n: Node) => n.offset + n.length;
type RecordOC = { mergedHash?:string; hosts?:Hosts; file:string; dir:string; uri:string; previous?:string; backup?:string; beforeHash?:string; after:string; createdKey:boolean; owned:Record<string,string> };
function state(): RecordOC | undefined {
  return fs.existsSync(receipt) ? JSON.parse(read(receipt)) : undefined;
}
const commandNames = ["review","annotate","last","inbox"].map(x => "plannotator-"+x+".md");
function target(dir:string, name:string) {
  check(/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(name) && !name.includes(".."), "Unsafe plugin path");
  if (name.startsWith("commands/")) check(commandNames.includes(basename(name)), "Unexpected command");
  const dest = join(name.startsWith("commands/") ? dir : root, name);
  safe(dest);
  return dest;
}
export function installLocalOpenCode(apps:string, versions:string) {
  check(versions==="1" || versions==="2" || versions==="12","Unsupported OpenCode version");
  safe(receipt);
  const old = state();
  const {file,dir} = config(versions,old);
  check(!old || (old.file === file && old.dir === dir), "OpenCode config location changed");
  const before = fs.existsSync(file) ? read(file) : undefined;
  const raw = sharedConfig(before ?? "{}",versions);
  check(!raw.includes("\uFFFD"), "Expected UTF-8 config");
  const { obj, props, arr, entries, refs, key } = inspect(raw,versions==="2" ? "plugins" : "plugin");
  const uri = directoryURI;
  const matches = refs.filter(r => r.value === uri || ours(r.value,file));
  check(matches.length <= 1 && (!old || matches[0]?.value === old.uri), "Conflicting or changed OpenCode plugin; check manually");
  const current = matches[0]?.spec;
  check(old || matches[0]?.value !== uri, "Untracked plugin URI");
  let after = current ? raw.slice(0,current.offset)+JSON.stringify(uri)+raw.slice(end(current)) :
    raw.slice(0,(arr||obj).offset+1)+(arr ? JSON.stringify(uri) : JSON.stringify(key)+':['+JSON.stringify(uri)+']')+
    ((arr ? entries : props).length ? "," : "")+raw.slice((arr||obj).offset+1);
  // Only a native V2 key created by us, with our sole unchanged string, can be
  // migrated automatically. V1 rejects "plugins" even when it also sees "plugin".
  if (versions.includes("1") && key==="plugins") {
    const name = arr?.parent?.children?.[0];
    check(name && old?.createdKey && current, "Cannot translate user V2 options");
    after = after.slice(0,name.offset)+'"plugin"'+after.slice(end(name));
  }
  inspect(after);
  const owned = {...old?.owned};
  const changes = new Map<string,Buffer>();
  const plugin = join(apps,"opencode-plugin");
  const names: string[] = JSON.parse(read(join(plugin,"local-files.json")));
  for (const required of ["server.js","dist/server.js","dist/index.js","dist/embedded.js","package.json","plannotator.html","review-editor.html"]) check(names.includes(required),"Incomplete plugin");
  for (const name of [...names,...commandNames.map(n => "commands/"+n)]) {
    const dst = target(dir,name);
    const data = fs.readFileSync(join(plugin,name));
    if (fs.existsSync(dst)) {
      const actual = hash(fs.readFileSync(dst));
      if (actual === hash(data)) continue;
      check(owned[name] === actual, "Existing modified OpenCode file; reconcile manually");
    }
    owned[name] = hash(data);
    changes.set(dst,data);
  }
  const record: RecordOC = old ? {...old,owned,uri,after:hash(before ?? "{}")===old.after ? hash(after) : old.after} : {file,dir,uri,owned,previous:current ? raw.slice(current.offset,end(current)) : undefined,after:hash(after),createdKey:!arr};
  if (before && raw!==before && (!old || hash(before)===old.after)) {
    const field=documentOf(after).fields[0]!;
    record.mergedHash=hash(after.slice(field.offset,end(field)));
  }
  record.hosts = versions;
  if (before !== undefined && after !== before) {
    const backup = file+".plannotator-"+randomUUID()+".bak";
    if (!old) { record.backup = backup; record.beforeHash = hash(before); }
    fs.writeFileSync(backup,before,{flag:"wx",mode:0o600});
  }
  const undo: (()=>void)[] = [];
  function put(f:string,data:string|Buffer) {
    const original = fs.existsSync(f) ? fs.readFileSync(f) : null;
    atomic(f,data);
    undo.push(()=> original ? atomic(f,original) : fs.unlinkSync(f));
  }
  try {
    for (const [dst,data] of changes) put(dst,data);
    check((fs.existsSync(file)?read(file):undefined) === before,"OpenCode config changed during installation");
    put(receipt,JSON.stringify(record));
    if (after !== before) put(file,after);
  } catch (e) { for (const restore of undo.reverse()) restore(); throw e; }
}
export function removeLocalOpenCode(dry:boolean) {
  if (!localWindows || !fs.existsSync(receipt)) return;
  safe(receipt);
  const r = state()!;
  const {file,dir} = config(r.hosts ?? "1",r,true);
  check(file === r.file && dir === r.dir && [legacy,directoryURI].includes(r.uri),"Use original OpenCode configuration");
  if (dry) { console.log("Would remove owned local OpenCode integration"); return; }
  if (fs.existsSync(file)) {
    const raw = read(file);
    if (hash(raw) === r.after && (!r.backup || (fs.existsSync(r.backup) && hash(read(r.backup))===r.beforeHash))) {
      if (!r.backup) fs.unlinkSync(file); else atomic(file,read(r.backup));
    } else {
      const {refs,arr,props} = inspect(raw);
      const found = refs.filter(x=>x.value===r.uri);
      check(found.length<=1,"Duplicate local URI");
      if (found.length) {
        const {n,spec} = found[0]!;
        check(r.previous || n === spec,"Plugin options changed; check manually");
        const key = props.find(x=>x.children?.[1]===arr)!;
        const dropKey = !r.previous && refs.length===1 && r.createdKey && !raw.slice(key.offset,end(key)).replace(JSON.stringify(r.uri),"").includes("/");
        const node = r.previous ? spec : dropKey ? key : n;
        const next = raw.slice(0,node.offset)+(r.previous || "")+raw.slice(end(node));
        let text = next;
        if (!r.previous) {
          const tail = next.slice(node.offset);
          const comma = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*,/.exec(tail);
          if (comma) text = next.slice(0,node.offset)+tail.slice(0,comma[0].length-1)+tail.slice(comma[0].length);
          else {
            const previous = node.parent?.children?.[(node.parent?.children?.indexOf(node) ?? 0)-1];
            if (previous) text = next.slice(0,end(previous))+next.slice(end(previous)).replace(/^((?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*),/, "$1");
          }
        }
        // When only unrelated settings changed, restore the original plugin
        // fields from the verified backup without undoing those user edits.
        if (r.mergedHash===hash(raw.slice(key.offset,end(key))) && r.backup &&
            fs.existsSync(r.backup) && hash(read(r.backup))===r.beforeHash) {
          const original=read(r.backup);
          const fields=documentOf(original).fields;
          if (fields.length) text=raw.slice(0,key.offset)+fields.map(f=>original.slice(f.offset,end(f))).join(",")+raw.slice(end(key));
        }
        documentOf(text);
        atomic(file,text);
      }
    }
  }
  for (const [name,digest] of Object.entries(r.owned)) {
    const f = target(dir,name);
    if (fs.existsSync(f) && hash(fs.readFileSync(f))===digest) fs.unlinkSync(f);
  }
  fs.unlinkSync(receipt);
}
