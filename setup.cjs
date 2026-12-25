'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {randomUUID} = require('node:crypto')

const root = __dirname
const dest = path.join(root, 'runtime')
const ext = path.join(dest, 'extension')
const status = path.join(dest, 'status.json')
const server = path.join(root, 'server.cjs')
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value,null,2)+'\n',{mode:0o600})
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const name = 'muse-video'

function prepare() {
  if (Number(process.versions.node.split('.')[0])<20) throw Error('请先安装 Node.js 20 或更高版本。')
  const instance = path.join(ext,'instance.json')
  if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) throw Error('请使用独立的本地安装目录。')
  fs.mkdirSync(ext,{recursive:true,mode:0o700})
  if (fs.lstatSync(ext).isSymbolicLink()) throw Error('扩展目录不能是链接。')
  if (fs.existsSync(instance) && read(instance).statusPath !== status)
    throw Error('这份运行目录来自其他路径。请用全新解压的源码安装，勿复制 runtime。')
  const installId=fs.existsSync(instance) ? read(instance).installId : randomUUID()
  if (fs.existsSync(status) && read(status).installId!==installId)
    throw Error('安装标识与状态文件不一致，请使用全新目录。')
  for(const file of ['manifest.json','worker.js','muse.js','panel.html','panel.css','panel.js']){
    fs.copyFileSync(path.join(root,'extension',file),path.join(ext,file))
  }
  write(instance,{installId,statusPath:status})
  if(!fs.existsSync(status)) write(status,{installId,version:1,state:'disconnected'})
  for (const file of ['request.json','probe.json']) {
    const p=path.join(ext,file)
    if(!fs.existsSync(p)) write(p,{})
  }
  console.log('Chrome 加载这个扩展目录\n'+ext+'\n助手连接这个状态文件\n'+status)
}

function configHint() {
  console.log('\n在 Codex 的 MCP 设置中添加本地 stdio 服务，也可将以下配置合并到个人 config.toml。已有同名条目时先核对，勿重复添加。\n')
  console.log('[mcp_servers.muse-video]\ncommand = '+JSON.stringify(process.execPath)+'\nargs = ['+JSON.stringify(server)+']')
}

function codex(args) {
  const extra={encoding:'utf8',timeout:20000,windowsHide:true,shell:false}
  let result=spawnSync('codex',args,extra)
  if(result.error && process.platform==='win32'){
    // npm may only provide a batch shim. Invoke its installed JS CLI directly.
    for(const bin of (process.env.PATH||'').split(path.delimiter).filter(x=>path.isAbsolute(x))){
      const js=path.join(bin,'node_modules','@openai','codex','bin','codex.js')
      if(fs.existsSync(js)){result=spawnSync(process.execPath,[js,...args],extra); break}
    }
  }
  return result
}
function register() {
  const list=codex(['mcp','list','--json'])
  if(list.status!==0) {configHint(); throw Error('本地文件已准备好，未能读取 Codex CLI 的 MCP 列表。请按上方提示手动配置。')}
  const entries=JSON.parse(list.stdout)
  if(!Array.isArray(entries)) throw Error('无法核对 MCP 列表，未更改配置。')
  const existing=entries.find(x=>x.name===name)
  if(existing){
    if(existing.transport?.args?.[0]!==server || existing.transport?.command!==process.execPath)
      throw Error('已有不同的 muse-video 配置。请核对原路径，未覆盖。')
    console.log('Codex 已注册此 MCP。')
    return
  }
  const add=codex(['mcp','add',name,'--',process.execPath,server])
  if(add.status!==0){configHint();throw Error('注册失败，请检查 Codex 设置。')}
  console.log('已向当前用户的 Codex 注册 muse-video。请打开新对话。')
}
try {
  if(![undefined,'--prepare-only'].includes(process.argv[2])) throw Error('用法 node setup.cjs [--prepare-only]')
  prepare()
  if(process.argv.includes('--prepare-only')) configHint()
  else register()
} catch(e){ console.error(e.message);process.exitCode=1 }
