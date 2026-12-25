'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {prepare,registerHost,removeHost}=require('./host-setup.cjs')
const server=path.join(__dirname,'server.cjs')
const name='muse-video'
function backupV1(){
  const base=fs.realpathSync(__dirname)
  const from=path.join(base,'runtime')
  const to=path.join(base,'runtime-v1-backup')
  if(!fs.existsSync(from)||fs.lstatSync(from).isSymbolicLink()||fs.realpathSync(from)!==from||
     path.dirname(from)!==base||path.dirname(to)!==base||fs.existsSync(to))throw Error('升级未执行。请确认 runtime 是本目录下的 V1 安装，且未存在备份。')
  const read=f=>JSON.parse(fs.readFileSync(path.join(from,f),'utf8'))
  const config=read('extension/instance.json')
  const status=read('status.json')
  if(config.id||!config.installId||config.installId!==status.installId||
    path.resolve(config.statusPath)!==path.join(from,'status.json')||
    !/^1\./.test(read('extension/manifest.json').version))throw Error('没有匹配的 V1 安装，未移动文件。')
  if(status.state!=='disconnected'&&status.updatedAt>Date.now()-90000)throw Error('请先关闭 V1 的面板，等待 90 秒再升级。')
  fs.renameSync(from,to)
  console.log('V1 已备份到 '+to+'，请勿上传备份。')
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
function main(){
  const mode=process.argv[2]
  if(process.argv.length>3||![undefined,'--prepare-only','--host-only','--remove-host','--upgrade-v1'].includes(mode))throw Error('用法 node setup.cjs [--prepare-only | --host-only | --remove-host | --upgrade-v1]')
  if(mode==='--remove-host')removeHost()
  else {
    if(mode==='--upgrade-v1')backupV1()
    const conf=prepare()
    if(mode!=='--prepare-only')registerHost(conf)
    if(!mode||mode==='--upgrade-v1')register()
    else if(mode==='--host-only')configHint()
    else console.log('仅生成运行目录，尚未注册 Chrome 本机服务和 MCP。')
  }
}
if(require.main===module){
  try{main()}catch(e){console.error(e.message);process.exitCode=1}
}
module.exports={backupV1}
