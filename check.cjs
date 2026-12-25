'use strict'
// Independent stdio client. No command here submits prompts or downloads.
const {spawn}=require('node:child_process')
const path=require('node:path')
const readline=require('node:readline')
const child=spawn(process.execPath,[path.join(__dirname,'server.cjs')],{windowsHide:true,stdio:['pipe','pipe','inherit']})
const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]()
const timer=setTimeout(()=>{console.error('等待 MCP 超时。');process.exitCode=1;child.kill()},26000)
child.on('error',e=>{console.error('无法启动本地 MCP。',e.message);process.exitCode=1})
let id=0
function send(body){child.stdin.write(JSON.stringify({jsonrpc:'2.0',...body})+'\n')}
async function request(method,params={}){
  send({id:++id,method,params})
  const line=await lines.next()
  if(line.done)throw Error('本地服务提前退出。')
  const r=JSON.parse(line.value)
  if(r.error||r.id!==id)throw Error(r.error?.message||'回执编号不匹配。')
  return r.result
}
async function invoke(name){
  const r=await request('tools/call',{name,arguments:{}})
  if(r.isError)throw Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
async function run(){
  await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'muse-local-check',version:'2.0.0'}})
  send({method:'notifications/initialized'})
  const {tools}=await request('tools/list')
  if(!['muse_status','muse_check','muse_draft','muse_generate','muse_download'].every(n=>tools.some(t=>t.name===n)))throw Error('工具清单不完整。')
  console.log('1/3 本地 MCP 已启动，识别到五个工具。')
  const s=await invoke('muse_status')
  if(!s.connected)throw Error('2/3 Chrome 后台未连接。'+s.note)
  const r=await invoke('muse_check')
  if(!r.roundTrip)throw Error('未收到面板回执。')
  console.log('2/3 扩展双向通信正常。')
  if(r.state!=='ready')throw Error('3/3 会话状态为 '+r.state+'。请检查扩展提示。')
  console.log('3/3 输入框就绪。对话直发'+(r.direct?'已开启':'已关闭')+'。没有向 Muse 提交消息。')
}
run().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{clearTimeout(timer);child.stdin.end()})
