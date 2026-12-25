'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {randomUUID,generateKeyPairSync,createHash}=require('node:crypto')
const root=__dirname
const runtime=path.join(root,'runtime')
const extension=path.join(runtime,'extension')
const win=process.platform==='win32'
const instance=path.join(extension,'instance.json')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
function save(file,value,mode=0o600){
  if(fs.existsSync(file)&&!fs.lstatSync(file).isFile())throw Error('路径存在链接或不是普通文件。')
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{mode})
}
function directory(p){
  if(fs.existsSync(p)&&!fs.lstatSync(p).isDirectory())throw Error('请选择独立的本地目录。')
  fs.mkdirSync(p,{recursive:true,mode:0o700})
}
function hostPath(name){
  if(win)return path.join(runtime,name+'.json')
  const base=process.platform==='darwin'?path.join(os.homedir(),'Library/Application Support/Google/Chrome'):
    path.join(process.env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'),'google-chrome')
  return path.join(base,'NativeMessagingHosts',name+'.json')
}
const registry=name=>'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\'+name
function reg(args){
  const sys=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe')
  return spawnSync(sys,args,{encoding:'utf8',windowsHide:true,shell:false,timeout:10000})
}
function idFor(key){
  return Array.from(createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32),
    x=>String.fromCharCode(97+parseInt(x,16))).join('')
}
function validate(conf){
  if(!/^[a-p]{32}$/.test(conf.id)||conf.name!=='io.github.muse_video_mcp.'+conf.id||
     conf.statusPath!==path.join(runtime,'status.json'))throw Error('安装位置或标识已改变。请恢复原路径，或在新目录解压全新副本。')
}
function hostManifest(conf){
  return {name:conf.name,description:'Muse Video MCP local bridge',
    path:path.join(runtime,win?'launch.cmd':'launch.sh'),type:'stdio',
    allowed_origins:['chrome-extension://'+conf.id+'/']}
}
function prepare(){
  if(Number(process.versions.node.split('.')[0])<20)throw Error('需要 Node.js 20 或更高版本。')
  if(!['win32','linux','darwin'].includes(process.platform))throw Error('当前不支持这个操作系统。')
  directory(runtime)
  directory(extension)
  const old=fs.existsSync(instance)?read(instance):null
  const statusPath=path.join(runtime,'status.json')
  if(old&&old.statusPath!==statusPath)throw Error('运行目录属于其他安装，请先恢复原安装位置。')
  if(old&&!old.id)throw Error('检测到 V1 安装。请先关闭旧版，按 README 使用 node setup.cjs --upgrade-v1。')
  const manifest=read(path.join(root,'extension/manifest.json'))
  // Each installation gets a stable Chrome extension ID. No private key is saved.
  if(old){
    validate(old)
    manifest.key=read(path.join(extension,'manifest.json')).key
    if(idFor(manifest.key)!==old.id)throw Error('扩展身份不匹配。')
  }else{
    const {publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
    manifest.key=publicKey.export({format:'der',type:'spki'}).toString('base64')
  }
  const id=idFor(manifest.key)
  const conf={installId:old?.installId||randomUUID(),id,name:'io.github.muse_video_mcp.'+id,statusPath}
  if(fs.existsSync(statusPath)&&read(statusPath).installId!==conf.installId)throw Error('状态文件来自另一安装。')
  for(const f of ['panel.html','panel.js','panel.css','worker.js','muse.js']){
    save(path.join(extension,f),fs.readFileSync(path.join(root,'extension',f),'utf8'))
  }
  save(path.join(extension,'manifest.json'),manifest)
  save(instance,conf)
  if(!fs.existsSync(statusPath))save(statusPath,{version:1,installId:conf.installId,state:'disconnected'})
  for(const n of ['request','probe']){
    const p=path.join(runtime,n+'.json')
    if(!fs.existsSync(p))save(p,{})
  }
  const manifestHost=hostManifest(conf)
  if(win){
    const node=process.execPath.replaceAll('%','%%')
    save(manifestHost.path,'@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n"'+node+'" "%~dp0..\\native.cjs" "%~1"\r\n')
  }else{
    const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
    save(manifestHost.path,'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(path.join(root,'native.cjs'))+' "$1"\n',0o700)
    fs.chmodSync(manifestHost.path,0o700)
  }
  save(path.join(runtime,conf.name+'.json'),manifestHost)
  console.log('在 Chrome 加载这个目录\n'+extension)
  return conf
}
function registerHost(conf){
  validate(conf)
  const file=hostPath(conf.name)
  if(win){
    const result=reg(['add',registry(conf.name),'/ve','/t','REG_SZ','/d',file,'/f'])
    if(result.status!==0)throw Error('无法为当前用户注册 Chrome 本地通信，请检查用户权限。')
  }else{
    directory(path.dirname(file))
    if(fs.existsSync(file)&&read(file).path!==hostManifest(conf).path)throw Error('存在不同路径的本机服务，未覆盖。')
    save(file,hostManifest(conf))
  }
  console.log('已为当前系统用户注册 Chrome 本地通信。')
}
function removeHost(){
  const conf=read(instance)
  validate(conf)
  const file=hostPath(conf.name)
  if(win){
    const result=reg(['query',registry(conf.name),'/ve'])
    if(result.status!==0)throw Error('找不到注册项，或没有读取权限。')
    // This unique key belongs to this extension. Clear only its default value.
    if(reg(['delete',registry(conf.name),'/ve','/f']).status!==0)throw Error('未能移除本机服务注册项。')
  }else if(fs.existsSync(file)){
    if(read(file).path!==hostManifest(conf).path)throw Error('注册指向其他安装，未删除。')
    fs.unlinkSync(file)
  }
  console.log('已移除此扩展的 Chrome 本地通信注册。')
}
module.exports={prepare,registerHost,removeHost,hostManifest,validate,idFor}
