// Windows + Node 24. Supply a compiled local CLI and the built plugin directory.
const fs=require('fs'),p=require('path'),cp=require('child_process'),crypto=require('crypto')
const tree=p.resolve(__dirname,'..'), exe=p.resolve(process.argv[2]), source=p.resolve(process.argv[3])+'/', dest=p.resolve(process.argv[4]),version='0.29.47'
if(fs.existsSync(dest)||fs.existsSync(dest+'.zip'))throw Error('Use a fresh output path')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const file=n=>p.join(dest,n)
const copy=(f,to)=>{fs.mkdirSync(p.dirname(file(to)),{recursive:true});fs.copyFileSync(f,file(to))}
fs.mkdirSync(dest)
const binary='plannotator-win32-x64.exe'
copy(exe,binary);copy(p.join(tree,'scripts/install.ps1'),'install.ps1')
for(const f of ['install.ps1',binary])fs.writeFileSync(file(f+'.sha256'),hash(file(f))+'\n')
fs.writeFileSync(file('VERSION'),'v'+version+'\n')
const paths=['apps/skills','apps/kiro-cli','apps/vibe','apps/opencode-plugin/commands','apps/gemini/commands','apps/qwen-code','apps/zcode','apps/hook/.claude-plugin','apps/hook/hooks','apps/hook-run','apps/copilot','apps/droid-plugin','.claude-plugin/marketplace.json','.factory-plugin/marketplace.json','.github/plugin/marketplace.json','LICENSE-APACHE','LICENSE-MIT']
const files=cp.execFileSync('git',['ls-files','-z','--',...paths],{cwd:tree,encoding:'utf8'}).split('\0').filter(f=>f && !/\.test\.tsx?$/.test(f))
for(const f of files)copy(p.join(tree,f),f)

copy(p.join(__dirname,'Install-Windows.cmd'),'Install-Windows.cmd')
copy(p.join(__dirname,'使用说明.md'),'使用说明.md')
const out=dest,app=out+'/apps/opencode-plugin/',sha=hash
{
let files=[]
for(let name of ['dist','diagram-engine','package.json','plannotator.html','review-editor.html']){
fs.cpSync(source+name,app+name,{recursive:true})
if(fs.statSync(app+name).isFile())files.push(name)
else for(let f of fs.readdirSync(app+name,{recursive:true}))if(fs.statSync(app+name+'/'+f).isFile())files.push(name+'/'+f.replaceAll('\\','/'))}
fs.writeFileSync(app+'server.js','export {default} from "./dist/server.js";\n');files.push('server.js');fs.writeFileSync(app+'local-files.json',JSON.stringify(files.sort()))
fs.writeFileSync(out+'/SHA256SUMS',fs.readdirSync(out+'/apps',{recursive:true}).filter(f=>fs.statSync(out+'/apps/'+f).isFile()).sort().map(f=>sha(out+'/apps/'+f)+'  apps/'+f.replaceAll('\\','/')+'\n').join(''))

}
cp.execFileSync('tar.exe',['-a','-cf',out+'.zip','-C',out,'.'])
console.log(sha(out+'.zip'))
